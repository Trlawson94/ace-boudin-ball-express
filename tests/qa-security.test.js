import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createApp,config} from '../server/index.js';
import {stripeVerify,twilioVerify} from '../server/providers.js';
import {openDb,tx} from '../server/db.js';

async function fixture(t){
 const cfg=config({DEMO_MODE:'true',PORT:'0',DB_PATH:':memory:',ADMIN_TOKEN:'qa-only-fake-token'});
 const app=createApp(cfg,{notify:async()=>({})});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 t.after(()=>app.close());
 const base=`http://127.0.0.1:${app.server.address().port}`;
 return (path,options)=>fetch(base+path,options);
}

test('QA: private responses are not cached and security headers are enforced',async t=>{
 const request=await fixture(t);
 const r=await request('/api/menu');
 assert.equal(r.status,200);
 assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal(r.headers.get('x-content-type-options'),'nosniff');
 assert.equal(r.headers.get('x-frame-options'),'DENY');
 assert.equal(r.headers.get('referrer-policy'),'no-referrer');
 assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 await r.json();
});

test('QA: staff endpoints reject absent or invalid bearer credentials',async t=>{
 const request=await fixture(t);
 for(const authorization of ['', 'Bearer incorrect','Basic qa-only-fake-token']){
  const headers={authorization,'content-type':'application/json'};
  for(const [path,options] of [['/api/admin/orders',{headers}],['/api/admin/status',{method:'POST',headers,body:'{}'}]]){
   const r=await request(path,options);assert.equal(r.status,401);await r.json();
  }
 }
});

test('QA: malformed JSON, unsupported media and oversized body are rejected',async t=>{
 const request=await fixture(t);
 for(const [contentType,body,status] of [['application/json','{',400],['text/plain','{}',415],['application/json',JSON.stringify({padding:'a'.repeat(70000)}),413]]){
  const r=await request('/api/checkout',{method:'POST',headers:{'content-type':contentType,'idempotency-key':'qa-request-key'},body});
  assert.equal(r.status,status);await r.json();
 }
});

test('QA: request throttling rejects excess calls',async t=>{
 const request=await fixture(t);
 for(let i=0;i<91;i++){
  const r=await request('/api/menu');assert.equal(r.status,i===90?429:200);await r.json();
 }
});

test('QA: signatures reject tampered payloads, URLs and future timestamps',()=>{
 const secret='qa-fake-secret',now=1700000000000,t=now/1000,body=Buffer.from('{"id":"test"}');
 const sign=(time,b)=>`t=${time},v1=${createHmac('sha256',secret).update(time+'.').update(b).digest('hex')}`;
 assert.equal(stripeVerify(body,sign(t,body),secret,now),true);
 assert.equal(stripeVerify(Buffer.from('{}'),sign(t,body),secret,now),false);
 assert.equal(stripeVerify(body,sign(t+301,body),secret,now),false);
 const url='https://example.test/api/webhooks/sms',params={Body:'HELP',From:'+17135550123'};
 const sig=createHmac('sha1',secret).update(url+'BodyHELPFrom+17135550123').digest('base64');
 assert.equal(twilioVerify(url,params,sig,secret),true);
 assert.equal(twilioVerify(url+'?changed=1',params,sig,secret),false);
 assert.equal(twilioVerify(url,{...params,Body:'STOP'},sig,secret),false);
});

test('QA: SQLite transaction failure rolls back writes',()=>{
 const db=openDb(':memory:');
 try{
  assert.throws(()=>tx(db,()=>{db.prepare('INSERT INTO events VALUES(?,?)').run('qa-event','test');throw Error('rollback');}),/rollback/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events').get().n,0);
 }finally{db.close();}
});
