import {fail} from './domain.js';
import {tx} from './db.js';

export const stripeId=(v,prefix)=>{const id=typeof v==='string'?v:v?.id;return typeof id==='string'&&id.startsWith(prefix)&&id.length>prefix.length?id:null;};
export const paymentEvidence=(db,id)=>db.prepare('SELECT * FROM payment_evidence WHERE order_id=?').get(id);
export const refundHold=(db,intent)=>!!db.prepare(`SELECT 1 FROM stripe_charge_evidence WHERE intent_id=? AND refunded>0
 UNION ALL SELECT 1 FROM stripe_refund_evidence r LEFT JOIN stripe_charge_evidence c ON c.charge_id=r.charge_id WHERE (r.intent_id=? OR c.intent_id=?) AND r.hold=1 LIMIT 1`).get(intent,intent,intent);
export function eligible(db,r){const e=paymentEvidence(db,r.id);return !!e&&e.session_id===r.session&&e.amount===JSON.parse(r.payload).total&&e.currency==='usd'&&!refundHold(db,e.intent_id);}
const currentAttempt=(db,id)=>db.prepare('SELECT * FROM payment_attempts WHERE order_id=? ORDER BY attempt DESC LIMIT 1').get(id);
export function paymentStatus(db,r,demo){
 if(demo)return r.status==='awaiting_payment'?'awaiting_payment':'demo_paid';
 const e=paymentEvidence(db,r.id);
 if(e&&refundHold(db,e.intent_id))return 'refund_hold';
 if(eligible(db,r))return 'paid';
 if(r.status!=='awaiting_payment')return 'unverified';
 const a=currentAttempt(db,r.id);
 return a?.state==='expired'?'expired':a?.state==='failed'?'failed':a?.state==='complete'?'confirming':'awaiting_payment';
}
export function checkoutMatches(r,s){return !!r&&s.id===r.session&&s.metadata?.order_id===r.id&&s.client_reference_id===r.id&&s.mode==='payment'&&s.amount_total===JSON.parse(r.payload).total&&s.currency==='usd';}
export function recordCustomer(db,r,s){
 const customer=stripeId(s.customer,'cus_');if(!customer)return;
 const old=db.prepare('SELECT customer_id FROM stripe_payment_customer WHERE order_id=?').get(r.id);
 if(old&&old.customer_id!==customer)fail('Conflicting Stripe customer',409);
 db.prepare('INSERT INTO stripe_payment_customer VALUES(?,?) ON CONFLICT(order_id) DO NOTHING').run(r.id,customer);
}

// One durable attempt key per order generation. Rotate only after authenticated
// retrieval proves the previous Session expired and was unpaid. A lost create
// response is retried with the same key, never blindly beyond Stripe retention.
export async function openCheckout({db,cfg,r,byId,unpack,stripeCreate,getSession,now,link}){
 const payable=()=>{const x=byId(r.id);if(x.status!=='awaiting_payment'||paymentEvidence(db,x.id))fail('Order cannot be paid again.',409);return x;};
 payable();
 if(cfg.demo)return {url:'/?order='+r.token+'&demoPay=1'};
 let a=tx(db,()=>{const x=payable();let a=currentAttempt(db,x.id);if(!a){const started=x.created;db.prepare('INSERT INTO payment_attempts VALUES(?,?,?,?,?,?)').run(x.id,1,x.id,x.session,x.session?'open':'creating',started);a=currentAttempt(db,x.id);}if(a.state==='reserved'){db.prepare("UPDATE payment_attempts SET state='creating',started=? WHERE order_id=? AND attempt=?").run(now(),x.id,a.attempt);a=currentAttempt(db,x.id);}return a;});
 if(a.session_id){
  const s=await getSession(cfg,a.session_id);
  if(s.id!==a.session_id)fail('Payment session mismatch.',409);
  if(s.status==='complete'||s.payment_status==='paid'){
   tx(db,()=>{if(currentAttempt(db,r.id)?.attempt===a.attempt)db.prepare("UPDATE payment_attempts SET state='complete' WHERE order_id=? AND attempt=? AND state NOT IN ('paid','failed')").run(r.id,a.attempt);});
   return {url:link(r)};
  }
  if(s.status==='expired'&&s.payment_status==='unpaid'){
   if(!checkoutMatches(byId(r.id),s))fail('Payment session mismatch.',409);
   a=tx(db,()=>{const x=payable(),latest=currentAttempt(db,r.id);if(latest.attempt!==a.attempt)return latest;
    if(x.session!==a.session_id)fail('Payment session changed.',409);
    if(cfg.pickup?.acceptingOrders===false)fail('Pickup orders are currently unavailable.',409);
    db.prepare("UPDATE payment_attempts SET state='expired' WHERE order_id=? AND attempt=?").run(r.id,a.attempt);
    const n=a.attempt+1;db.prepare('INSERT INTO payment_attempts VALUES(?,?,?,?,?,?)').run(r.id,n,r.id+':'+n,null,'creating',now());
    db.prepare('UPDATE orders SET session=NULL,updated=? WHERE id=?').run(now(),r.id);return currentAttempt(db,r.id);
   });
  }else{
   if(s.status!=='open'||s.payment_status!=='unpaid'||!checkoutMatches(byId(r.id),s)||!s.url)fail('Payment session unavailable.',409);
   payable();return {url:s.url};
  }
 }
 if(a.session_id)return {url:link(r)}; // concurrent recovery already bound a session
 if(Date.now()-Date.parse(a.started)>=23*3600000)fail('Payment attempt requires reconciliation; contact the kitchen.',409);
 const s=await stripeCreate(cfg,{...unpack(payable()),paymentAttemptKey:a.request_key});
 if(!stripeId(s.id,'cs_')||!s.url||s.metadata?.order_id!==r.id||s.client_reference_id!==r.id||s.mode!=='payment'||s.amount_total!==JSON.parse(r.payload).total||s.currency!=='usd')fail('Invalid Stripe session.',409);
 return tx(db,()=>{const x=payable(),latest=currentAttempt(db,r.id);
  if(latest.attempt!==a.attempt||(latest.session_id&&latest.session_id!==s.id)||(x.session&&x.session!==s.id))fail('Payment attempt changed.',409);
  db.prepare("UPDATE payment_attempts SET session_id=?,state='open' WHERE order_id=? AND attempt=?").run(s.id,r.id,a.attempt);
  db.prepare('UPDATE orders SET session=?,updated=? WHERE id=?').run(s.id,now(),r.id);
  return {url:s.url};
 });
}

// Only settled charge evidence is used for reconciliation. A partial or full
// refund conservatively blocks further kitchen transitions; no refund is issued.
export function recordCharge(db,s,event){
 const charge=stripeId(s.id,'ch_'),intent=stripeId(s.payment_intent,'pi_');
 if(!charge||!intent||s.currency!=='usd'||!Number.isSafeInteger(s.amount)||s.amount<=0||!Number.isSafeInteger(s.amount_refunded)||s.amount_refunded<0||s.amount_refunded>s.amount)return null;
 const previous=db.prepare('SELECT * FROM stripe_charge_evidence WHERE charge_id=?').get(charge);
 if(previous&&(previous.intent_id!==intent||previous.amount!==s.amount||previous.currency!==s.currency))fail('Conflicting charge evidence',409);
 const balance=stripeId(s.balance_transaction,'txn_');
 db.prepare(`INSERT INTO stripe_charge_evidence VALUES(?,?,?,?,?,?,?)
 ON CONFLICT(charge_id) DO UPDATE SET refunded=CASE WHEN stripe_charge_evidence.refunded>=excluded.refunded THEN stripe_charge_evidence.refunded ELSE excluded.refunded END,balance_id=COALESCE(stripe_charge_evidence.balance_id,excluded.balance_id),event_id=excluded.event_id`).run(charge,intent,s.amount,s.currency,balance,s.amount_refunded,event.id);
 return db.prepare('SELECT order_id FROM payment_evidence WHERE intent_id=?').get(intent)?.order_id||null;
}
export function recordRefund(db,s,event){
 const refund=stripeId(s.id,'re_'),charge=stripeId(s.charge,'ch_'),intent=stripeId(s.payment_intent,'pi_');
 if(!refund||!charge||s.currency!=='usd'||!Number.isSafeInteger(s.amount)||s.amount<=0||!['pending','requires_action','succeeded','failed','canceled'].includes(s.status))return null;
 const previous=db.prepare('SELECT * FROM stripe_refund_evidence WHERE refund_id=?').get(refund);
 if(previous&&(previous.charge_id!==charge||previous.amount!==s.amount||previous.intent_id&&intent&&previous.intent_id!==intent))fail('Conflicting refund evidence',409);
 const hold=['pending','requires_action','succeeded'].includes(s.status)?1:0;
 const created=Number.isSafeInteger(event.created)?event.created:0;
 db.prepare(`INSERT INTO stripe_refund_evidence VALUES(?,?,?,?,?,?,?,?,?)
 ON CONFLICT(refund_id) DO UPDATE SET intent_id=COALESCE(stripe_refund_evidence.intent_id,excluded.intent_id),
 hold=CASE WHEN stripe_refund_evidence.hold>=excluded.hold THEN stripe_refund_evidence.hold ELSE excluded.hold END,state=CASE WHEN excluded.event_created>=stripe_refund_evidence.event_created THEN excluded.state ELSE stripe_refund_evidence.state END,
 event_id=CASE WHEN excluded.event_created>=stripe_refund_evidence.event_created THEN excluded.event_id ELSE stripe_refund_evidence.event_id END,event_created=CASE WHEN stripe_refund_evidence.event_created>=excluded.event_created THEN stripe_refund_evidence.event_created ELSE excluded.event_created END`)
 .run(refund,intent,charge,s.amount,s.currency,s.status,hold,event.id,created);
 const pi=intent||db.prepare('SELECT intent_id FROM stripe_charge_evidence WHERE charge_id=?').get(charge)?.intent_id;
 return pi?db.prepare('SELECT order_id FROM payment_evidence WHERE intent_id=?').get(pi)?.order_id||null:null;
}
export function markAttempt(db,r,state){
 const a=currentAttempt(db,r.id);
 if(a&&a.session_id===r.session)db.prepare('UPDATE payment_attempts SET state=? WHERE order_id=? AND attempt=?').run(state,r.id,a.attempt);
}
export function hostedInvoiceUrl(s){
 try{const u=new URL(s.hosted_invoice_url);return u.protocol==='https:'&&u.hostname==='invoice.stripe.com'&&!u.username&&!u.password&&!u.port?u.href:null;}catch{return null;}
}
