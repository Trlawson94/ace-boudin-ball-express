import {catalogBodyLimit,readProductImage} from './product-image.js';
import {menu} from './menu.js';
import {kitchenCatalog,managerCatalog,saveCatalog} from './catalog.js';
import http from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,extname,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openConfiguredDb,tx} from './db.js';
import {staffCredentials,staffActor,settings,pickupSettings,manager,saveSettings,kitchenOrders,advanceOrder,auditHistory,assignPickupTime,operatingPickupWindows,updatePickupWindows} from './kitchen.js';
import {getPickupTime,pickupTimeView,pickupWindows,pickupWindowView,requestedPickupWindow} from './pickup-time.js';
import {databaseSettings} from './database-config.js';
import {createSmsHandler} from './sms.js';
import {createNotificationQueue} from './notification-queue.js';
import {contact,Problem,fail} from './domain.js';
import {reviewQuote,assertReview,assertReplay} from './guest-checkout.js';
import {stripeVerify,stripeCheckout,stripeGet,stripeInvoice,sendNotification,twilioVerify,sendGridVerify} from './providers.js';
import {stripeId,paymentEvidence,refundHold,paymentStatus,checkoutMatches,recordCustomer,openCheckout,recordCharge,recordRefund,markAttempt,hostedInvoiceUrl} from './payments.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../web');
const now=()=>new Date().toISOString();
export function config(env=process.env){const demo=env.DEMO_MODE!=='false';const port=Number(env.PORT||3000);const cfg={demo,port,publicUrl:(env.PUBLIC_URL||`http://localhost:${port}`).replace(/\/$/,''),dbPath:env.DB_PATH||'data/orders.sqlite',database:databaseSettings(env,demo),taxBps:Number(env.TAX_BPS||0),staff:staffCredentials(env.STAFF_CREDENTIALS),pickupEnabled:demo||env.PICKUP_ORDERS_ENABLED==='true',pickup:{address:(env.PICKUP_ADDRESS||'').trim(),hours:(env.PICKUP_HOURS||'').trim(),instructions:(env.PICKUP_INSTRUCTIONS||'').trim(),acceptingOrders:demo||(env.PICKUP_ORDERS_ENABLED==='true'&&Boolean(env.PICKUP_ADDRESS?.trim())&&Boolean(env.PICKUP_HOURS?.trim()))},admin:env.ADMIN_TOKEN||(demo?'local-demo-admin':''),stripeKey:env.STRIPE_SECRET_KEY,stripeSecret:env.STRIPE_WEBHOOK_SECRET,twilioSid:env.TWILIO_ACCOUNT_SID,twilioToken:env.TWILIO_AUTH_TOKEN,twilioFrom:env.TWILIO_FROM,emailKey:env.SENDGRID_API_KEY,emailFrom:env.EMAIL_FROM,emailWebhookKey:env.SENDGRID_EVENT_WEBHOOK_PUBLIC_KEY};if(!Number.isInteger(cfg.taxBps)||cfg.taxBps<0||cfg.taxBps>10000)throw Error('Invalid TAX_BPS');if(!demo&&(env.CATALOG_APPROVED!=='true'||!cfg.stripeKey||!cfg.stripeSecret||!cfg.twilioSid||!cfg.twilioToken||!cfg.twilioFrom||!cfg.emailKey||!cfg.emailFrom||cfg.admin.length<32||!cfg.publicUrl.startsWith('https://')||env.TAX_BPS===undefined))throw Error('Live mode requires CATALOG_APPROVED=true, all provider credentials, HTTPS PUBLIC_URL, explicit TAX_BPS and a 32+ character ADMIN_TOKEN');return cfg;}
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
async function raw(req,limit=65536){let n=0;const buf=[];for await(const b of req){n+=b.length;if(n>limit)fail('Request too large',413);buf.push(b);}return Buffer.concat(buf);}
async function body(req,limit){if(!String(req.headers['content-type']).startsWith('application/json'))fail('JSON required',415);try{const b=JSON.parse(await raw(req,limit));if(!b||typeof b!=='object'||Array.isArray(b))fail('JSON object required');return b;}catch(e){if(e instanceof Problem)throw e;fail('Invalid JSON');}}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2'};
export function createApp(cfg,overrides={}){
 const db=openConfiguredDb(cfg);const defaults=cfg.pickup;cfg={...cfg};Object.defineProperty(cfg,'pickup',{get:()=>pickupSettings(db,cfg,defaults)});const catalog=()=>kitchenCatalog(db,defaults);const stripeCreate=overrides.stripeCreate||stripeCheckout;const getSession=overrides.getSession||stripeGet;const notify=overrides.notify||sendNotification;const getInvoice=overrides.getInvoice||stripeInvoice;
 const byId=id=>typeof id==='string'?db.prepare('SELECT * FROM orders WHERE id=?').get(id):undefined;const byToken=token=>typeof token==='string'?db.prepare('SELECT * FROM orders WHERE token=?').get(token):undefined;const unpack=r=>({...JSON.parse(r.payload),id:r.id,token:r.token,status:r.status,invoice:r.invoice,created:r.created,updated:r.updated});
 const view=r=>{const o=unpack(r);return {id:o.id,status:o.status,paymentStatus:paymentStatus(db,r,cfg.demo),lines:o.lines,subtotal:o.subtotal,tax:o.tax,total:o.total,invoice:o.invoice,created:o.created,updated:o.updated,pickup:o.pickup||null,requestedPickup:o.requestedPickup||null,pickupTime:pickupTimeView(getPickupTime(db,r.id)),demo:cfg.demo};};
 const link=r=>`${cfg.publicUrl}/?order=${r.token}`;
 const optout=p=>!!db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(p);
 const {enqueue,drain,receipt,wait}=createNotificationQueue({db,cfg,notify});
 function paymentFailure(r){const a=db.prepare('SELECT attempt FROM payment_attempts WHERE order_id=? ORDER BY attempt DESC LIMIT 1').get(r.id)?.attempt||1;enqueue(r,a===1?'payment_failed':'payment_failed:'+a);}
 function refundNotices(r){const e=evidence(r.id);if(!e||!refundHold(db,e.intent_id))return;enqueue(r,'refund_hold');for(const refund of db.prepare("SELECT DISTINCT r.refund_id FROM stripe_refund_evidence r LEFT JOIN stripe_charge_evidence c ON c.charge_id=r.charge_id WHERE r.state='succeeded' AND (r.intent_id=? OR c.intent_id=?)").all(e.intent_id,e.intent_id))enqueue(r,'refunded:'+refund.refund_id);}
 function createOrder(input,key,source='web',inTransaction=false){
  if(!input||typeof input!=='object')fail('Invalid order.');
  if(typeof key!=='string'||key.length<8||key.length>150)fail('A request key is required.');
  const c=contact(input.contact);
  const persist=()=>{
   if(c.phone&&optout(c.phone))fail('This number has opted out. Use email or opt back in before ordering.');
   const prior=db.prepare('SELECT * FROM orders WHERE request_key=?').get(key);
   if(prior){
    const payload=JSON.parse(prior.payload);
    assertReplay(payload,input.items,c,source,input.expectedReview);
    if((payload.requestedPickup?.id??null)!==(input.pickupWindowId??null))fail('Request key already used for a different pickup window.',409);
    return prior;
   }
   const {acceptingOrders,address,hours,instructions}=cfg.pickup;
   if(acceptingOrders===false)fail('New pickup orders are currently unavailable.',409);
   const {reviewId,...q}=reviewQuote(input.items,cfg.taxBps,catalog());
   assertReview(input.expectedReview,q);
   const requestedPickup=requestedPickupWindow(db,input.pickupWindowId);
   const payload=JSON.stringify({...q,taxBps:cfg.taxBps,...c,source,pickup:{address,hours,instructions},requestedPickup});
   const id=randomUUID(),token=randomBytes(24).toString('hex'),t=now();
   db.prepare('INSERT INTO orders(id,token,request_key,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)').run(id,token,key,payload,'awaiting_payment',t,t);
   if(!cfg.demo)db.prepare('INSERT INTO payment_attempts VALUES(?,?,?,?,?,?)').run(id,1,id,null,'reserved',t);
   const row=byId(id);
   if(source==='web'){
    if(c.smsConsent)db.prepare('INSERT INTO web_order_sms_consent VALUES(?,?,?)').run(id,'sms-transactional-v1',t);
    enqueue(row,'order_confirmed');
   }
   return row;
  };
  return inTransaction?persist():tx(db,persist);
 }
 const smsHandler=createSmsHandler({db,cfg,createOrder:(input,key)=>createOrder(input,key,'sms',true),link,catalog});
 async function checkout(r){return openCheckout({db,cfg,r,byId,unpack,stripeCreate,getSession,now,link});}
 function markPaid(r,invoice){if(r.status==='awaiting_payment'){db.prepare("UPDATE orders SET status='paid',invoice=?,updated=? WHERE id=?").run(invoice||r.invoice||null,now(),r.id);enqueue(byId(r.id),'paid');}else if(invoice&&!r.invoice)db.prepare('UPDATE orders SET invoice=?,updated=? WHERE id=?').run(invoice,now(),r.id);}
 const evidence=id=>paymentEvidence(db,id);
 const matches=(r,s)=>checkoutMatches(r,s)&&s.payment_status==='paid';
 async function stripeEvent(event){
  if(typeof event.id!=='string'||!event.id||typeof event.type!=='string')fail('Invalid event');
  if((cfg.stripeKey?.startsWith('sk_live_')&&event.livemode!==true)||(cfg.stripeKey?.startsWith('sk_test_')&&event.livemode!==false))fail('Stripe mode mismatch',409);
  if(db.prepare('SELECT 1 FROM events WHERE id=?').get(event.id))return;
  const s=event.data?.object||{};
  let invoiceSession,failedSession;
  if(event.type==='payment_intent.payment_failed'&&s.metadata?.order_id){const r=byId(s.metadata.order_id);if(r?.session&&!evidence(r.id))failedSession=await getSession(cfg,r.session);}
  if(event.type==='invoice.paid'&&s.metadata?.order_id){
   const r=byId(s.metadata.order_id);
   if(r){
    if(!r.session||!evidence(r.id))fail('Awaiting verified checkout evidence',409);
    invoiceSession=await getSession(cfg,r.session);
   }
  }
  return tx(db,()=>{
   if(db.prepare('SELECT 1 FROM events WHERE id=?').get(event.id))return;
   let orderId=null;
   if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)&&s.payment_status==='paid'){
    const r=byId(s.metadata?.order_id),intent=stripeId(s.payment_intent,'pi_'),invoice=stripeId(s.invoice,'in_');
    if(!matches(r,s)||!intent||s.invoice!=null&&!invoice)fail('Payment does not match order',409);orderId=r.id;recordCustomer(db,r,s);
    const prior=evidence(r.id);
    if(prior&&(prior.session_id!==s.id||prior.intent_id!==intent||prior.invoice_id&&invoice&&prior.invoice_id!==invoice))fail('Conflicting payment evidence',409);
    if(!prior)db.prepare('INSERT INTO payment_evidence VALUES(?,?,?,?,?,?,?,?)').run(r.id,s.id,intent,invoice,s.amount_total,s.currency,event.id,now());
    else if(invoice&&!prior.invoice_id)db.prepare('UPDATE payment_evidence SET invoice_id=? WHERE order_id=?').run(invoice,r.id);
    const verifiedInvoice=evidence(r.id).invoice_id;
    db.prepare('UPDATE orders SET invoice=? WHERE id=?').run(verifiedInvoice,r.id);
    markAttempt(db,r,'paid');if(!refundHold(db,intent))markPaid(byId(r.id),verifiedInvoice);else refundNotices(byId(r.id));if(prior&&!prior.invoice_id&&verifiedInvoice)enqueue(byId(r.id),'invoice_available');
   }
   if(event.type==='invoice.paid'&&invoiceSession){
    const r=byId(s.metadata.order_id),prior=r&&evidence(r.id),invoice=stripeId(s.id,'in_');
    if(!prior||!matches(r,invoiceSession)||stripeId(invoiceSession.payment_intent,'pi_')!==prior.intent_id||!invoice||stripeId(invoiceSession.invoice,'in_')!==invoice||s.amount_paid!==prior.amount||s.currency!==prior.currency||prior.invoice_id&&prior.invoice_id!==invoice)fail('Invoice does not match verified checkout',409);
    orderId=r.id;recordCustomer(db,r,invoiceSession);recordCustomer(db,r,s);db.prepare('UPDATE payment_evidence SET invoice_id=? WHERE order_id=?').run(invoice,r.id);
    db.prepare('UPDATE orders SET invoice=?,updated=? WHERE id=?').run(invoice,now(),r.id);
    if(!prior.invoice_id)enqueue(byId(r.id),'invoice_available');
   }
   if(['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)){
    const r=byId(s.metadata?.order_id);
    if(r&&s.id===r.session&&checkoutMatches(r,s)&&!evidence(r.id)&&s.payment_status==='unpaid'){
     orderId=r.id;markAttempt(db,r,event.type.endsWith('expired')?'expired':'failed');
     if(event.type.endsWith('failed'))paymentFailure(r);
    }
   }
   if(event.type==='payment_intent.payment_failed'){
    const r=byId(s.metadata?.order_id);
    if(r&&r.status==='awaiting_payment'&&!evidence(r.id)&&s.amount===JSON.parse(r.payload).total&&s.currency==='usd'&&failedSession&&checkoutMatches(r,failedSession)&&stripeId(failedSession.payment_intent,'pi_')===s.id&&failedSession.payment_status==='unpaid'){
     // Failure is informational; never rotate an active Session on a decline.
     orderId=r.id;markAttempt(db,r,'failed');paymentFailure(r);
    }
   }
   if(['charge.succeeded','charge.refunded','charge.updated'].includes(event.type)){
    orderId=recordCharge(db,s,event);
    if(orderId)refundNotices(byId(orderId));
   }
   if(['refund.created','refund.updated','refund.failed'].includes(event.type)){
    orderId=recordRefund(db,s,event);
    if(orderId)refundNotices(byId(orderId));
   }
   db.prepare('INSERT INTO events VALUES(?,?)').run(event.id,now());
   db.prepare('INSERT INTO stripe_event_audit VALUES(?,?,?,?,?)').run(event.id,event.type,typeof s.id==='string'?s.id:null,orderId,now());
  });
 }

 const limits=new Map();function throttle(req){const k=req.socket.remoteAddress||'unknown',t=Date.now();let a=limits.get(k);if(!a||t-a.start>60000)a={start:t,n:0};if(++a.n>90)fail('Too many requests',429);limits.set(k,a);if(limits.size>10000)for(const [k,v] of limits)if(t-v.start>60000)limits.delete(k);}
 async function handler(req,res){res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src https://www.openstreetmap.org/export/embed.html; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");const u=new URL(req.url,'http://local'),p=u.pathname,m=req.method;
 try{if(p.startsWith('/api/')&&!p.includes('/webhooks/'))throttle(req);
  if(m==='GET'&&p==='/api/ready'){try{db.prepare('SELECT 1 AS ready').get();return json(res,200,{ready:true});}catch{return json(res,503,{ready:false});}}
  if(m==='GET'&&p==='/api/menu'){
   const items=catalog();
   return json(res,200,{items:items.filter(item=>!item.archived),retiredItems:items.filter(item=>item.archived)
    .map(({id,name,price,unit})=>({id,name,price,unit,archived:true,available:false})),demo:cfg.demo,taxBps:cfg.taxBps,pickup:cfg.pickup});
  }
  if(m==='GET'&&p==='/api/pickup-windows'){
   const acceptingOrders=cfg.pickup.acceptingOrders!==false;
   return json(res,200,{acceptingOrders,windows:acceptingOrders?pickupWindows(db).map(pickupWindowView):[]});
  }
  if(m==='POST'&&p==='/api/quote'){const input=await body(req);return json(res,200,reviewQuote(input.items,cfg.taxBps,catalog()));}
  if(m==='POST'&&p==='/api/checkout'){const input=await body(req);const r=await createOrder(input,req.headers['idempotency-key']);void drain();const c=r.status==='awaiting_payment'&&!evidence(r.id)?await checkout(r):{url:link(r)};return json(res,200,{...c,token:r.token,order:view(byId(r.id))});}
  if(m==='GET'&&p.startsWith('/api/orders/')){const r=byToken(p.slice(12));if(!r)fail('Order not found',404);return json(res,200,view(r));}
  if(m==='POST'&&p==='/api/invoice'){const b=await body(req),r=byToken(b.token);if(!r||cfg.demo)fail('Invoice not found',404);const e=evidence(r.id);if(!e?.invoice_id)fail('Invoice is not available yet',409);const inv=await getInvoice(cfg,e.invoice_id);const customer=db.prepare('SELECT customer_id FROM stripe_payment_customer WHERE order_id=?').get(r.id)?.customer_id;if(inv.id!==e.invoice_id||inv.metadata?.order_id!==r.id||inv.status!=='paid'||inv.amount_paid!==e.amount||inv.currency!==e.currency||(customer&&stripeId(inv.customer,'cus_')!==customer))fail('Invoice does not match order',409);const url=hostedInvoiceUrl(inv);if(!url)fail('Invoice link is not available yet',409);return json(res,200,{url});}
  if(m==='POST'&&p==='/api/resume'){const b=await body(req),r=byToken(b.token);if(!r)fail('Order not found',404);return json(res,200,await checkout(r));}
  if(m==='POST'&&p==='/api/demo/pay'){if(!cfg.demo)fail('Not found',404);const b=await body(req),r=byToken(b.token);if(!r)fail('Order not found',404);tx(db,()=>markPaid(byId(r.id),'demo_'+r.id));void drain();return json(res,200,view(byId(r.id)));}
  if(m==='POST'&&p==='/api/webhooks/stripe'){if(cfg.demo)fail('Not found',404);const b=await raw(req);if(!stripeVerify(b,req.headers['stripe-signature'],cfg.stripeSecret))fail('Invalid signature',400);await stripeEvent(JSON.parse(b));void drain();return json(res,200,{received:true});}
  if(m==='POST'&&p==='/api/webhooks/sms'){const reply=smsHandler(await raw(req),req.headers,req.url);res.writeHead(200,{'Content-Type':'text/xml; charset=utf-8','Cache-Control':'no-store'});return res.end(reply);}
  if(m==='POST'&&p==='/api/webhooks/sms-status'){
   if(cfg.demo)fail('Not found',404);
   const key=u.searchParams.get('attempt');
   if(!key||req.url!=='/api/webhooks/sms-status?attempt='+key||!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||''))fail('Invalid callback',400);
   const pairs=[...new URLSearchParams((await raw(req)).toString())],params=Object.fromEntries(pairs);
   if(pairs.length!==Object.keys(params).length||!twilioVerify(cfg.publicUrl+req.url,params,req.headers['x-twilio-signature'],cfg.twilioToken)||(cfg.twilioSid&&params.AccountSid!==cfg.twilioSid))fail('Invalid signature',403);
   const state=({queued:'accepted',accepted:'accepted',sending:'accepted',sent:'accepted',delivered:'delivered',undelivered:'failed',failed:'failed',canceled:'failed'})[params.MessageStatus];
   if(state&&/^SM[0-9a-f]{32}$/i.test(params.MessageSid||''))receipt('sms',key,params.MessageSid,state);
   return json(res,200,{received:true});
  }
  if(m==='POST'&&p==='/api/webhooks/email-status'){
   if(cfg.demo||!cfg.emailWebhookKey)fail('Not found',404);
   const b=await raw(req);if(!sendGridVerify(b,req.headers['x-twilio-email-event-webhook-timestamp'],req.headers['x-twilio-email-event-webhook-signature'],cfg.emailWebhookKey))fail('Invalid signature',403);
   const events=JSON.parse(b);if(!Array.isArray(events))fail('Invalid callback',400);
   for(const e of events){if(!e||typeof e!=='object')continue;const state=({processed:'accepted',deferred:'accepted',delivered:'delivered',bounce:'failed',dropped:'failed'})[e.event];if(state)receipt('email',e.notification_attempt,e.sg_message_id,state);}
   return json(res,200,{received:true});
  }
  if(p.startsWith('/api/admin/')){
   const actor=staffActor(cfg,req.headers.authorization);
   if(m==='GET'&&p==='/api/admin/notifications')return json(res,200,{notifications:db.prepare('SELECT id,order_id,channel,kind,state,attempts,last_error,next_attempt_at,updated_at FROM outbox ORDER BY id DESC LIMIT 200').all()});
   if(m==='GET'&&p==='/api/admin/orders')return json(res,200,{...kitchenOrders(db,cfg,view,u.searchParams),actor,pickup:cfg.pickup});
   if(m==='POST'&&p==='/api/admin/status'){const r=advanceOrder(db,cfg,actor,await body(req),enqueue,view);void drain();return json(res,200,r);}
   if(m==='POST'&&p==='/api/admin/pickup-time'){const r=assignPickupTime(db,cfg,actor,await body(req),enqueue,view);void drain();return json(res,200,r);}
   if(m==='GET'&&p==='/api/admin/pickup-windows')return json(res,200,{windows:operatingPickupWindows(db,actor),acceptingOrders:cfg.pickup.acceptingOrders!==false});
   if(m==='POST'&&p==='/api/admin/pickup-windows')return json(res,200,{windows:updatePickupWindows(db,actor,await body(req)),acceptingOrders:cfg.pickup.acceptingOrders!==false});
   if(m==='GET'&&p==='/api/admin/catalog')return json(res,200,managerCatalog(db,actor,defaults));
   if(m==='POST'&&p==='/api/admin/catalog'){
    manager(actor);
    return json(res,200,saveCatalog(db,actor,defaults,await body(req,catalogBodyLimit)));
   }
   if(m==='GET'&&p==='/api/admin/settings')return json(res,200,{settings:settings(db,defaults),pickup:cfg.pickup,catalog:catalog().filter(item=>menu.some(seed=>seed.id===item.id)),actor});
   if(m==='POST'&&p==='/api/admin/settings'){const s=saveSettings(db,actor,await body(req),defaults);return json(res,200,{settings:s,pickup:cfg.pickup,catalog:catalog().filter(item=>menu.some(seed=>seed.id===item.id)),actor});}
   if(m==='GET'&&p==='/api/admin/audit')return json(res,200,{records:auditHistory(db,actor,u.searchParams.get('orderId'))});
  }
  if(m==='GET'&&p.startsWith('/product-images/')){
   const image=readProductImage(db,p);
   if(!image)fail('Not found',404);
   res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':image.length,'Cache-Control':'public, max-age=300'});
   return res.end(image);
  }
  if(m==='GET'&&!p.startsWith('/api/')){const file=p==='/'||p==='/admin'?'index.html':p.slice(1);const path=resolve(root,file);if(!path.startsWith(root+'/')||!mime[extname(path)])fail('Not found',404);let content;try{content=await readFile(path);}catch{fail('Not found',404);}res.writeHead(200,{'Content-Type':mime[extname(path)],'Cache-Control':'no-cache'});return res.end(content);}
  fail('Not found',404);
 }catch(e){if(!(e instanceof Problem))console.error('Request failed:',e.name);if(!res.headersSent)json(res,e instanceof Problem?e.status:500,{error:e instanceof Problem?e.message:'Something went wrong. Please try again.'});else res.end();}}
 const server=http.createServer(handler);const timer=setInterval(()=>void drain(),30000);timer.unref();server.on('close',()=>clearInterval(timer));return {server,db,drain,close:async()=>{clearInterval(timer);await new Promise(r=>server.close(r));await wait();db.close();}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const cfg=config();const app=createApp(cfg);app.server.listen(cfg.port,cfg.demo?'127.0.0.1':'0.0.0.0',()=>console.log(`Ace Boudin Ball Express ${cfg.demo?'DEMO':'LIVE'}: ${cfg.publicUrl}`));}
