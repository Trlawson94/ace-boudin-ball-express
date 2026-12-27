import http from 'node:http';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,extname,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openDb,tx} from './db.js';
import {menu} from './menu.js';
import {contact,phoneNumber,parseText,Problem,fail,nextStatus} from './domain.js';
import {reviewQuote,assertReview,assertReplay} from './guest-checkout.js';
import {equal,stripeVerify,twilioVerify,stripeCheckout,stripeGet,stripeInvoice,sendNotification} from './providers.js';
import {stripeId,paymentEvidence,refundHold,eligible,paymentStatus,checkoutMatches,recordCustomer,openCheckout,recordCharge,recordRefund,markAttempt,hostedInvoiceUrl} from './payments.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../web');
const now=()=>new Date().toISOString();
const money=c=>`$${(c/100).toFixed(2)}`;
export function config(env=process.env){const demo=env.DEMO_MODE!=='false';const port=Number(env.PORT||3000);const cfg={demo,port,publicUrl:(env.PUBLIC_URL||`http://localhost:${port}`).replace(/\/$/,''),dbPath:env.DB_PATH||'data/orders.sqlite',taxBps:Number(env.TAX_BPS||0),pickup:{address:(env.PICKUP_ADDRESS||'').trim(),hours:(env.PICKUP_HOURS||'').trim(),instructions:(env.PICKUP_INSTRUCTIONS||'').trim(),acceptingOrders:demo||(env.PICKUP_ORDERS_ENABLED==='true'&&Boolean(env.PICKUP_ADDRESS?.trim())&&Boolean(env.PICKUP_HOURS?.trim()))},admin:env.ADMIN_TOKEN||(demo?'local-demo-admin':''),stripeKey:env.STRIPE_SECRET_KEY,stripeSecret:env.STRIPE_WEBHOOK_SECRET,twilioSid:env.TWILIO_ACCOUNT_SID,twilioToken:env.TWILIO_AUTH_TOKEN,twilioFrom:env.TWILIO_FROM,emailKey:env.SENDGRID_API_KEY,emailFrom:env.EMAIL_FROM};if(!Number.isInteger(cfg.taxBps)||cfg.taxBps<0||cfg.taxBps>10000)throw Error('Invalid TAX_BPS');if(!demo&&(env.CATALOG_APPROVED!=='true'||!cfg.stripeKey||!cfg.stripeSecret||!cfg.twilioSid||!cfg.twilioToken||!cfg.twilioFrom||!cfg.emailKey||!cfg.emailFrom||cfg.admin.length<32||!cfg.publicUrl.startsWith('https://')||env.TAX_BPS===undefined))throw Error('Live mode requires CATALOG_APPROVED=true, all provider credentials, HTTPS PUBLIC_URL, explicit TAX_BPS and a 32+ character ADMIN_TOKEN');return cfg;}
function json(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));}
async function raw(req){let n=0;const buf=[];for await(const b of req){n+=b.length;if(n>65536)fail('Request too large',413);buf.push(b);}return Buffer.concat(buf);}
async function body(req){if(!String(req.headers['content-type']).startsWith('application/json'))fail('JSON required',415);try{const b=JSON.parse(await raw(req));if(!b||typeof b!=='object'||Array.isArray(b))fail('JSON object required');return b;}catch(e){if(e instanceof Problem)throw e;fail('Invalid JSON');}}
const escapeXml=s=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
export function createApp(cfg,overrides={}){
 const db=openDb(cfg.dbPath);const stripeCreate=overrides.stripeCreate||stripeCheckout;const getSession=overrides.getSession||stripeGet;const notify=overrides.notify||sendNotification;const getInvoice=overrides.getInvoice||stripeInvoice;
 const byId=id=>typeof id==='string'?db.prepare('SELECT * FROM orders WHERE id=?').get(id):undefined;const byToken=token=>typeof token==='string'?db.prepare('SELECT * FROM orders WHERE token=?').get(token):undefined;const unpack=r=>({...JSON.parse(r.payload),id:r.id,token:r.token,status:r.status,invoice:r.invoice,created:r.created,updated:r.updated});
 const view=r=>{const o=unpack(r);return {id:o.id,status:o.status,paymentStatus:paymentStatus(db,r,cfg.demo),lines:o.lines,subtotal:o.subtotal,tax:o.tax,total:o.total,invoice:o.invoice,created:o.created,updated:o.updated,demo:cfg.demo};};
 const link=r=>`${cfg.publicUrl}/?order=${r.token}`;
 const optout=p=>!!db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(p);
 function enqueue(r,kind){const o=unpack(r);const msg=`Ace Boudin Ball Express: Order ${o.id.slice(0,8).toUpperCase()} is ${kind.replaceAll('_',' ')}. ${link(r)}`;for(const [channel,dest] of [['email',o.email],['sms',o.phone]])if(dest&&(channel!=='sms'||(o.smsConsent&&!optout(dest))))db.prepare('INSERT OR IGNORE INTO outbox(order_id,channel,kind,destination,message) VALUES(?,?,?,?,?)').run(r.id,channel,kind,dest,msg);}
 let draining=false;async function drain(){if(draining)return;draining=true;try{for(const n of db.prepare("SELECT * FROM outbox WHERE state='pending' AND attempts<5 ORDER BY id LIMIT 30").all()){if(n.channel==='sms'&&optout(n.destination)){db.prepare("UPDATE outbox SET state='suppressed' WHERE id=?").run(n.id);continue;}try{await notify(cfg,n);db.prepare("UPDATE outbox SET state=?, attempts=attempts+1 WHERE id=?").run(cfg.demo?'simulated':'sent',n.id);}catch{db.prepare("UPDATE outbox SET attempts=attempts+1,last_error='Provider request failed',state=CASE WHEN attempts>=4 THEN 'failed' ELSE 'pending' END WHERE id=?").run(n.id);}}}finally{draining=false;}}
 async function createOrder(input,key,source='web'){
  if(!input||typeof input!=='object')fail('Invalid order.');if(typeof key!=='string'||key.length<8||key.length>150)fail('A request key is required.');const c=contact(input.contact);if(c.phone&&optout(c.phone))fail('This number has opted out. Use email or opt back in before ordering.');let r=tx(db,()=>{const prior=db.prepare('SELECT * FROM orders WHERE request_key=?').get(key);if(prior){assertReplay(JSON.parse(prior.payload),input.items,c,source,input.expectedReview);return prior;}if(cfg.pickup?.acceptingOrders===false)fail('New pickup orders are currently unavailable.',409);const {reviewId,...q}=reviewQuote(input.items,cfg.taxBps);assertReview(input.expectedReview,q);const payload=JSON.stringify({...q,...c,source});const id=randomUUID(),token=randomBytes(24).toString('hex'),t=now();db.prepare('INSERT INTO orders(id,token,request_key,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)').run(id,token,key,payload,'awaiting_payment',t,t);if(!cfg.demo)db.prepare('INSERT INTO payment_attempts VALUES(?,?,?,?,?,?)').run(id,1,id,null,'reserved',t);return byId(id);});return r;
 }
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
    markAttempt(db,r,'paid');if(!refundHold(db,intent))markPaid(byId(r.id),verifiedInvoice);else enqueue(byId(r.id),'refund_hold');
   }
   if(event.type==='invoice.paid'&&invoiceSession){
    const r=byId(s.metadata.order_id),prior=r&&evidence(r.id),invoice=stripeId(s.id,'in_');
    if(!prior||!matches(r,invoiceSession)||stripeId(invoiceSession.payment_intent,'pi_')!==prior.intent_id||!invoice||stripeId(invoiceSession.invoice,'in_')!==invoice||s.amount_paid!==prior.amount||s.currency!==prior.currency||prior.invoice_id&&prior.invoice_id!==invoice)fail('Invoice does not match verified checkout',409);
    orderId=r.id;recordCustomer(db,r,invoiceSession);recordCustomer(db,r,s);db.prepare('UPDATE payment_evidence SET invoice_id=? WHERE order_id=?').run(invoice,r.id);
    db.prepare('UPDATE orders SET invoice=?,updated=? WHERE id=?').run(invoice,now(),r.id);
   }
   if(['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)){
    const r=byId(s.metadata?.order_id);
    if(r&&s.id===r.session&&checkoutMatches(r,s)&&!evidence(r.id)&&s.payment_status==='unpaid'){
     orderId=r.id;markAttempt(db,r,event.type.endsWith('expired')?'expired':'failed');
     if(event.type.endsWith('failed'))enqueue(r,'payment_failed');
    }
   }
   if(event.type==='payment_intent.payment_failed'){
    const r=byId(s.metadata?.order_id);
    if(r&&r.status==='awaiting_payment'&&!evidence(r.id)&&s.amount===JSON.parse(r.payload).total&&s.currency==='usd'&&failedSession&&checkoutMatches(r,failedSession)&&stripeId(failedSession.payment_intent,'pi_')===s.id&&failedSession.payment_status==='unpaid'){
     // Failure is informational; never rotate an active Session on a decline.
     orderId=r.id;markAttempt(db,r,'failed');enqueue(r,'payment_failed');
    }
   }
   if(['charge.succeeded','charge.refunded','charge.updated'].includes(event.type)){
    orderId=recordCharge(db,s,event);
    if(orderId&&s.amount_refunded>0)enqueue(byId(orderId),'refund_hold');
   }
   if(['refund.created','refund.updated','refund.failed'].includes(event.type)){
    orderId=recordRefund(db,s,event);
    if(orderId&&refundHold(db,stripeId(s.payment_intent,'pi_')||evidence(orderId)?.intent_id))enqueue(byId(orderId),'refund_hold');
   }
   db.prepare('INSERT INTO events VALUES(?,?)').run(event.id,now());
   db.prepare('INSERT INTO stripe_event_audit VALUES(?,?,?,?,?)').run(event.id,event.type,typeof s.id==='string'?s.id:null,orderId,now());
  });
 }

 const limits=new Map();function throttle(req){const k=req.socket.remoteAddress||'unknown',t=Date.now();let a=limits.get(k);if(!a||t-a.start>60000)a={start:t,n:0};if(++a.n>90)fail('Too many requests',429);limits.set(k,a);if(limits.size>10000)for(const [k,v] of limits)if(t-v.start>60000)limits.delete(k);}
 async function handler(req,res){res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");const u=new URL(req.url,'http://local'),p=u.pathname,m=req.method;
 try{if(p.startsWith('/api/')&&!p.includes('/webhooks/'))throttle(req);
  if(m==='GET'&&p==='/api/menu')return json(res,200,{items:menu,demo:cfg.demo,taxBps:cfg.taxBps,pickup:cfg.pickup});
  if(m==='POST'&&p==='/api/quote'){const input=await body(req);return json(res,200,reviewQuote(input.items,cfg.taxBps));}
  if(m==='POST'&&p==='/api/checkout'){const input=await body(req);const r=await createOrder(input,req.headers['idempotency-key']);const c=r.status==='awaiting_payment'&&!evidence(r.id)?await checkout(r):{url:link(r)};return json(res,200,{...c,token:r.token,order:view(byId(r.id))});}
  if(m==='GET'&&p.startsWith('/api/orders/')){const r=byToken(p.slice(12));if(!r)fail('Order not found',404);return json(res,200,view(r));}
  if(m==='POST'&&p==='/api/invoice'){const b=await body(req),r=byToken(b.token);if(!r||cfg.demo)fail('Invoice not found',404);const e=evidence(r.id);if(!e?.invoice_id)fail('Invoice is not available yet',409);const inv=await getInvoice(cfg,e.invoice_id);const customer=db.prepare('SELECT customer_id FROM stripe_payment_customer WHERE order_id=?').get(r.id)?.customer_id;if(inv.id!==e.invoice_id||inv.metadata?.order_id!==r.id||inv.status!=='paid'||inv.amount_paid!==e.amount||inv.currency!==e.currency||(customer&&stripeId(inv.customer,'cus_')!==customer))fail('Invoice does not match order',409);const url=hostedInvoiceUrl(inv);if(!url)fail('Invoice link is not available yet',409);return json(res,200,{url});}
  if(m==='POST'&&p==='/api/resume'){const b=await body(req),r=byToken(b.token);if(!r)fail('Order not found',404);return json(res,200,await checkout(r));}
  if(m==='POST'&&p==='/api/demo/pay'){if(!cfg.demo)fail('Not found',404);const b=await body(req),r=byToken(b.token);if(!r)fail('Order not found',404);tx(db,()=>markPaid(byId(r.id),'demo_'+r.id));void drain();return json(res,200,view(byId(r.id)));}
  if(m==='POST'&&p==='/api/webhooks/stripe'){if(cfg.demo)fail('Not found',404);const b=await raw(req);if(!stripeVerify(b,req.headers['stripe-signature'],cfg.stripeSecret))fail('Invalid signature',400);await stripeEvent(JSON.parse(b));void drain();return json(res,200,{received:true});}
  if(m==='POST'&&p==='/api/webhooks/sms'){const params=Object.fromEntries(new URLSearchParams((await raw(req)).toString()));if(!twilioVerify(cfg.publicUrl+p,params,req.headers['x-twilio-signature'],cfg.twilioToken))fail('Invalid signature',403);const sender=phoneNumber(params.From),id=params.MessageSid,text=(params.Body||'').trim();if(!sender||!id)fail('Missing sender or message');let reply='';const prior=db.prepare('SELECT * FROM inbound WHERE id=?').get(id);if(prior)reply=prior.reply;else{const keyword=(params.OptOutType||text).toUpperCase();if(['STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT'].includes(keyword)){db.prepare('INSERT OR IGNORE INTO optouts VALUES(?)').run(sender);}else if(['START','UNSTOP','YES'].includes(keyword)){db.prepare('DELETE FROM optouts WHERE phone=?').run(sender);}else if(keyword==='HELP')reply=`Order help: ${cfg.publicUrl}. Reply STOP to stop texts.`;else if(!optout(sender)){try{const items=parseText(text);if(items){const r=await createOrder({items,contact:{phone:sender,smsConsent:true}},'sms:'+id,'sms');reply=`Order ${r.id.slice(0,8)}: ${money(JSON.parse(r.payload).total)}. Review and pay: ${link(r)}. Reply STOP to stop texts.`;}else reply=`Text ORDER 2 classic, 1 pepper (or dozen). Menu: ${cfg.publicUrl}. By sending ORDER you request order-related texts; reply STOP to stop.`;}catch(e){if(!(e instanceof Problem))throw e;reply=e.message;}}db.prepare('INSERT OR IGNORE INTO inbound(id,sender,body,created,reply) VALUES(?,?,?,?,?)').run(id,sender,text.slice(0,1000),now(),reply);}res.writeHead(200,{'Content-Type':'text/xml; charset=utf-8'});return res.end(`<Response>${reply?`<Message>${escapeXml(reply)}</Message>`:''}</Response>`);}
  if(p.startsWith('/api/admin/')){if(!equal(req.headers.authorization||'',`Bearer ${cfg.admin}`))fail('Unauthorized',401);if(m==='GET'&&p==='/api/admin/orders')return json(res,200,{orders:db.prepare('SELECT * FROM orders ORDER BY created DESC LIMIT 200').all().map(r=>({...view(r),source:unpack(r).source,payment:cfg.demo?null:evidence(r.id)||null})),notifications:db.prepare('SELECT state,COUNT(*) count FROM outbox GROUP BY state').all()});if(m==='POST'&&p==='/api/admin/status'){const b=await body(req);const r=tx(db,()=>{const old=byId(b.id);if(!old)fail('Order not found',404);if(!cfg.demo&&!eligible(db,old))fail('Verified payment required for fulfillment.',409);if(b.status==='cancelled'||!nextStatus[old.status]?.includes(b.status))fail('Invalid status transition; refunds/cancellations require separate handling.',409);db.prepare('UPDATE orders SET status=?,updated=? WHERE id=?').run(b.status,now(),old.id);const row=byId(old.id);enqueue(row,b.status);return row;});void drain();return json(res,200,view(r));}}
  if(m==='GET'&&!p.startsWith('/api/')){const file=p==='/'||p==='/admin'?'index.html':p.slice(1);const path=resolve(root,file);if(!path.startsWith(root+'/')||!mime[extname(path)])fail('Not found',404);let content;try{content=await readFile(path);}catch{fail('Not found',404);}res.writeHead(200,{'Content-Type':mime[extname(path)],'Cache-Control':'no-cache'});return res.end(content);}
  fail('Not found',404);
 }catch(e){if(!(e instanceof Problem))console.error('Request failed:',e.name,e.message?.slice(0,100));if(!res.headersSent)json(res,e instanceof Problem?e.status:500,{error:e instanceof Problem?e.message:'Something went wrong. Please try again.'});else res.end();}}
 const server=http.createServer(handler);const timer=setInterval(()=>void drain(),30000);timer.unref();server.on('close',()=>clearInterval(timer));return {server,db,drain,close:async()=>{clearInterval(timer);await new Promise(r=>server.close(r));while(draining)await new Promise(r=>setTimeout(r,10));db.close();}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const cfg=config();const app=createApp(cfg);app.server.listen(cfg.port,cfg.demo?'127.0.0.1':'0.0.0.0',()=>console.log(`Ace Boudin Ball Express ${cfg.demo?'DEMO':'LIVE'}: ${cfg.publicUrl}`));}
