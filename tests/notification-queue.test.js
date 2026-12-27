import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../server/db.js';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createNotificationQueue} from '../server/notification-queue.js';
import {generateKeyPairSync,sign,createHmac} from 'node:crypto';
import {sendGridVerify,sendNotification,twilioVerify} from '../server/providers.js';

const orderId='12345678-1234-1234-1234-123456789abc';
const phone='+17135550123';
function fixture({demo=false,source='web',notify=async()=>({providerId:'test-provider'}),both=false}={}){
 const db=openDb(':memory:');
 const payload={source,email:source==='web'?'test@example.test':'',phone:both||source==='sms'?phone:'',smsConsent:both||source==='sms',total:1000};
 db.prepare('INSERT INTO orders(id,token,request_key,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)').run(orderId,'fake-token','fake-request',JSON.stringify(payload),'awaiting_payment','2026-01-01','2026-01-01');
 let now=100000;const cfg={demo,publicUrl:'https://example.test'};
 const build=()=>createNotificationQueue({db,cfg,notify,clock:()=>now});
 const q=build(),order=()=>db.prepare('SELECT * FROM orders WHERE id=?').get(orderId),rows=()=>db.prepare('SELECT * FROM outbox ORDER BY id').all();
 return {db,q,build,order,rows,advance:ms=>now+=ms};
}
test('one web acknowledgment per channel; accepted is distinct from delivered; callback replay does not regress',async()=>{
 const x=fixture({both:true});try{
  x.q.enqueue(x.order(),'order_confirmed');x.q.enqueue(x.order(),'order_confirmed');
  await x.q.drain();assert.equal(x.rows().length,2);assert.ok(x.rows().every(n=>n.state==='accepted'&&n.attempts===1));
  const email=x.rows().find(n=>n.channel==='email');
  assert.equal(x.q.receipt('sms',email.attempt_key,'receipt','delivered'),false);
  assert.equal(x.q.receipt('email',email.attempt_key,'receipt','delivered'),true);
  assert.equal(x.q.receipt('email',email.attempt_key,'receipt','accepted'),true);
  await x.q.drain();assert.equal(x.rows().find(n=>n.channel==='email').state,'delivered');
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM notification_attempts').get().n,2);
 }finally{x.db.close();}
});
test('explicit rejection retries on schedule; timeout is held uncertain and not resent',async()=>{
 let calls=0;const x=fixture({notify:async()=>{calls++;if(calls===1)throw Object.assign(new Error('redact me'),{status:429});throw Error('ambiguous timeout');}});
 try{x.q.enqueue(x.order(),'order_confirmed');await x.q.drain();assert.equal(x.rows()[0].state,'pending');assert.equal(x.rows()[0].next_attempt_at,130000);
 await x.q.drain();assert.equal(calls,1);x.advance(30000);await x.q.drain();assert.equal(x.rows()[0].state,'uncertain');assert.equal(x.rows()[0].last_error,'acceptance_unknown');x.advance(999999);await x.q.drain();assert.equal(calls,2);
 assert.equal(x.q.receipt('email',x.rows()[0].attempt_key,'late-receipt','delivered'),true);assert.equal(x.rows()[0].state,'delivered');
 }finally{x.db.close();}
});
test('current SMS opt-out suppresses queued message; START does not requeue it',async()=>{
 const x=fixture({both:true,demo:true});try{x.q.enqueue(x.order(),'order_confirmed');x.db.prepare('INSERT INTO optouts VALUES(?)').run(phone);await x.q.drain();
 assert.equal(x.rows().find(n=>n.channel==='sms').state,'suppressed');assert.equal(x.rows().find(n=>n.channel==='email').state,'simulated');
 x.db.prepare('DELETE FROM optouts').run();x.q.enqueue(x.order(),'order_confirmed');await x.q.drain();assert.equal(x.rows().find(n=>n.channel==='sms').state,'suppressed');
 }finally{x.db.close();}
});
test('SMS-origin consent is required and CONFIRM acknowledgment is never duplicated',async()=>{
 const x=fixture({source:'sms',demo:true});try{x.q.enqueue(x.order(),'paid');assert.equal(x.rows().length,0);
 x.db.prepare('INSERT INTO inbound(id,sender,body,created,reply) VALUES(?,?,?,?,?)').run('fake-inbound',phone,'','2026-01-01','');
 x.db.prepare('INSERT INTO sms_consent_events VALUES(?,?,?,?,?,?)').run('fake-inbound',phone,'order_confirmed',orderId,'2026-01-01','sms-transactional-v1');
 x.q.enqueue(x.order(),'order_confirmed');assert.equal(x.rows().length,0);
 x.db.prepare("UPDATE orders SET status='paid'").run();x.q.enqueue(x.order(),'paid');await x.q.drain();assert.equal(x.rows()[0].state,'simulated');
 }finally{x.db.close();}
});
test('a superseded pickup notice is skipped and the current notice still respects opt-out',async()=>{
 const x=fixture({demo:true,both:true});
 try{
  x.db.prepare("UPDATE orders SET status='paid'").run();
  x.db.prepare('INSERT INTO pickup_times VALUES(?,?,?)').run(orderId,'2099-06-02T17:00:00.000Z',1);
  x.q.enqueue(x.order(),'pickup_time:1','12:00 PM CDT');
  x.db.prepare('UPDATE pickup_times SET starts_at=?,revision=?').run('2099-06-02T18:00:00.000Z',2);
  x.q.enqueue(x.order(),'pickup_time:2','1:00 PM CDT');
  x.db.prepare('INSERT INTO optouts VALUES(?)').run(phone);
  await x.q.drain();
  assert.deepEqual(x.rows().map(({kind,channel,state,last_error})=>[kind,channel,state,last_error]),[
   ['pickup_time:1','email','suppressed','superseded'],
   ['pickup_time:1','sms','suppressed','consent_or_contact'],
   ['pickup_time:2','email','simulated',null],
   ['pickup_time:2','sms','suppressed','consent_or_contact']
  ]);
  assert.match(x.rows()[2].message,/1:00 PM CDT \(Houston time\)/);
 }finally{x.db.close();}
});
test('interrupted sending is held uncertain on worker restart',async()=>{
 const x=fixture();try{x.q.enqueue(x.order(),'order_confirmed');x.db.prepare("UPDATE outbox SET state='sending',attempts=1,attempt_key='interrupted'").run();x.db.prepare("INSERT INTO notification_attempts(attempt_key,outbox_id,number,state,started_at,updated_at) VALUES('interrupted',?,1,'sending',1,1)").run(x.rows()[0].id);
 const q=x.build();await q.drain();assert.equal(x.rows()[0].state,'uncertain');assert.equal(x.db.prepare('SELECT state FROM notification_attempts').get().state,'uncertain');
 }finally{x.db.close();}
});
test('SendGrid verifies signed raw bytes and rejects altered data or stale timestamp',()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),key=publicKey.export({format:'der',type:'spki'}).toString('base64'),raw=Buffer.from('[{"event":"delivered"}]'),now=1700000000000,ts=String(now/1000);
 const signature=sign('sha256',Buffer.concat([Buffer.from(ts),raw]),privateKey).toString('base64');
 assert.equal(sendGridVerify(raw,ts,signature,key,now),true);
 assert.equal(sendGridVerify(Buffer.from('[]'),ts,signature,key,now),false);
 assert.equal(sendGridVerify(raw,ts,signature,key,now+601000),false);
});
test('paid notices require verified matching evidence and are suppressed on a hold',async()=>{
 const x=fixture();try{x.db.prepare("UPDATE orders SET status='paid',session='cs_test'").run();x.q.enqueue(x.order(),'paid');await x.q.drain();assert.equal(x.rows()[0].state,'suppressed');
 x.db.prepare('INSERT INTO payment_evidence VALUES(?,?,?,?,?,?,?,?)').run(orderId,'cs_test','pi_test','in_test',1000,'usd','evt_test','2026-01-01');
 x.db.prepare("UPDATE orders SET status='ready'").run();x.q.enqueue(x.order(),'ready');x.db.prepare('INSERT INTO stripe_charge_evidence VALUES(?,?,?,?,?,?,?)').run('ch_test','pi_test',1000,'usd',null,100,'evt_refund');
 await x.q.drain();assert.equal(x.rows().find(n=>n.kind==='ready').state,'suppressed');
 x.q.enqueue(x.order(),'refund_hold');await x.q.drain();assert.equal(x.rows().find(n=>n.kind==='refund_hold').state,'accepted');
 }finally{x.db.close();}
});
test('additive migration retains legacy records and never blindly resends old attempts',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ace-msg-')),path=join(dir,'legacy.sqlite');
 try{const old=new DatabaseSync(path);old.exec(`CREATE TABLE orders(id TEXT PRIMARY KEY,token TEXT UNIQUE NOT NULL,request_key TEXT UNIQUE NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,session TEXT UNIQUE,invoice TEXT,created TEXT NOT NULL,updated TEXT NOT NULL);
 CREATE TABLE outbox(id INTEGER PRIMARY KEY,order_id TEXT NOT NULL REFERENCES orders(id),channel TEXT NOT NULL,kind TEXT NOT NULL,destination TEXT NOT NULL,message TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,UNIQUE(order_id,channel,kind));`);
 old.prepare('INSERT INTO orders(id,token,request_key,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)').run(orderId,'legacy-token','legacy-key','{}','paid','2026-01-01','2026-01-01');
 const insert=old.prepare('INSERT INTO outbox(order_id,channel,kind,destination,message,state,attempts) VALUES(?,?,?,?,?,?,?)');insert.run(orderId,'email','paid','test@example.test','legacy','sent',1);insert.run(orderId,'email','ready','test@example.test','legacy','pending',1);old.close();
 const db=openDb(path);try{assert.deepEqual(db.prepare('SELECT state FROM outbox ORDER BY id').all().map(r=>r.state),['sent','uncertain']);assert.equal(db.prepare('SELECT COUNT(*) n FROM outbox').get().n,2);}finally{db.close();}
 const reopened=openDb(path);try{assert.equal(reopened.prepare('SELECT COUNT(*) n FROM outbox').get().n,2);}finally{reopened.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('provider requests carry opaque attempt IDs, disable email tracking, and capture acceptance IDs',async()=>{
 const original=globalThis.fetch,calls=[];const sid='SM'+'1'.repeat(32),key='12345678-1234-1234-1234-123456789abc';
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return url.includes('twilio.com')?new Response(JSON.stringify({sid}),{status:201}):new Response(null,{status:202,headers:{'x-message-id':'email-test'}});};
 try{const cfg={demo:false,publicUrl:'https://example.test',twilioSid:'ACfake',twilioToken:'fake',twilioFrom:phone,emailKey:'fake',emailFrom:'sender@example.test'};
 const n={attempt_key:key,destination:phone,message:'test only',subject:'test',channel:'sms'};
 assert.equal((await sendNotification(cfg,n)).providerId,sid);
 const callback=calls[0].options.body.get('StatusCallback');assert.equal(callback,'https://example.test/api/webhooks/sms-status?attempt='+key);
 const params={MessageSid:sid,MessageStatus:'delivered'},sig=createHmac('sha1',cfg.twilioToken).update(callback+Object.keys(params).sort().map(k=>k+params[k]).join('')).digest('base64');
 assert.equal(twilioVerify(callback,params,sig,cfg.twilioToken),true);assert.equal(twilioVerify(callback+'x',params,sig,cfg.twilioToken),false);
 assert.equal((await sendNotification(cfg,{...n,channel:'email',destination:'test@example.test'})).providerId,'email-test');
 const body=JSON.parse(calls[1].options.body);assert.deepEqual(body.personalizations[0].custom_args,{notification_attempt:key});assert.equal(body.tracking_settings.click_tracking.enable,false);assert.equal(body.tracking_settings.open_tracking.enable,false);
 await sendNotification({...cfg,demo:true},n);assert.equal(calls.length,2);
 }finally{globalThis.fetch=original;}
});
