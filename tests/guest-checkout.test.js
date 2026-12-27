import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp,config} from '../server/index.js';
import {reviewQuote,assertAvailable} from '../server/guest-checkout.js';

const items=[{id:'classic',qty:2},{id:'pepper',qty:1}];
const contact={email:'qa@example.com'};
async function setup(overrides={},live=false){
 const cfg={...config({DEMO_MODE:'true',DB_PATH:':memory:',PORT:'0',TAX_BPS:'825'}),demo:!live};
 const app=createApp(cfg,overrides);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${app.server.address().port}`;
 async function post(path,body,key){const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
 return {app,cfg,post};
}
test('review identity ignores item order, duplicate rows and client price; availability fails closed for disabled SKU',()=>{
 const a=reviewQuote(items,825),b=reviewQuote([{id:'pepper',qty:1,price:1},{id:'classic',qty:1},{id:'classic',qty:1}],825);
 assert.deepEqual(a,b);assert.notEqual(a.reviewId,reviewQuote(items,0).reviewId);
 assert.throws(()=>assertAvailable(items,[{id:'classic',available:false}]),{status:409});
});
test('quote is contact-free and stale review creates no order',async()=>{
 const x=await setup();try{
  const q=await x.post('/api/quote',{items,contact});assert.equal(q.status,200);assert.equal(q.data.total,2111);assert.equal(q.data.email,undefined);assert.equal(q.data.token,undefined);
  assert.equal((await x.post('/api/quote',{items:[{id:'unknown',qty:1}]})).status,400);
  x.cfg.taxBps=0;
  const stale=await x.post('/api/checkout',{items,contact,expectedReview:q.data.reviewId},'review-test-1');assert.equal(stale.status,409);assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
  const fresh=await x.post('/api/quote',{items});const accepted=await x.post('/api/checkout',{items,contact,expectedReview:fresh.data.reviewId},'review-test-1');assert.equal(accepted.status,200);assert.equal(accepted.data.order.total,1950);
 }finally{await x.app.close();}
});
test('retry preserves snapshot across tax changes, reordering and paid redirect; changed contact is rejected',async()=>{
 const x=await setup();try{
  const q=await x.post('/api/quote',{items});const input={items,contact,expectedReview:q.data.reviewId};const a=await x.post('/api/checkout',input,'replay-test-1');assert.equal(a.status,200);
  x.cfg.taxBps=0;
  const b=await x.post('/api/checkout',{...input,items:[...items].reverse()},'replay-test-1');assert.equal(b.status,200);assert.equal(b.data.token,a.data.token);assert.equal(b.data.order.total,a.data.order.total);
  assert.equal((await x.post('/api/checkout',{...input,contact:{email:'other@example.com'}},'replay-test-1')).status,409);
  await x.post('/api/demo/pay',{token:a.data.token});const paid=await x.post('/api/checkout',input,'replay-test-1');assert.equal(paid.status,200);assert.equal(paid.data.order.status,'paid');assert.match(paid.data.url,/\?order=/);assert.doesNotMatch(paid.data.url,/demoPay/);assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
 }finally{await x.app.close();}
});
test('provider failure leaves one unpaid order and same-key retry recovers it',async()=>{
 let calls=0;const x=await setup({stripeCreate:async(c,o)=>{if(++calls===1)throw Error('simulated provider failure');return {id:'cs_'+o.id,url:'https://checkout.example.test/session',mode:'payment',client_reference_id:o.id,metadata:{order_id:o.id},amount_total:o.total,currency:'usd'};}},true);
 try{const input={items,contact};assert.equal((await x.post('/api/checkout',input,'provider-test-1')).status,500);const saved=x.app.db.prepare('SELECT * FROM orders').get();assert.equal(saved.status,'awaiting_payment');const b=await x.post('/api/checkout',input,'provider-test-1');assert.equal(b.status,200);assert.equal(b.data.token,saved.token);assert.equal(b.data.order.status,'awaiting_payment');assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);}finally{await x.app.close();}
});
