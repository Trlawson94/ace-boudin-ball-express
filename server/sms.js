import {randomBytes} from 'node:crypto';
import {menu} from './menu.js';
import {quote,parseText,phoneNumber,Problem,fail} from './domain.js';
import {tx} from './db.js';
import {twilioVerify} from './providers.js';

const money=c=>`$${(c/100).toFixed(2)}`;
const stop=new Set(['STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT','REVOKE','OPTOUT']);
const start=new Set(['START','UNSTOP','YES']);
const instructions='Text MENU or ORDER followed by quantities and menu codes, e.g. ORDER 2 classic. CLEAR cancels a draft. Reply STOP to stop texts.';
const xml=s=>s.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));

export function createSmsHandler({db,cfg,createOrder,link,clock=Date.now}){
 db.exec(`CREATE TABLE IF NOT EXISTS sms_drafts(phone TEXT PRIMARY KEY, code TEXT NOT NULL, items TEXT NOT NULL, quote TEXT NOT NULL, expires INTEGER NOT NULL, message_id TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS inbound_sender_created ON inbound(sender,created);`);
 const clear=phone=>db.prepare('DELETE FROM sms_drafts WHERE phone=?').run(phone);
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
   const keyword=params.OptOutType||command;
   if(stop.has(keyword)){db.prepare('INSERT OR IGNORE INTO optouts VALUES(?)').run(sender);clear(sender);return '';}
   if(start.has(keyword)){db.prepare('DELETE FROM optouts WHERE phone=?').run(sender);clear(sender);return '';}
   if(params.OptOutType||db.prepare('SELECT 1 FROM optouts WHERE phone=?').get(sender)||recent>=10)return '';
   if(command==='HELP')return `Ace Boudin Ball Express: ${cfg.publicUrl}. ${instructions}`;
   if(text.length>500||Number(params.NumMedia||0)!==0)return instructions;
   if(command==='MENU')return `Menu${cfg.demo?' (demo)':''}: ${menu.map(m=>`${m.id}: ${m.name}, ${m.unit}, ${money(m.price)}`).join('; ')}. ${instructions}`;
   if(command==='CLEAR'){clear(sender);return 'Draft cleared. No order was placed. '+instructions;}
   if(command.startsWith('ORDER')){
    clear(sender);
    try{
     const items=parseText(text);if(!items)return instructions;
     const q=quote(items,cfg.taxBps),code=randomBytes(4).toString('hex').toUpperCase();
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
    try{if(JSON.stringify(quote(items,cfg.taxBps))!==draft.quote){clear(sender);return 'Menu or price changed. Please resend your order.';}}
    catch(e){if(!(e instanceof Problem))throw e;clear(sender);return 'Menu or price changed. Please resend your order.';}
    const order=createOrder({items,contact:{phone:sender,smsConsent:true}},'sms:'+draft.message_id);
    clear(sender);
    return `Order ${order.id.slice(0,8)}: ${money(JSON.parse(order.payload).total)}. Review and pay: ${link(order)}. Reply STOP to stop texts.`;
   }
   return instructions;
  });
  return `<Response>${reply?`<Message>${xml(reply)}</Message>`:''}</Response>`;
 };
}
