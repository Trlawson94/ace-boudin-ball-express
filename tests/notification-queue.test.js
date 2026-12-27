import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../server/db.js';
import {createNotificationQueue} from '../server/notification-queue.js';
import {generateKeyPairSync,sign} from 'node:crypto';
import {sendGridVerify} from '../server/providers.js';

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
