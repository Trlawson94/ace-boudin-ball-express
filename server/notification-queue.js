import {randomUUID} from 'node:crypto';
import {tx} from './db.js';
import {paymentEvidence,refundHold,eligible} from './payments.js';
import {renderNotification,eligibleChannels,failureDisposition,MAX_ATTEMPTS} from './notifications.js';
import {getPickupTime} from './pickup-time.js';

const typeOf=kind=>kind.split(':')[0];
const terminal=new Set(['delivered','failed']);
export function createNotificationQueue({db,cfg,notify,clock=Date.now}){
 const order=id=>db.prepare('SELECT * FROM orders WHERE id=?').get(id);
 const optedOut=phone=>!!db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(phone);
 function allowed(r){
  const c=JSON.parse(r.payload);
  // SMS-04 confirmation is required for new SMS-origin orders; legacy unproven SMS is suppressed.
  const smsProof=c.source!=='sms'||!!db.prepare("SELECT 1 FROM sms_consent_events WHERE order_id=? AND phone=? AND action='order_confirmed'").get(r.id,c.phone||'');
  return eligibleChannels(c,{}, {sms:!smsProof||optedOut(c.phone||'')});
 }
 function enqueue(r,kind,pickupLabel){
  const c=JSON.parse(r.payload),type=typeOf(kind);
  const m=renderNotification(type,r.id,cfg.publicUrl+'/?order='+r.token,pickupLabel);
  for(const channel of allowed(r)){
   const dest=channel==='sms'?c.phone:c.email;
   if(type==='order_confirmed'&&channel==='sms'&&c.source==='sms')continue;
   db.prepare('INSERT INTO outbox(order_id,channel,kind,destination,message,subject,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(order_id,channel,kind) DO NOTHING').run(r.id,channel,kind,dest,m[channel],m.subject,clock());
  }
 }
 function suppressReason(n,r){
  if(!r||!allowed(r).includes(n.channel))return 'consent_or_contact';
  const c=JSON.parse(r.payload),dest=n.channel==='sms'?c.phone:c.email;
  if(dest!==n.destination)return 'contact_changed';
  const e=paymentEvidence(db,r.id),kind=typeOf(n.kind),hold=e&&refundHold(db,e.intent_id);
  if(kind==='payment_failed'){const a=db.prepare('SELECT attempt,state FROM payment_attempts WHERE order_id=? ORDER BY attempt DESC LIMIT 1').get(r.id);if(e||r.status!=='awaiting_payment'||a&&(a.attempt!==Number(n.kind.split(':')[1]||1)||a.state!=='failed'))return 'superseded';}
  if(kind==='order_confirmed'&&(e||r.status!=='awaiting_payment'))return 'superseded';
  if(['paid','preparing','ready'].includes(kind)&&!cfg.demo&&!eligible(db,r))return 'payment_unverified_or_held';
  if(kind==='pickup_time'){
   if(hold||!cfg.demo&&!eligible(db,r))return 'payment_unverified_or_held';
   if(!['paid','preparing','ready'].includes(r.status)||getPickupTime(db,r.id)?.revision!==Number(n.kind.split(':')[1]))return 'superseded';
  }
  if(kind==='invoice_available'&&!e?.invoice_id)return 'invoice_unverified';
  if(kind==='refund_hold'&&!hold)return 'superseded';
  if(kind==='refunded'&&(!e||!db.prepare("SELECT 1 FROM stripe_refund_evidence r LEFT JOIN stripe_charge_evidence c ON c.charge_id=r.charge_id WHERE r.refund_id=? AND r.state='succeeded' AND (r.intent_id=? OR c.intent_id=?)").get(n.kind.slice('refunded:'.length),e.intent_id,e.intent_id)))return 'refund_unverified';
  if(['preparing','ready'].includes(kind)&&r.status!==kind)return 'superseded';
  if(kind==='cancelled'&&r.status!=='cancelled')return 'superseded';
  return null;
 }
 // In PostgreSQL a different worker may still be sending. Only hold stale
 // claims uncertain after a conservative five-minute lease; never resend them.
 function recoverInterrupted(){
  tx(db,()=>{
   const t=clock();
   if(db.engine==='postgres'){
    const cutoff=t-300000;
    db.prepare("UPDATE notification_attempts SET state='uncertain',reason='interrupted',updated_at=? WHERE state='sending' AND updated_at<=?").run(t,cutoff);
    db.prepare("UPDATE outbox SET state='uncertain',last_error='interrupted',updated_at=? WHERE state='sending' AND updated_at<=?").run(t,cutoff);
   }else{
    db.prepare("UPDATE notification_attempts SET state='uncertain',reason='interrupted',updated_at=? WHERE state='sending'").run(t);
    db.prepare("UPDATE outbox SET state='uncertain',last_error='interrupted',updated_at=? WHERE state='sending'").run(t);
   }
  });
 }
 recoverInterrupted();
 function claim(id){
  return tx(db,()=>{
   const t=clock(),n=db.prepare("SELECT * FROM outbox WHERE id=? AND state='pending' AND attempts<? AND next_attempt_at<=?").get(id,MAX_ATTEMPTS,t);
   if(!n)return null;
   const reason=suppressReason(n,order(n.order_id));
   if(reason){db.prepare("UPDATE outbox SET state='suppressed',last_error=?,updated_at=? WHERE id=?").run(reason,t,id);return null;}
   const key=randomUUID();
   db.prepare("UPDATE outbox SET state='sending',attempts=attempts+1,attempt_key=?,provider_id=NULL,updated_at=? WHERE id=?").run(key,t,id);
   db.prepare("INSERT INTO notification_attempts(attempt_key,outbox_id,number,state,started_at,updated_at) VALUES(?,?,?,'sending',?,?)").run(key,id,n.attempts+1,t,t);
   return {...n,attempt_key:key,attempts:n.attempts+1};
  });
 }
 function finish(n,result,error){
  tx(db,()=>{
   const t=clock(),a=db.prepare('SELECT * FROM notification_attempts WHERE attempt_key=?').get(n.attempt_key);
   // A signed receipt can arrive before the API response. Never regress it.
   if(!a||a.state!=='sending')return;
   const d=error?failureDisposition({status:error.status,definitelyNotAccepted:error.definitelyNotAccepted===true,attempt:n.attempts,now:t}):{state:cfg.demo?'simulated':'accepted'};
   if(d.state==='pending'&&Number.isFinite(error?.retryAfterMs))d.nextAttemptAt=Math.max(d.nextAttemptAt,t+Math.min(3600000,Math.max(0,error.retryAfterMs)));
   const providerId=typeof result?.providerId==='string'?result.providerId.slice(0,256):null;
   db.prepare('UPDATE notification_attempts SET state=?,provider_id=?,reason=?,updated_at=? WHERE attempt_key=?').run(d.state==='pending'?'retry':d.state,providerId,d.reason||null,t,n.attempt_key);
   db.prepare("UPDATE outbox SET state=?,provider_id=?,last_error=?,next_attempt_at=?,updated_at=? WHERE id=? AND attempt_key=? AND state='sending'").run(d.state,providerId,d.reason||null,d.nextAttemptAt||0,t,n.id,n.attempt_key);
  });
 }
 let active;
 async function run(){
  if(db.engine==='postgres')recoverInterrupted();
  const ids=db.prepare("SELECT id FROM outbox WHERE state='pending' AND attempts<? AND next_attempt_at<=? ORDER BY id LIMIT 30").all(MAX_ATTEMPTS,clock());
  for(const {id} of ids){
   const n=claim(id);if(!n)continue;
   let result,error;try{result=await notify(cfg,n);}catch(e){error=e||new Error('Unknown provider response');}
   finish(n,result,error);
  }
 }
 function drain(){
  if(!active)active=run().catch(()=>console.error('Notification worker failed')).finally(()=>{active=null;});
  return active;
 }
 function receipt(channel,key,providerId,state){
  if(!['accepted','delivered','failed'].includes(state)||typeof key!=='string'||!(/^[0-9a-f-]{36}$/i.test(key))||typeof providerId!=='string'||!providerId||providerId.length>256)return false;
  return tx(db,()=>{
   const a=db.prepare('SELECT a.*,o.channel,o.attempt_key current_key FROM notification_attempts a JOIN outbox o ON o.id=a.outbox_id WHERE a.attempt_key=?').get(key);
   if(!a||a.channel!==channel||a.current_key!==key||!['sending','accepted','uncertain','delivered','failed'].includes(a.state))return false;
   if(a.receipt_id&&a.receipt_id!==providerId||channel==='sms'&&a.provider_id&&a.provider_id!==providerId)return false;
   if(terminal.has(a.state))return true;
   const t=clock(),reason=state==='failed'?'delivery_failed':null;
   db.prepare('UPDATE notification_attempts SET state=?,receipt_id=?,provider_id=COALESCE(provider_id,?),reason=?,updated_at=? WHERE attempt_key=?').run(state,providerId,providerId,reason,t,key);
   db.prepare('UPDATE outbox SET state=?,provider_id=COALESCE(provider_id,?),last_error=?,updated_at=? WHERE id=? AND attempt_key=?').run(state,providerId,reason,t,a.outbox_id,key);
   return true;
  });
 }
 return {enqueue,drain,receipt,wait:()=>active};
}
