import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../server/db.js';
import {initKitchenAudit,kitchenOrders,advanceKitchenOrder} from '../server/kitchen.js';
const staff={id:'test-staff',role:'kitchen'};
function setup(t) {
  const db=openDb(':memory:'); t.after(()=>db.close()); initKitchenAudit(db);
  const insert=db.prepare('INSERT INTO orders(id,token,request_key,payload,status,session,invoice,created,updated) VALUES(?,?,?,?,?,?,?,?,?)');
  for (const status of ['paid','awaiting_payment','refunded','completed']) insert.run(status,'token-'+status,'key-'+status,JSON.stringify({lines:[{id:'test',name:'Test item',qty:1}],total:100,source:'web',email:'test@example.com'}),status,'session-'+status,'invoice-'+status,'2026-01-01','2026-01-01');
  return db;
}
test('kitchen queue requires staff and hides contact and tracking secrets',t=>{
  const db=setup(t);
  assert.throws(()=>kitchenOrders(db,null),{status:401});
  assert.throws(()=>kitchenOrders(db,{id:'guest',role:'customer'}),{status:403});
  const rows=kitchenOrders(db,staff); assert.deepEqual(rows.map(x=>x.id),['paid']);
  assert.equal(rows[0].token,undefined); assert.equal(rows[0].email,undefined);
  assert.equal(kitchenOrders(db,staff,{mode:'history',search:'INVOICE-REFUNDED'})[0].status,'refunded');
  assert.equal(kitchenOrders(db,staff,{mode:'history',limit:1,offset:1}).length,1);
  assert.throws(()=>kitchenOrders(db,staff,{limit:101}),{status:400});
});
test('transitions reject skips, unpaid, stale and unauthenticated updates',t=>{
  const db=setup(t); const enqueue=()=>{};
  for(const [id,expected,status] of [['paid','paid','ready'],['awaiting_payment','awaiting_payment','paid'],['refunded','refunded','preparing'],['paid','ready','completed'],['paid','paid','cancelled']]) assert.throws(()=>advanceKitchenOrder(db,staff,{id,expected,status},enqueue),{status:409});
  assert.throws(()=>advanceKitchenOrder(db,null,{id:'paid',expected:'paid',status:'preparing'},enqueue),{status:401});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kitchen_audit').get().n,0);
});
test('advancement and audit commit with the outbox or roll back together',t=>{
  const db=setup(t); const cmd={id:'paid',expected:'paid',status:'preparing'};
  assert.throws(()=>advanceKitchenOrder(db,staff,cmd,()=>{throw Error('outbox failure');}),/outbox failure/);
  assert.equal(kitchenOrders(db,staff)[0].status,'paid');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM kitchen_audit').get().n,0);
  function enqueue(row,status){db.prepare('INSERT INTO outbox(order_id,channel,kind,destination,message) VALUES(?,?,?,?,?)').run(row.id,'email',status,'test@example.com','test');}
  for(const [expected,status] of [['paid','preparing'],['preparing','ready'],['ready','completed']]) assert.equal(advanceKitchenOrder(db,staff,{id:'paid',expected,status},enqueue).status,status);
  assert.throws(()=>advanceKitchenOrder(db,staff,cmd,enqueue),{status:409});
  assert.deepEqual(db.prepare('SELECT actor_id,to_status FROM kitchen_audit ORDER BY id').all().map(x=>[x.actor_id,x.to_status]),[['test-staff','preparing'],['test-staff','ready'],['test-staff','completed']]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM outbox').get().n,3);
});
