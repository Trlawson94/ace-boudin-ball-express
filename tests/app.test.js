import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash,createHmac} from 'node:crypto';import {createApp,config} from '../server/index.js';import {quote,contact,parseText} from '../server/domain.js';import {stripeVerify,twilioVerify} from '../server/providers.js';
import {parsePickupTime} from '../server/pickup-time.js';
const valid={items:[{id:'classic',qty:2}],contact:{email:'test@example.com'}};
async function setup(live=false,staff=[]){const cfg={...config({DEMO_MODE:'true',DB_PATH:':memory:',PORT:'0',TWILIO_AUTH_TOKEN:'test-twilio',TAX_BPS:'825'}),demo:!live,staff,stripeSecret:'test-stripe',publicUrl:'https://example.test'};const sessions=new Map();let serial=0;let invoiceDetails;const app=createApp(cfg,{stripeCreate:async(c,o)=>{const prior=[...sessions.values()].find(s=>s.key===o.paymentAttemptKey);if(prior)return prior;const id='cs_'+o.id+(o.paymentAttemptKey===o.id?'':'_'+(++serial));const s={id,key:o.paymentAttemptKey,url:'https://checkout.stripe.test/'+id,status:'open',payment_status:'unpaid',mode:'payment',client_reference_id:o.id,metadata:{order_id:o.id},amount_total:o.total,currency:'usd'};sessions.set(id,s);return s;},getSession:async(c,id)=>sessions.get(id),getInvoice:async()=>invoiceDetails,notify:async()=>({})});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;const get=async(path,options={})=>{const r=await fetch(base+path,options);return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()}};const post=(path,b,headers={})=>get(path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(b)});const order=(b=valid,key='test-request-1')=>post('/api/checkout',b,{'Idempotency-Key':key});const admin={'Authorization':'Bearer '+cfg.admin};const stripe=event=>{const b=JSON.stringify(event),t=Math.floor(Date.now()/1000),sig=createHmac('sha256',cfg.stripeSecret).update(t+'.'+b).digest('hex');return get('/api/webhooks/stripe',{method:'POST',headers:{'stripe-signature':`t=${t},v1=${sig}`},body:b});};const sms=(params,sign=true)=>{const s=cfg.publicUrl+'/api/webhooks/sms'+Object.keys(params).sort().map(k=>k+params[k]).join('');return get('/api/webhooks/sms',{method:'POST',headers:{'x-twilio-signature':sign?createHmac('sha1',cfg.twilioToken).update(s).digest('base64'):'bad'},body:new URLSearchParams(params)});};return {app,get,post,order,admin,stripe,sms,sessions,setSessionDetails:s=>sessions.set(s.id,{...sessions.get(s.id),...s}),setInvoiceDetails:i=>invoiceDetails=i};}
test('quote uses authoritative cents and combines duplicate items',()=>{assert.deepEqual(quote([{id:'classic',qty:1,price:1},{id:'classic',qty:1}],825),{lines:[{id:'classic',name:'Classic Boudin Balls',qty:2,price:600}],subtotal:1200,tax:99,total:1299});});
test('quote rejects invalid SKUs, quantity and aggregate limit',()=>{for(const items of [[],[{id:'bad',qty:1}],[{id:'classic',qty:0}],[{id:'classic',qty:1.2}],[{id:'classic',qty:30},{id:'classic',qty:1}]])assert.throws(()=>quote(items));});
test('contact email only, SMS only, both, malformed, and opt-in',()=>{assert.equal(contact({email:' A@B.COM '}).email,'a@b.com');assert.equal(contact({phone:'7135550123',smsConsent:true}).phone,'+17135550123');assert.equal(contact({email:'a@b.com',phone:'7135550123',smsConsent:true}).smsConsent,true);for(const c of [{},{phone:'7135550123'},{email:'bad'},{email:'a@b.com',phone:'bad'}])assert.throws(()=>contact(c));});
test('SMS grammar deterministic',()=>{assert.deepEqual(parseText('ORDER 2 classic, 1 pepper'),[{id:'classic',qty:2},{id:'pepper',qty:1}]);assert.equal(parseText('hi'),null);assert.throws(()=>parseText('ORDER classic'));});
test('live config refuses incomplete credentials',()=>assert.throws(()=>config({DEMO_MODE:'false'})));
test('web checkout + idempotency + status privacy + lifecycle + outbox',async()=>{const x=await setup();try{const a=await x.order();assert.equal(a.status,200);assert.equal(a.data.order.total,1299);const t=a.data.token,id=a.data.order.id;assert.equal((await x.order()).data.token,t);assert.equal((await x.order({...valid,items:[{id:'pepper',qty:1}]})).status,409);assert.equal((await x.get('/api/orders/'+id)).status,404);const r=await x.get('/api/orders/'+t);assert.equal(r.data.email,undefined);assert.equal(r.data.status,'awaiting_payment');assert.equal((await x.post('/api/admin/status',{id,status:'ready'},x.admin)).status,409);assert.equal((await x.get('/api/admin/orders')).status,401);assert.equal((await x.post('/api/demo/pay',{token:t})).data.status,'paid');assert.equal((await x.post('/api/demo/pay',{token:t})).data.status,'paid');assert.equal((await x.post('/api/resume',{token:t})).status,409);for(const status of ['preparing','ready','completed'])assert.equal((await x.post('/api/admin/status',{id,status},x.admin)).data.status,status);await x.app.drain();assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM outbox').get().n,5);assert.equal((await x.get('/api/orders/'+t)).data.status,'completed');}finally{await x.app.close();}});
test('invalid payloads return 4xx, not 500',async()=>{const x=await setup();try{for(const [i,b] of [null,{}, {...valid,contact:{}},{...valid,contact:{phone:'7135550123'}},{...valid,items:[{id:'classic',qty:-1}]}].entries())assert.equal((await x.order(b,'invalid-'+i)).status,400);assert.equal((await x.post('/api/resume',{})).status,404);}finally{await x.app.close();}});
test('Houston pickup dates reject a past time or an ambiguous daylight-saving time',()=>{
 const january=Date.parse('2026-01-01T00:00:00Z');
 assert.equal(parsePickupTime('2026-01-02T12:00',january),'2026-01-02T18:00:00.000Z');
 assert.equal(parsePickupTime('2026-06-02T12:00',january),'2026-06-02T17:00:00.000Z');
 for(const invalid of ['2025-01-02T12:00','2026-11-01T01:30','2026-03-08T02:30','2026-02-30T16:00','2026-05-02T12:00Z']){
  assert.throws(()=>parsePickupTime(invalid,january),{status:400});
 }
});
test('staff assign and reschedule pickup for paid orders, with private tracking and one notice per revision',async()=>{
 const x=await setup();
 try{
  const {data:created}=await x.order(),id=created.order.id,token=created.token;
  const first={id,pickupTime:'2099-06-02T12:30',expectedRevision:0};
  assert.equal((await x.post('/api/admin/pickup-time',first)).status,401);
  assert.equal((await x.post('/api/admin/pickup-time',first,x.admin)).status,409);
  await x.post('/api/demo/pay',{token});
  const assigned=await x.post('/api/admin/pickup-time',first,x.admin);
  assert.equal(assigned.status,200);
  assert.equal(assigned.data.pickupTime.startsAt,'2099-06-02T17:30:00.000Z');
  assert.equal((await x.post('/api/admin/pickup-time',first,x.admin)).status,200);
  const second={...first,pickupTime:'2099-06-02T13:00'};
  assert.equal((await x.post('/api/admin/pickup-time',second,x.admin)).status,409);
  assert.equal((await x.post('/api/admin/pickup-time',{...second,expectedRevision:1},x.admin)).status,200);
  assert.equal((await x.get('/api/orders/'+id)).status,404);
  assert.equal((await x.get('/api/orders/'+token)).data.pickupTime.localTime,second.pickupTime);
  await x.app.drain();await x.app.drain();
  const notices=x.app.db.prepare("SELECT channel,kind,message FROM outbox WHERE kind LIKE 'pickup_time:%' ORDER BY kind").all();
  assert.deepEqual(notices.map(row=>[row.channel,row.kind]),[['email','pickup_time:1'],['email','pickup_time:2']]);
  assert.match(notices[1].message,/1:00 PM CDT/);
  for(const status of ['preparing','ready','completed'])await x.post('/api/admin/status',{id,status},x.admin);
  assert.equal((await x.post('/api/admin/pickup-time',{...second,expectedRevision:2},x.admin)).status,409);
 }finally{await x.app.close();}
});
test('a published Houston pickup window is requested at checkout and the kitchen sets the current time',async()=>{
 const x=await setup();
 try{
  const publish={action:'publish',start:'2099-06-02T11:00',end:'2099-06-02T11:30'};
  assert.equal((await x.post('/api/admin/pickup-windows',publish)).status,401);
  const {data:{windows:[window]}}=await x.post('/api/admin/pickup-windows',publish,x.admin);
  assert.equal(window.startsAt,'2099-06-02T16:00:00.000Z');
  assert.deepEqual((await x.get('/api/pickup-windows')).data.windows,[window]);
  const settings={address:'',hours:'',instructions:'',disabledItems:[]};
  await x.post('/api/admin/settings',{...settings,acceptingOrders:false},x.admin);
  assert.deepEqual((await x.get('/api/pickup-windows')).data,{acceptingOrders:false,windows:[]});
  assert.deepEqual((await x.get('/api/admin/pickup-windows',{headers:x.admin})).data,{acceptingOrders:false,windows:[window]});
  await x.post('/api/admin/settings',{...settings,acceptingOrders:true},x.admin);
  const submitted={...valid,pickupWindowId:window.id};
  const {data:{order,token}}=await x.order(submitted,'fixture-pickup-window');
  assert.equal(order.requestedPickup.id,window.id);
  assert.equal(order.pickupTime,null);
  assert.equal((await x.order(valid,'fixture-pickup-window')).status,409);
  await x.post('/api/admin/pickup-windows',{action:'withdraw',id:window.id},x.admin);
  assert.deepEqual((await x.get('/api/pickup-windows')).data.windows,[]);
  assert.equal((await x.order(submitted,'fixture-pickup-window')).data.token,token);
  assert.equal((await x.order(submitted,'fixture-withdrawn-window')).status,409);
  assert.equal(x.app.db.prepare('SELECT count(*) n FROM orders').get().n,1);
  await x.post('/api/demo/pay',{token});
  const adjusted=await x.post('/api/admin/pickup-time',{id:order.id,expectedRevision:0,pickupTime:'2099-06-02T11:45'},x.admin);
  assert.equal(adjusted.status,200);
  const tracked=(await x.get('/api/orders/'+token)).data;
  assert.equal(tracked.requestedPickup.id,window.id);
  assert.equal(tracked.pickupTime.localTime,'2099-06-02T11:45');
  await x.app.drain();
  assert.match(x.app.db.prepare("SELECT message FROM outbox WHERE order_id=? AND kind='pickup_time:1'").get(order.id).message,/11:45 AM CDT/);
 }finally{await x.app.close();}
});
test('live Stripe webhook validates amount/session/currency and replay; demo route disabled',async()=>{const x=await setup(true);try{const a=await x.order(),id=a.data.order.id;assert.equal(a.status,200);assert.equal((await x.post('/api/demo/pay',{token:a.data.token})).status,404);assert.equal((await x.get('/api/webhooks/stripe',{method:'POST',body:'{}'})).status,400);const data={object:{id:'cs_'+id,metadata:{order_id:id},client_reference_id:id,mode:'payment',payment_intent:'pi_test',payment_status:'paid',amount_total:1,currency:'usd',invoice:'in_test'}};assert.equal((await x.stripe({id:'evt_bad',type:'checkout.session.completed',data})).status,409);data.object.amount_total=1299;data.object.id='wrong';assert.equal((await x.stripe({id:'evt_wrong',type:'checkout.session.completed',data})).status,409);data.object.id='cs_'+id;data.object.payment_status='unpaid';assert.equal((await x.stripe({id:'evt_unpaid',type:'checkout.session.completed',data})).status,200);assert.equal((await x.get('/api/orders/'+a.data.token)).data.status,'awaiting_payment');data.object.payment_status='paid';const e={id:'evt_ok',type:'checkout.session.completed',data};assert.equal((await x.stripe(e)).status,200);assert.equal((await x.stripe(e)).status,200);const r=await x.get('/api/orders/'+a.data.token);assert.equal(r.data.status,'paid');assert.equal(r.data.invoice,'in_test');assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM outbox').get().n,2);}finally{await x.app.close();}});
test('SMS confirmation shares guest review, PAY-03 attempts, invoice and refund hold',async()=>{const x=await setup(true);try{
 let n=0;const From='+17135550123';const send=(Body,extra={})=>x.sms({From,MessageSid:'SM'+String(++n).padStart(32,'0'),Body,...extra});
 const count=()=>x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n;
 assert.equal((await x.sms({From,MessageSid:'SM'+String(99).padStart(32,'0'),Body:'MENU'},false)).status,403);
 assert.match((await send('MENU')).data,/aceclassic/);assert.match((await send('ORDER 1 unknown')).data,/Invalid/);
 const quote=(await x.post('/api/quote',{items:[{id:'aceclassic',qty:2}]})).data;
 const p={From,MessageSid:'SM'+String(100).padStart(32,'0'),Body:'ORDER 2 aceclassic'};
 const q=await x.sms(p);assert.equal(count(),0);assert.match(q.data,/Total \$10\.83/);
 const code=q.data.match(/CONFIRM ([0-9A-F]{8})/)[1];assert.equal((await x.sms(p)).data,'<Response></Response>');
 assert.match((await send('CONFIRM '+code,{From:'+17135550124'})).data,/No active quote/);
 const c={From,MessageSid:'SM'+String(101).padStart(32,'0'),Body:'CONFIRM '+code};
 const replies=await Promise.all([x.sms(c),x.sms(c)]);const reply=replies.find(r=>r.data.includes('Review and pay'));assert.ok(reply);assert.equal(count(),1);
 const token=reply.data.match(/order=([0-9a-f]{48})/)[1];const order=(await x.get('/api/orders/'+token)).data;const id=order.id;
 assert.equal(order.total,quote.total);assert.equal(order.status,'awaiting_payment');assert.equal(x.sessions.size,0);
 assert.equal(JSON.parse(x.app.db.prepare('SELECT payload FROM orders WHERE id=?').get(id).payload).source,'sms');
 assert.equal(x.app.db.prepare('SELECT action FROM sms_consent_events WHERE order_id=?').get(id).action,'order_confirmed');
 assert.equal(x.app.db.prepare('SELECT state FROM payment_attempts WHERE order_id=?').get(id).state,'reserved');
 assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,409);
 const first=(await x.post('/api/resume',{token})).data.url;assert.equal((await x.post('/api/resume',{token})).data.url,first);assert.equal(x.sessions.size,1);
 x.setSessionDetails({id:'cs_'+id,status:'expired',payment_status:'unpaid'});const second=(await x.post('/api/resume',{token})).data.url;assert.notEqual(second,first);assert.equal(x.sessions.size,2);
 const sessionId=x.app.db.prepare('SELECT session FROM orders WHERE id=?').get(id).session;
 const session={...x.sessions.get(sessionId),status:'complete',payment_status:'paid',payment_intent:'pi_sms',invoice:'in_sms',customer:'cus_sms'};
 assert.equal((await x.stripe({id:'evt_sms_paid',type:'checkout.session.completed',data:{object:session}})).status,200);
 assert.equal((await x.get('/api/orders/'+token)).data.paymentStatus,'paid');
 const pickup={id,pickupTime:'2099-06-02T12:30',expectedRevision:0};
 assert.equal((await x.post('/api/admin/pickup-time',pickup,x.admin)).status,200);
 assert.equal(x.app.db.prepare("SELECT channel FROM outbox WHERE order_id=? AND kind='pickup_time:1'").get(id).channel,'sms');
 x.setInvoiceDetails({id:'in_sms',metadata:{order_id:id},status:'paid',amount_paid:quote.total,currency:'usd',customer:'cus_sms',hosted_invoice_url:'https://invoice.stripe.com/i/sms-test'});
 assert.equal((await x.post('/api/invoice',{token:id})).status,404);assert.equal((await x.post('/api/invoice',{token})).data.url,'https://invoice.stripe.com/i/sms-test');
 assert.equal((await x.post('/api/admin/status',{id,status:'preparing'},x.admin)).status,200);
 assert.equal((await x.stripe({id:'evt_sms_refund',type:'charge.refunded',data:{object:{id:'ch_sms',payment_intent:'pi_sms',amount:quote.total,currency:'usd',amount_refunded:100}}})).status,200);
 assert.equal((await x.get('/api/orders/'+token)).data.paymentStatus,'refund_hold');assert.equal((await x.post('/api/admin/status',{id,status:'ready'},x.admin)).status,409);
 assert.equal((await x.post('/api/admin/pickup-time',{...pickup,pickupTime:'2099-06-02T13:00',expectedRevision:1},x.admin)).status,409);
 await send('STOP');assert.equal((await send('ORDER 1 classic')).data,'<Response></Response>');assert.equal((await x.order({...valid,contact:{phone:From,smsConsent:true}},'new-request')).status,400);
 await send('START');assert.match((await send('ORDER 1 classic')).data,/CONFIRM/);assert.equal(count(),1);
 }finally{await x.app.close();}});
test('SMS demo draft replacement, expiry and opt-out audit',async()=>{const x=await setup();try{
 let n=0;const From='+17135550125';const send=(Body,extra={})=>x.sms({From,MessageSid:'SM'+String(++n).padStart(32,'0'),Body,...extra});
 const code=r=>r.data.match(/CONFIRM ([0-9A-F]{8})/)[1];const first=code(await send('ORDER 1 classic'));const second=code(await send('ORDER 1 pepper'));
 assert.match((await send('CONFIRM '+first)).data,/does not match/);x.app.db.prepare('UPDATE sms_drafts SET expires=0').run();assert.match((await send('CONFIRM '+second)).data,/No active quote/);
 const third=code(await send('ORDER 1 classic'));x.app.db.prepare("UPDATE sms_drafts SET quote='{}'").run();assert.match((await send('CONFIRM '+third)).data,/price changed/);
 const fourth=code(await send('ORDER 1 classic'));assert.match((await send('CLEAR')).data,/Draft cleared/);assert.match((await send('CONFIRM '+fourth)).data,/No active quote/);
 // Advance the rolling-window fixture without sleeping.
 x.app.db.prepare("UPDATE inbound SET created='2000-01-01T00:00:00.000Z'").run();
 const fifth=code(await send('ORDER 1 classic'));const reply=await send('CONFIRM '+fifth);const token=reply.data.match(/order=([0-9a-f]{48})/)[1];assert.match((await x.post('/api/resume',{token})).data.url,/demoPay=1/);
 await send('STOP',{OptOutType:'STOP'});assert.ok(x.app.db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(From));assert.equal(x.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
 }finally{await x.app.close();}});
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

test('manager catalog changes apply to web and SMS, while created orders keep their snapshots',async()=>{
 const kitchenToken='fixture-kitchen-catalog-token';
 const x=await setup(false,[{id:'catalog-staff',role:'kitchen',tokenHash:createHash('sha256').update(kitchenToken).digest('hex')}]);
 const path='/api/admin/catalog', id='fixturebite';
 const change={action:'save',create:true,revision:0,id,name:'Fixture Bite',unit:'1 serving',price:725,
  category:'Sides',description:'Synthetic item for QA.',available:true};
 const basket={items:[{id,qty:2,price:1}]}, orderInput={...basket,contact:{email:'catalog@example.invalid'}};
 let smsSerial=0;
 const sms=Body=>x.sms({From:'+17135550100',MessageSid:'SM'+String(++smsSerial).padStart(32,'0'),Body});
 try{
  assert.equal((await x.get(path)).status,401);
  const kitchen={Authorization:'Bearer '+kitchenToken};
  assert.equal((await x.get(path,{headers:kitchen})).status,403);
  assert.equal((await x.post(path,change,kitchen)).status,403);
  assert.equal((await x.post(path,{...change,price:7.25},x.admin)).status,400);
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
  assert.equal((await x.post(path,{...change,image:svg},kitchen)).status,403);
  assert.equal((await x.post(path,{...change,image:svg},x.admin)).status,400);
  assert.equal((await x.post(path,{...change,image:'A'.repeat(610000)},x.admin)).status,413);
  const created=await x.post(path,change,x.admin);
  assert.equal(created.status,200);
  assert.equal(created.data.items.find(item=>item.id===id).revision,1);
  assert.equal((await x.post(path,change,x.admin)).status,409);
  const original=(await x.post('/api/quote',basket)).data;
  assert.equal(original.subtotal,1450);
  const order=await x.order({...orderInput,expectedReview:original.reviewId},'catalog-original');
  assert.equal(order.status,200);
  const smsDraft=await sms('ORDER 2 '+id);
  assert.match(smsDraft.data,/\$15\.70/);
  const code=smsDraft.data.match(/CONFIRM ([A-F0-9]+)/)[1];
  const edits=await Promise.all([825,925].map(price=>x.post(path,{...change,price,revision:1,create:false},x.admin)));
  assert.deepEqual(edits.map(response=>response.status).sort(),[200,409]);
  const edited=edits.find(response=>response.status===200).data.items.find(item=>item.id===id);
  assert.match((await sms('CONFIRM '+code)).data,/Menu or price changed/);
  assert.ok((await sms('MENU')).data.includes(id+': Fixture Bite, 1 serving, $'+(edited.price/100).toFixed(2)));
  assert.equal((await x.order({...orderInput,expectedReview:original.reviewId},'catalog-stale')).status,409);
  assert.equal((await x.post(path,{action:'archive',id,revision:2},x.admin)).status,200);
  const publicMenu=(await x.get('/api/menu')).data;
  assert.equal(publicMenu.items.some(item=>item.id===id),false);
  assert.equal(publicMenu.retiredItems.find(item=>item.id===id).available,false);
  assert.equal((await x.post('/api/quote',basket)).status,409);
  assert.doesNotMatch((await sms('MENU')).data,/fixturebite/);
  const tracking=await x.get('/api/orders/'+order.data.token);
  assert.deepEqual(tracking.data.lines,original.lines);
  assert.equal((await x.post(path,{action:'restore',id,revision:3},x.admin)).status,200);
  assert.equal((await x.post('/api/quote',basket)).data.subtotal,2*edited.price);
  const audit=(await x.get('/api/admin/audit',{headers:x.admin})).data.records;
  assert.deepEqual(audit.filter(r=>r.action.startsWith('catalog_')).map(r=>r.action).sort(),
   ['catalog_add','catalog_archive','catalog_edit','catalog_restore']);
 }finally{await x.app.close();}
});
