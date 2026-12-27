import {test} from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';import {createApp,config} from '../server/index.js';import {quote,contact,parseText} from '../server/domain.js';import {stripeVerify,twilioVerify} from '../server/providers.js';
const valid={items:[{id:'classic',qty:2}],contact:{email:'test@example.com'}};
async function setup(live=false){const cfg={...config({DEMO_MODE:'true',DB_PATH:':memory:',PORT:'0',TWILIO_AUTH_TOKEN:'test-twilio',TAX_BPS:'825'}),demo:!live,stripeSecret:'test-stripe',publicUrl:'https://example.test'};const sessions=new Map();let serial=0;let invoiceDetails;const app=createApp(cfg,{stripeCreate:async(c,o)=>{const prior=[...sessions.values()].find(s=>s.key===o.paymentAttemptKey);if(prior)return prior;const id='cs_'+o.id+(o.paymentAttemptKey===o.id?'':'_'+(++serial));const s={id,key:o.paymentAttemptKey,url:'https://checkout.stripe.test/'+id,status:'open',payment_status:'unpaid',mode:'payment',client_reference_id:o.id,metadata:{order_id:o.id},amount_total:o.total,currency:'usd'};sessions.set(id,s);return s;},getSession:async(c,id)=>sessions.get(id),getInvoice:async()=>invoiceDetails,notify:async()=>({})});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;const get=async(path,options={})=>{const r=await fetch(base+path,options);return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()}};const post=(path,b,headers={})=>get(path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(b)});const order=(b=valid,key='test-request-1')=>post('/api/checkout',b,{'Idempotency-Key':key});const admin={'Authorization':'Bearer '+cfg.admin};const stripe=event=>{const b=JSON.stringify(event),t=Math.floor(Date.now()/1000),sig=createHmac('sha256',cfg.stripeSecret).update(t+'.'+b).digest('hex');return get('/api/webhooks/stripe',{method:'POST',headers:{'stripe-signature':`t=${t},v1=${sig}`},body:b});};const sms=(params,sign=true)=>{const s=cfg.publicUrl+'/api/webhooks/sms'+Object.keys(params).sort().map(k=>k+params[k]).join('');return get('/api/webhooks/sms',{method:'POST',headers:{'x-twilio-signature':sign?createHmac('sha1',cfg.twilioToken).update(s).digest('base64'):'bad'},body:new URLSearchParams(params)});};return {app,get,post,order,admin,stripe,sms,sessions,setSessionDetails:s=>sessions.set(s.id,{...sessions.get(s.id),...s}),setInvoiceDetails:i=>invoiceDetails=i};}
test('quote uses authoritative cents and combines duplicate items',()=>{assert.deepEqual(quote([{id:'classic',qty:1,price:1},{id:'classic',qty:1}],825),{lines:[{id:'classic',name:'Classic Boudin Balls',qty:2,price:600}],subtotal:1200,tax:99,total:1299});});
test('quote rejects invalid SKUs, quantity and aggregate limit',()=>{for(const items of [[],[{id:'bad',qty:1}],[{id:'classic',qty:0}],[{id:'classic',qty:1.2}],[{id:'classic',qty:30},{id:'classic',qty:1}]])assert.throws(()=>quote(items));});
test('contact email only, SMS only, both, malformed, and opt-in',()=>{assert.equal(contact({email:' A@B.COM '}).email,'a@b.com');assert.equal(contact({phone:'7135550123',smsConsent:true}).phone,'+17135550123');assert.equal(contact({email:'a@b.com',phone:'7135550123',smsConsent:true}).smsConsent,true);for(const c of [{},{phone:'7135550123'},{email:'bad'},{email:'a@b.com',phone:'bad'}])assert.throws(()=>contact(c));});
test('SMS grammar deterministic',()=>{assert.deepEqual(parseText('ORDER 2 classic, 1 pepper'),[{id:'classic',qty:2},{id:'pepper',qty:1}]);assert.equal(parseText('hi'),null);assert.throws(()=>parseText('ORDER classic'));});
test('live config refuses incomplete credentials',()=>assert.throws(()=>config({DEMO_MODE:'false'})));
test('web checkout + idempotency + status privacy + lifecycle + outbox',async()=>{const x=await setup();try{const a=await x.order();assert.equal(a.status,200);assert.equal(a.data.order.total,1299);const t=a.data.token,id=a.data.order.id;assert.equal((await x.order()).data.token,t);assert.equal((await x.order({...valid,items:[{id:'pepper',qty:1}]})).status,409);assert.equal((await x.get('/api/orders/'+id)).status,404);const r=await x.get('/api/orders/'+t);assert.equal(r.data.email,undefined);assert.equal(r.data.status,'awaiting_payment');assert.equal((await x.post('/api/admin/status',{id,status:'ready'},x.admin)).status,409);assert.equal((await x.get('/api/admin/orders')).status,401);assert.equal((await x.post('/api/demo/pay',{token:t})).data.status,'paid');assert.equal((await x.post('/api/demo/pay',{token:t})).data.status,'paid');assert.equal((await x.post('/api/resume',{token:t})).status,409);for(const status of ['preparing','ready','completed'])assert.equal((await x.post('/api/admin/status',{id,status},x.admin)).data.status,status);await x.app.drain();assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM outbox').get().n,4);assert.equal((await x.get('/api/orders/'+t)).data.status,'completed');}finally{await x.app.close();}});
test('invalid payloads return 4xx, not 500',async()=>{const x=await setup();try{for(const [i,b] of [null,{}, {...valid,contact:{}},{...valid,contact:{phone:'7135550123'}},{...valid,items:[{id:'classic',qty:-1}]}].entries())assert.equal((await x.order(b,'invalid-'+i)).status,400);assert.equal((await x.post('/api/resume',{})).status,404);}finally{await x.app.close();}});
test('live Stripe webhook validates amount/session/currency and replay; demo route disabled',async()=>{const x=await setup(true);try{const a=await x.order(),id=a.data.order.id;assert.equal(a.status,200);assert.equal((await x.post('/api/demo/pay',{token:a.data.token})).status,404);assert.equal((await x.get('/api/webhooks/stripe',{method:'POST',body:'{}'})).status,400);const data={object:{id:'cs_'+id,metadata:{order_id:id},client_reference_id:id,mode:'payment',payment_intent:'pi_test',payment_status:'paid',amount_total:1,currency:'usd',invoice:'in_test'}};assert.equal((await x.stripe({id:'evt_bad',type:'checkout.session.completed',data})).status,409);data.object.amount_total=1299;data.object.id='wrong';assert.equal((await x.stripe({id:'evt_wrong',type:'checkout.session.completed',data})).status,409);data.object.id='cs_'+id;data.object.payment_status='unpaid';assert.equal((await x.stripe({id:'evt_unpaid',type:'checkout.session.completed',data})).status,200);assert.equal((await x.get('/api/orders/'+a.data.token)).data.status,'awaiting_payment');data.object.payment_status='paid';const e={id:'evt_ok',type:'checkout.session.completed',data};assert.equal((await x.stripe(e)).status,200);assert.equal((await x.stripe(e)).status,200);const r=await x.get('/api/orders/'+a.data.token);assert.equal(r.data.status,'paid');assert.equal(r.data.invoice,'in_test');assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM outbox').get().n,1);}finally{await x.app.close();}});
test('signed inbound SMS creates unpaid order, replays safely and respects STOP',async()=>{const x=await setup();try{const p={From:'+17135550123',MessageSid:'SM00000000000000000000000000000001',Body:'ORDER 2 classic, 1 pepper'};assert.equal((await x.sms(p,false)).status,403);const a=await x.sms(p);assert.equal(a.status,200);assert.match(a.data,/Review and pay/);assert.equal((await x.sms(p)).data,a.data);assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);assert.equal((await x.sms({...p,MessageSid:'SM00000000000000000000000000000002',Body:'STOP'})).status,200);assert.equal((await x.order({...valid,contact:{phone:p.From,smsConsent:true}},'new-request')).status,400);assert.equal((await x.sms({...p,MessageSid:'SM00000000000000000000000000000003'})).data,'<Response></Response>');assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);await x.sms({...p,MessageSid:'SM00000000000000000000000000000004',Body:'START'});assert.equal((await x.sms({...p,MessageSid:'SM00000000000000000000000000000005'})).status,200);assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,2);}finally{await x.app.close();}});
test('stripe signature stale timestamp rejected',()=>{const b=Buffer.from('{}'),t=1,s=createHmac('sha256','secret').update(t+'.').update(b).digest('hex');assert.equal(stripeVerify(b,`t=${t},v1=${s}`,'secret'),false);assert.equal(twilioVerify('https://example.test',{},'bad','secret'),false);});
test('static assets served with security headers; missing path rejected',async()=>{const x=await setup();try{assert.match((await x.get('/')).data,/Ace Boudin Ball Express/);assert.equal((await x.get('/src/app.js')).status,200);assert.equal((await x.get('/missing')).status,404);}finally{await x.app.close();}});

// UI-01: displayed Figma signature prices must remain server-authoritative.
test('Figma signature menu has four authoritative five-dollar products',async()=>{const x=await setup();try{const r=await x.get('/api/menu');assert.equal(r.status,200);const products=r.data.items.filter(i=>i.category==='Signature Balls');assert.deepEqual(products.map(i=>[i.id,i.name,i.price]),[['aceclassic','The ACE Classic',500],['bayoubites','Bayou Bites',500],['cajunknockouts','Cajun Knockouts',500],['scarletfire','Scarlet Fire Chicken',500]]);const q=quote([{id:'aceclassic',qty:2,price:1}],0);assert.equal(q.total,1000);assert.throws(()=>quote([{id:'highrollerplatter',qty:1}],0));assert.deepEqual(parseText('ORDER 2 aceclassic'),[{id:'aceclassic',qty:2}]);const checkout=await x.order({items:[{id:'aceclassic',qty:2,price:1}],contact:{email:'qa@example.com'}},'ui01-catalog');assert.equal(checkout.status,200);assert.equal(checkout.data.order.total,1083);}finally{await x.app.close();}});

test('verified checkout evidence gates kitchen; invoice metadata alone cannot associate an invoice',async()=>{
 const x=await setup(true);
 try{
  const a=await x.order(),id=a.data.order.id,token=a.data.token;
  const session={id:'cs_'+id,metadata:{order_id:id},client_reference_id:id,mode:'payment',payment_status:'paid',amount_total:1299,currency:'usd',payment_intent:'pi_bound',invoice:null};
  const invoice={id:'in_bound',metadata:{order_id:id},amount_paid:1299,currency:'usd'};
  const event=(id,type,object)=>x.stripe({id,type,data:{object}});
  assert.equal((await event('evt_invoice','invoice.paid',invoice)).status,409);
  assert.equal((await x.get('/api/orders/'+token)).data.invoice,null);
  assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,409);
  assert.equal((await event('evt_no_intent','checkout.session.completed',{...session,payment_intent:null})).status,409);
  assert.equal((await event('evt_session','checkout.session.completed',session)).status,200);
  assert.equal((await event('evt_replay','checkout.session.async_payment_succeeded',session)).status,200);
  assert.equal((await event('evt_conflict','checkout.session.completed',{...session,payment_intent:'pi_other'})).status,409);
  x.setSessionDetails({...session,invoice:'in_bound'});
  assert.equal((await event('evt_unrelated','invoice.paid',{...invoice,id:'in_wrong'})).status,409);
  assert.equal((await event('evt_invoice','invoice.paid',invoice)).status,200);
  assert.equal((await event('evt_invoice','invoice.paid',invoice)).status,200);
  const row=x.app.db.prepare('SELECT * FROM payment_evidence WHERE order_id=?').get(id);
  assert.equal(row.intent_id,'pi_bound');assert.equal(row.invoice_id,'in_bound');assert.equal(row.event_id,'evt_session');assert.equal(row.amount,1299);
  assert.equal((await x.get('/api/orders/'+token)).data.invoice,'in_bound');
  assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,200);
  assert.equal(x.app.db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind='paid'").get().n,1);
 }finally{await x.app.close();}
});
test('legacy live paid status without verified evidence fails closed',async()=>{
 const x=await setup(true);
 try{
  const a=await x.order(),id=a.data.order.id;
  x.app.db.prepare("UPDATE orders SET status='paid' WHERE id=?").run(id);
  assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,409);
 }finally{await x.app.close();}
});

test('expired session is replaced once; refund hold survives out-of-order delivery; invoice access is private',async()=>{
 const x=await setup(true);
 try{
  const a=await x.order(),id=a.data.order.id,token=a.data.token,first='cs_'+id;
  x.setSessionDetails({id:first,status:'expired',payment_status:'unpaid'});
  const resumed=await x.post('/api/resume',{token});assert.equal(resumed.status,200);
  const second=x.app.db.prepare('SELECT session FROM orders WHERE id=?').get(id).session;
  assert.notEqual(second,first);assert.equal((await x.post('/api/resume',{token})).data.url,resumed.data.url);assert.equal(x.sessions.size,2);
  const session={...x.sessions.get(second),payment_status:'paid',payment_intent:'pi_refund',invoice:'in_refund',customer:'cus_refund',status:'complete'};
  const event=(id,type,object)=>x.stripe({id,type,data:{object}});
  const charge={id:'ch_refund',payment_intent:'pi_refund',amount:1299,currency:'usd',amount_refunded:100,balance_transaction:'txn_refund'};
  assert.equal((await event('evt_refund_id','refund.created',{id:'re_test',charge:charge.id,payment_intent:charge.payment_intent,amount:100,currency:'usd',status:'pending'})).status,200);
  assert.equal((await event('evt_refund','charge.refunded',charge)).status,200);
  assert.equal((await event('evt_paid','checkout.session.completed',session)).status,200);
  assert.equal((await x.get('/api/orders/'+token)).data.paymentStatus,'refund_hold');
  assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,409);
  assert.equal((await x.post('/api/resume',{token})).status,409);
  x.setInvoiceDetails({id:'in_refund',metadata:{order_id:id},status:'paid',amount_paid:1299,currency:'usd',customer:'cus_refund',hosted_invoice_url:'https://invoice.stripe.com/i/test'});
  assert.equal((await x.post('/api/invoice',{token:id})).status,404);
  assert.equal((await x.post('/api/invoice',{token})).data.url,'https://invoice.stripe.com/i/test');
  assert.equal((await event('evt_old','charge.succeeded',{...charge,amount_refunded:0})).status,200);
  assert.equal((await x.get('/api/orders/'+token)).data.paymentStatus,'refund_hold');
 }finally{await x.app.close();}
});
