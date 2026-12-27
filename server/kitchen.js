import {createHash,randomUUID} from 'node:crypto';
import {fail,nextStatus} from './domain.js';
import {tx} from './db.js';
import {eligible,paymentEvidence,paymentStatus} from './payments.js';
import {equal} from './providers.js';
import {menu} from './menu.js';
import {getPickupTime,parsePickupTime,pickupTimeView,pickupWindows,pickupWindowView} from './pickup-time.js';

const now=()=>new Date().toISOString();
const active=['paid','preparing','ready'];
const states=['awaiting_payment',...active,'completed','cancelled','refunded','exception'];
const hash=token=>createHash('sha256').update(token).digest('hex');

// Environment-managed individual tokens; only hashes are stored in configuration.
export function staffCredentials(raw=''){
 if(!raw)return [];
 let entries;try{entries=JSON.parse(raw);}catch{throw Error('Invalid STAFF_CREDENTIALS');}
 if(!Array.isArray(entries)||entries.length>100)throw Error('Invalid STAFF_CREDENTIALS');
 const ids=new Set(),hashes=new Set();
 for(const e of entries){
  if(!e||typeof e.id!=='string'||!/^[a-zA-Z0-9_.-]{1,64}$/.test(e.id)||['shared-admin','demo-admin'].includes(e.id)||!['kitchen','manager'].includes(e.role)||typeof e.tokenHash!=='string'||!/^[0-9a-f]{64}$/.test(e.tokenHash)||ids.has(e.id)||hashes.has(e.tokenHash))throw Error('Invalid STAFF_CREDENTIALS');
  ids.add(e.id);hashes.add(e.tokenHash);
 }
 return entries;
}
export function staffActor(cfg,authorization){
 if(typeof authorization!=='string'||!authorization.startsWith('Bearer ')||authorization.length>1024)fail('Unauthorized',401);
 const token=authorization.slice(7);
 if(!token)fail('Unauthorized',401);
 const digest=hash(token);
 for(const e of cfg.staff||[])if(equal(digest,e.tokenHash))return {id:e.id,role:e.role};
 if(cfg.admin&&equal(token,cfg.admin))return {id:cfg.demo?'demo-admin':'shared-admin',role:'manager'};
 fail('Unauthorized',401);
}
function manager(actor){if(actor.role!=='manager')fail('Manager permission required',403);}
export function settings(db,defaults){
 const row=db.prepare('SELECT payload FROM kitchen_settings WHERE id=?').get('default');
 return row?JSON.parse(row.payload):{address:defaults?.address||'',hours:defaults?.hours||'',instructions:defaults?.instructions||'',acceptingOrders:defaults?.acceptingOrders!==false,disabledItems:[]};
}
export function pickupSettings(db,cfg,defaults){
 // Preserve the integrated environment-only contract until a manager saves settings.
 if(defaults&&!db.prepare('SELECT payload FROM kitchen_settings WHERE id=?').get('default'))return {...defaults};
 const s=settings(db,defaults);
 return {address:s.address,hours:s.hours,instructions:s.instructions,...(s.mapPin?{mapPin:s.mapPin}:{}),acceptingOrders:s.acceptingOrders&&(cfg.demo||(cfg.pickupEnabled??defaults?.acceptingOrders??false)&&Boolean(s.address&&s.hours))};
}
export function kitchenCatalog(db,defaults){
 const disabled=new Set(settings(db,defaults).disabledItems);
 return menu.map(item=>disabled.has(item.id)?{...item,available:false}:item);
}
function audit(db,actor,action,orderId,before,after){
 db.prepare('INSERT INTO kitchen_audit(id,actor_id,action,order_id,before_value,after_value,created) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),actor.id,action,orderId,JSON.stringify(before),JSON.stringify(after),now());
}
function mapPin(input,address,before){
 if(input.mapPin===undefined)return address===before.address?before.mapPin:null;
 if(input.mapPin===null)return null;
 const {latitude,longitude}=input.mapPin;
 if(!address||!Number.isFinite(latitude)||Math.abs(latitude)>85||!Number.isFinite(longitude)||Math.abs(longitude)>180){
  fail('A map pin needs a pickup address, latitude from -85 to 85 and longitude from -180 to 180.');
 }
 return {latitude,longitude};
}
export function saveSettings(db,actor,input,defaults){
 manager(actor);
 const s={};
 for(const [key,max] of [['address',500],['hours',500],['instructions',1000]]){
  if(typeof input[key]!=='string'||input[key].length>max)fail('Invalid pickup '+key);
  s[key]=input[key].trim();
 }
 if(typeof input.acceptingOrders!=='boolean'||!Array.isArray(input.disabledItems)||input.disabledItems.length>menu.length||input.disabledItems.some(id=>!menu.some(m=>m.id===id)))fail('Invalid operating settings');
 s.acceptingOrders=input.acceptingOrders;s.disabledItems=[...new Set(input.disabledItems)].sort();
 return tx(db,()=>{
  const before=settings(db,defaults);
  const pin=mapPin(input,s.address,before);
  if(pin)s.mapPin=pin;
  db.prepare('INSERT INTO kitchen_settings(id,payload,updated) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated').run('default',JSON.stringify(s),now());
  audit(db,actor,'settings',null,before,s);return s;
 });
}
function canAdvance(db,r,cfg){
 return active.includes(r.status)&&(cfg.demo?(!paymentEvidence(db,r.id)||eligible(db,r)):eligible(db,r));
}
export function orderSummary(db,r,cfg,view){
 const o=JSON.parse(r.payload),e=paymentEvidence(db,r.id);
 const refunds=e?db.prepare("SELECT DISTINCT r.refund_id,r.amount,r.currency,r.state,r.hold FROM stripe_refund_evidence r LEFT JOIN stripe_charge_evidence c ON c.charge_id=r.charge_id WHERE r.intent_id=? OR c.intent_id=? ORDER BY r.refund_id").all(e.intent_id,e.intent_id):[];
 const charges=e?db.prepare('SELECT charge_id,amount,currency,refunded FROM stripe_charge_evidence WHERE intent_id=? ORDER BY charge_id').all(e.intent_id):[];
 return {...view(r),source:o.source||'unknown',pickup:o.pickup||null,payment:cfg.demo?null:e||null,session:r.session,refunds,charges,
  financialHold:!!e&&!eligible(db,r),next:canAdvance(db,r,cfg)?nextStatus[r.status][0]:null,
  deliveries:db.prepare('SELECT channel,kind,state,attempts,last_error,updated_at FROM outbox WHERE order_id=? ORDER BY id').all(r.id)};
}
export function kitchenOrders(db,cfg,view,params){
 const status=params.get('status')||'all',source=params.get('source')||'all',search=(params.get('q')||'').trim().toLowerCase();
 const limit=Number(params.get('limit')||200),offset=Number(params.get('offset')||0);
 if(!['all','active',...states].includes(status)||!['all','web','sms'].includes(source)||search.length>150||!Number.isInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(offset)||offset<0)fail('Invalid order filters');
 const conditions=[],args=[];
 if(status==='active')conditions.push("status IN ('paid','preparing','ready')");
 else if(status!=='all'){conditions.push('status=?');args.push(status);}
 if(source!=='all'){conditions.push((db.engine==='postgres'?"payload::jsonb ->> 'source'":"json_extract(payload,'$.source')")+' = ?');args.push(source);}
 if(search){const pattern='%'+search.replace(/[!%_]/g,c=>'!'+c)+'%';conditions.push("(lower(id) LIKE ? ESCAPE '!' OR lower(coalesce(session,'')) LIKE ? ESCAPE '!' OR lower(coalesce(invoice,'')) LIKE ? ESCAPE '!')");args.push(pattern,pattern,pattern);}
 const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
 const rows=db.prepare('SELECT * FROM orders'+where+' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(...args,limit+1,offset);
 return {orders:rows.slice(0,limit).map(r=>orderSummary(db,r,cfg,view)),hasMore:rows.length>limit,offset,limit,
  notifications:db.prepare('SELECT state,COUNT(*) count FROM outbox GROUP BY state').all()};
}
export function advanceOrder(db,cfg,actor,input,enqueue,view){
 if(typeof input.id!=='string'||typeof input.status!=='string')fail('Invalid status request');
 return tx(db,()=>{
  const old=db.prepare('SELECT * FROM orders WHERE id=?').get(input.id);
  if(!old)fail('Order not found',404);
  if(!canAdvance(db,old,cfg))fail('Verified payment required for fulfillment; order may be on hold.',409);
  if(input.expected!==undefined&&input.expected!==old.status||nextStatus[old.status]?.[0]!==input.status)fail('Invalid or stale status transition.',409);
  db.prepare('UPDATE orders SET status=?,updated=? WHERE id=?').run(input.status,now(),old.id);
  const row=db.prepare('SELECT * FROM orders WHERE id=?').get(old.id);
  audit(db,actor,'fulfillment',old.id,old.status,input.status);
  enqueue(row,input.status);
  return view(row);
 });
}
export function assignPickupTime(db,cfg,actor,input,enqueue,view){
 if(typeof input.id!=='string'||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail('An order and its current pickup revision are required.');
 return tx(db,()=>{
  const order=db.prepare('SELECT * FROM orders WHERE id=?').get(input.id);
  if(!order)fail('Order not found',404);
  if(!canAdvance(db,order,cfg))fail('Pickup time can be assigned only to a paid order the kitchen can fulfill.',409);
  const startsAt=parsePickupTime(input.pickupTime),prior=getPickupTime(db,order.id);
  if(prior?.starts_at===startsAt)return view(order);
  const revision=(prior?.revision??0)+1;
  if(input.expectedRevision!==revision-1)fail('The pickup time changed. Refresh this order before editing.',409);
  db.prepare('INSERT INTO pickup_times(order_id,starts_at,revision) VALUES(?,?,?) ON CONFLICT(order_id) DO UPDATE SET starts_at=excluded.starts_at,revision=excluded.revision')
   .run(order.id,startsAt,revision);
  const assignment=pickupTimeView({starts_at:startsAt,revision});
  audit(db,actor,'pickup_time',order.id,pickupTimeView(prior),assignment);
  enqueue(order,'pickup_time:'+revision,assignment.label);
  return view(order);
 });
}
export function operatingPickupWindows(db,actor){
 manager(actor);
 return pickupWindows(db).map(pickupWindowView);
}
export function updatePickupWindows(db,actor,input){
 manager(actor);
 return tx(db,()=>{
  const before=pickupWindows(db);
  let windows;
  if(input.action==='withdraw'){
   windows=before.filter(window=>window.id!==input.id);
   if(windows.length===before.length)fail('Pickup window not found.',404);
  }else{
   if(input.action!=='publish')fail('Invalid pickup window action.');
   const startsAt=parsePickupTime(input.start),endsAt=parsePickupTime(input.end);
   if(endsAt<=startsAt)fail('The pickup window must end after it starts.');
   if(before.some(window=>window.startsAt===startsAt&&window.endsAt===endsAt))return before.map(pickupWindowView);
   windows=[...before,{id:randomUUID(),startsAt,endsAt}].sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
  }
  db.prepare('INSERT INTO kitchen_settings(id,payload,updated) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated')
   .run('pickup_windows',JSON.stringify(windows),now());
  audit(db,actor,'pickup_windows',null,before,windows);
  return windows.map(pickupWindowView);
 });
}
export function auditHistory(db,actor,orderId){
 manager(actor);
 if(orderId&&orderId.length>150)fail('Invalid order ID');
 return orderId?db.prepare('SELECT * FROM kitchen_audit WHERE order_id=? ORDER BY created DESC,id DESC LIMIT 200').all(orderId):db.prepare('SELECT * FROM kitchen_audit ORDER BY created DESC,id DESC LIMIT 200').all();
}
