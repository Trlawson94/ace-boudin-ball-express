import {createHmac,timingSafeEqual,createPublicKey,verify} from 'node:crypto';
export function equal(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&timingSafeEqual(x,y);}
export function stripeVerify(raw,header,secret,now=Date.now()){const parts=String(header||'').split(',').map(s=>s.split('='));const t=parts.find(x=>x[0]==='t')?.[1];if(!secret||!t||!/^\d+$/.test(t)||Math.abs(now/1000-Number(t))>300)return false;const digest=createHmac('sha256',secret).update(t+'.').update(raw).digest('hex');return parts.some(([k,v])=>k==='v1'&&equal(v,digest));}
export function twilioVerify(url,params,sig,secret){let s=url;for(const k of Object.keys(params).sort())s+=k+params[k];return !!secret&&equal(sig||'',createHmac('sha1',secret).update(s).digest('base64'));}
async function request(url,options){const res=await fetch(url,{...options,signal:AbortSignal.timeout(15000)});if(!res.ok)throw new Error(`Provider HTTP ${res.status}`);return res.status===204||res.status===202?{}:res.json();}
export async function stripeCheckout(cfg,o){const p=new URLSearchParams({mode:'payment',success_url:`${cfg.publicUrl}/?order=${o.token}`,cancel_url:`${cfg.publicUrl}/?order=${o.token}`,client_reference_id:o.id,'metadata[order_id]':o.id,'payment_intent_data[metadata][order_id]':o.id,'invoice_creation[enabled]':'true','invoice_creation[invoice_data][metadata][order_id]':o.id,'payment_method_types[0]':'card'});if(o.email)p.set('customer_email',o.email);const lines=[...o.lines];if(o.tax)lines.push({name:'Sales tax',price:o.tax,qty:1});lines.forEach((l,i)=>{p.set(`line_items[${i}][price_data][currency]`,'usd');p.set(`line_items[${i}][price_data][product_data][name]`,l.name);p.set(`line_items[${i}][price_data][unit_amount]`,String(l.price));p.set(`line_items[${i}][quantity]`,String(l.qty));});return request('https://api.stripe.com/v1/checkout/sessions',{method:'POST',headers:{Authorization:`Bearer ${cfg.stripeKey}`,'Idempotency-Key':o.paymentAttemptKey||o.id,'Content-Type':'application/x-www-form-urlencoded'},body:p});}
export async function stripeGet(cfg,id){return request('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(id),{headers:{Authorization:`Bearer ${cfg.stripeKey}`}});}
export async function stripeInvoice(cfg,id){return request('https://api.stripe.com/v1/invoices/'+encodeURIComponent(id),{headers:{Authorization:`Bearer ${cfg.stripeKey}`}});}
// Notification transport is separate from Stripe request semantics.
export function sendGridVerify(raw,timestamp,signature,key,now=Date.now()){
 if(!key||typeof timestamp!=='string'||!/^\d{1,12}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>600||typeof signature!=='string')return false;
 try{const publicKey=createPublicKey(key.includes('BEGIN PUBLIC KEY')?key:{key:Buffer.from(key,'base64'),format:'der',type:'spki'});return verify('sha256',Buffer.concat([Buffer.from(timestamp),raw]),publicKey,Buffer.from(signature,'base64'));}catch{return false;}
}
async function notificationRequest(url,options){
 const res=await fetch(url,{...options,signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!res.ok){
  const error=new Error('Notification provider rejected request');error.status=res.status;
  const retry=res.headers.get('retry-after');if(retry){const ms=/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now();if(Number.isFinite(ms))error.retryAfterMs=ms;}
  throw error;
 }
 return res;
}
export async function sendNotification(cfg,n){
 if(cfg.demo)return {simulated:true};
 if(n.channel==='sms'){
  const res=await notificationRequest(`https://api.twilio.com/2010-04-01/Accounts/${cfg.twilioSid}/Messages.json`,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(`${cfg.twilioSid}:${cfg.twilioToken}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({To:n.destination,From:cfg.twilioFrom,Body:n.message,StatusCallback:cfg.publicUrl+'/api/webhooks/sms-status?attempt='+n.attempt_key})});
  const data=await res.json();if(!/^SM[0-9a-f]{32}$/i.test(data.sid||''))throw Error('Unrecognized provider acceptance');
  return {providerId:data.sid};
 }
 if(n.channel!=='email')throw Error('Unknown notification channel');
 const res=await notificationRequest('https://api.sendgrid.com/v3/mail/send',{method:'POST',headers:{Authorization:`Bearer ${cfg.emailKey}`,'Content-Type':'application/json'},body:JSON.stringify({personalizations:[{to:[{email:n.destination}],custom_args:{notification_attempt:n.attempt_key}}],from:{email:cfg.emailFrom},subject:n.subject||'Ace Boudin Ball Express — order update',content:[{type:'text/plain',value:n.message}],tracking_settings:{click_tracking:{enable:false,enable_text:false},open_tracking:{enable:false}}})});
 return {providerId:res.headers.get('x-message-id')};
}
