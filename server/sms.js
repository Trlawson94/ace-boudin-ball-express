import {randomBytes} from 'node:crypto';
import {menu} from './menu.js';
import {parseText,phoneNumber,Problem,fail} from './domain.js';
import {reviewQuote} from './guest-checkout.js';
import {tx} from './db.js';
import {twilioVerify} from './providers.js';

const money=c=>`$${(c/100).toFixed(2)}`;
const stop=new Set(['STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT']);
const start=new Set(['START','UNSTOP','YES']);
const instructions='Text MENU or ORDER followed by quantities and menu codes. CLEAR cancels a draft. Reply STOP to stop texts.';
const policyVersion='sms-transactional-v1';
const xml=s=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));

export function createSmsHandler({db,cfg,createOrder,link,clock=Date.now,catalog=()=>menu}){
 const clear=phone=>db.prepare('DELETE FROM sms_drafts WHERE phone=?').run(phone);
 const consent=(id,phone,action,orderId,created)=>db.prepare('INSERT INTO sms_consent_events VALUES(?,?,?,?,?,?)').run(id,phone,action,orderId,created,policyVersion);
 const closed=()=>cfg.pickup?.acceptingOrders===false;
 return function handle(raw,headers,requestUrl){
  if(requestUrl!=='/api/webhooks/sms'||!/^application\/x-www-form-urlencoded(?:;|$)/i.test(headers['content-type']||''))fail('Invalid SMS webhook request',415);
  const pairs=[...new URLSearchParams(raw.toString())];
  const params=Object.fromEntries(pairs);
  if(pairs.length!==Object.keys(params).length||!twilioVerify(cfg.publicUrl+requestUrl,params,headers['x-twilio-signature'],cfg.twilioToken))fail('Invalid signature',403);
  if((cfg.twilioSid&&params.AccountSid!==cfg.twilioSid)||(cfg.twilioFrom&&params.To!==cfg.twilioFrom))fail('Unexpected SMS destination',403);
  const sender=phoneNumber(params.From),id=params.MessageSid,text=(params.Body||'').trim(),command=text.toUpperCase();
  if(!sender||!/^SM[0-9a-f]{32}$/i.test(id||''))fail('Invalid sender or message');
  const t=clock(),created=new Date(t).toISOString();
  const reply=tx(db,()=>{
   if(db.prepare('SELECT 1 FROM inbound WHERE id=?').get(id))return '';
   const recent=db.prepare('SELECT COUNT(*) n FROM inbound WHERE sender=? AND created>=?').get(sender,new Date(t-60000).toISOString()).n;
   db.prepare('INSERT INTO inbound(id,sender,body,created,reply) VALUES(?,?,?,?,?)').run(id,sender,'',created,'');
   const keyword=(params.OptOutType||command).toUpperCase();
   if(stop.has(keyword)){db.prepare('INSERT INTO optouts VALUES(?) ON CONFLICT(phone) DO NOTHING').run(sender);clear(sender);consent(id,sender,'stop',null,created);db.prepare("UPDATE outbox SET state='suppressed' WHERE channel='sms' AND destination=? AND state='pending'").run(sender);return '';}
   if(start.has(keyword)){db.prepare('DELETE FROM optouts WHERE phone=?').run(sender);clear(sender);consent(id,sender,'start',null,created);return '';}
   if(params.OptOutType||db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(sender)||recent>=10)return '';
   if(command==='HELP')return `Ace Boudin Ball Express: ${cfg.publicUrl}. ${instructions}`;
   if(text.length>500||Number(params.NumMedia||0)!==0)return instructions;
   if(command==='MENU')return `Menu${cfg.demo?' (demo)':''}: ${catalog().filter(m=>m.available!==false).map(m=>`${m.id}: ${m.name}, ${m.unit}, ${money(m.price)}`).join('; ')||'No items available'}. ${closed()?'Pickup ordering is currently unavailable. ':''}${instructions}`;
   if(command==='CLEAR'){clear(sender);return 'Draft cleared. No order was placed. '+instructions;}
   if(/^ORDER(?:\s|$)/i.test(text)){
    clear(sender);
    try{
     if(closed())return 'New pickup orders are currently unavailable.';
     const items=parseText(text);if(!items)return instructions;
     const q=reviewQuote(items,cfg.taxBps,catalog()),code=randomBytes(4).toString('hex').toUpperCase();
     db.prepare('INSERT INTO sms_drafts VALUES(?,?,?,?,?,?)').run(sender,code,JSON.stringify(items),JSON.stringify(q),t+15*60000,id);
     return `Review${cfg.demo?' (demo)':''}: ${q.lines.map(l=>`${l.qty} x ${l.name}: ${money(l.qty*l.price)}`).join('; ')}. Tax ${money(q.tax)}. Total ${money(q.total)}. Reply CONFIRM ${code} within 15 min to accept and request order-related texts. STOP to stop.`;
    }catch(e){if(!(e instanceof Problem))throw e;return `${e.message} Text MENU and resend your complete order.`;}
   }
   const confirm=/^CONFIRM ([0-9A-F]{8})$/.exec(command);
   if(confirm){
    const draft=db.prepare('SELECT * FROM sms_drafts WHERE phone=?').get(sender);
    if(!draft||draft.expires<=t){clear(sender);return 'No active quote. '+instructions;}
    if(draft.code!==confirm[1])return 'Confirmation code does not match your latest quote.';
    const items=JSON.parse(draft.items);
    try{if(closed()){clear(sender);return 'New pickup orders are currently unavailable.';}if(reviewQuote(items,cfg.taxBps,catalog()).reviewId!==JSON.parse(draft.quote).reviewId||!JSON.parse(draft.quote).reviewId){clear(sender);return 'Menu or price changed. Please resend your order.';}}
    catch(e){if(!(e instanceof Problem))throw e;clear(sender);return 'Menu or price changed. Please resend your order.';}
    const order=createOrder({items,expectedReview:JSON.parse(draft.quote).reviewId,contact:{phone:sender,smsConsent:true}},'sms:'+draft.message_id);
    consent(id,sender,'order_confirmed',order.id,created);
    clear(sender);
    return `Order ${order.id.slice(0,8)}: ${money(JSON.parse(order.payload).total)}. Review and pay: ${link(order)}. Reply STOP to stop texts.`;
   }
   return instructions;
  });
  return `<Response>${reply?`<Message>${xml(reply)}</Message>`:''}</Response>`;
 };
}
