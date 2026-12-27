import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createApp,config} from '../server/index.js';
import {menu} from '../server/menu.js';
import {tx} from '../server/db.js';
test('protected kitchen dashboard, shared intake controls, fulfillment and audit',async()=>{
 const token='fixture-kitchen-token',tokenHash=createHash('sha256').update(token).digest('hex');
 const cfg=config({DEMO_MODE:'true',DB_PATH:':memory:',PORT:'0',STAFF_CREDENTIALS:JSON.stringify([{id:'fixture-staff',role:'kitchen',tokenHash}])});
 const app=createApp(cfg);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+app.server.address().port;
 const req=async(path,body,auth)=>{const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json()};};
 try{
  assert.equal((await req('/api/admin/orders')).status,401);
  const id=menu.find(m=>m.available!==false).id,settings={address:'',hours:'',instructions:'',acceptingOrders:true,disabledItems:[id]};
  assert.equal((await req('/api/admin/settings',settings,token)).status,403);
  assert.equal((await req('/api/admin/settings',settings,cfg.admin)).status,200);
  assert.equal((await req('/api/quote',{items:[{id,qty:1}]})).status,409);
  assert.equal((await req('/api/admin/settings',{...settings,disabledItems:[]},cfg.admin)).status,200);
  const r=await fetch(base+'/api/checkout',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'fixture-request'},body:JSON.stringify({items:[{id,qty:1}],contact:{email:'fixture@example.invalid'}})});
  assert.equal(r.status,200);const order=await r.json();
  const cmd={id:order.order.id,expected:'paid',status:'preparing'};
  assert.equal((await req('/api/admin/status',cmd,token)).status,409);
  assert.equal((await req('/api/demo/pay',{token:order.token})).status,200);
  const list=await req('/api/admin/orders?status=active&source=web&q='+cmd.id,undefined,token);
  assert.equal(list.data.orders.length,1);assert.equal(list.data.orders[0].next,'preparing');assert.equal(list.data.orders[0].token,undefined);assert.equal(list.data.orders[0].email,undefined);
  assert.equal((await req('/api/admin/status',cmd,token)).status,200);
  assert.equal((await req('/api/admin/status',cmd,token)).status,409);
  assert.equal((await req('/api/admin/audit',undefined,token)).status,403);
  const history=await req('/api/admin/audit?orderId='+cmd.id,undefined,cfg.admin);
  assert.equal(history.data.records[0].actor_id,'fixture-staff');
  assert.equal(history.data.records[0].action,'fulfillment');
  tx(app.db,()=>app.db.prepare("UPDATE orders SET status='ready' WHERE id=?").run(cmd.id));
  assert.equal((await req('/api/admin/status',{id:cmd.id,expected:'ready',status:'completed'},token)).status,200);
 }finally{await app.close();}
});
