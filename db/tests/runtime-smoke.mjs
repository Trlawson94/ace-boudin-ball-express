// Optional real PostgreSQL adapter smoke, only against a disposable loopback DB.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {databaseSettings} from '../../server/database-config.js';
import {openConfiguredDb,tx} from '../../server/db.js';
if(process.env.ACE_DB_TARGET!=='local'||!/^ace_test_[a-zA-Z0-9_]+$/.test(process.env.PGDATABASE||'')||process.env.DB_ENGINE!=='postgres')
 throw Error('Use a migrated disposable loopback ace_test_* PostgreSQL database');
const db=openConfiguredDb({database:databaseSettings(process.env,true)});
const id=randomUUID(),rollback=Error('rollback fixture');
try{
 try{tx(db,()=>{
  db.prepare('INSERT INTO orders(id,token,request_key,payload,status,created,updated) VALUES(?,?,?,?,?,?,?)').run(id,id,id,JSON.stringify({lines:[],total:500}),'awaiting_payment','2026-01-01','2026-01-01');
  db.prepare('INSERT INTO payment_attempts VALUES(?,?,?,?,?,?)').run(id,1,id,null,'reserved','2026-01-01');
  db.prepare('INSERT INTO pickup_times VALUES(?,?,?)').run(id,'2099-06-02T17:30:00.000Z',1);
  db.prepare('INSERT INTO outbox(order_id,channel,kind,destination,message,updated_at) VALUES(?,?,?,?,?,?)').run(id,'email','order_confirmed','fixture@example.invalid','fixture',Date.now());
  const row=db.prepare('SELECT id,updated_at FROM outbox WHERE order_id=?').get(id);
  assert.ok(Number.isSafeInteger(row.id));assert.ok(Number.isSafeInteger(row.updated_at));
  assert.equal(db.prepare('SELECT count(*) n FROM payment_attempts WHERE order_id=?').get(id).n,1);
  assert.equal(db.prepare('SELECT revision FROM pickup_times WHERE order_id=?').get(id).revision,1);
  throw rollback;
 });}catch(e){if(e!==rollback)throw e;}
 assert.equal(db.prepare('SELECT count(*) n FROM orders WHERE id=?').get(id).n,0);
 assert.equal(db.prepare('SELECT count(*) n FROM pickup_times WHERE order_id=?').get(id).n,0);
 console.log('PostgreSQL runtime smoke passed (fixture rolled back)');
}finally{db.close();}
