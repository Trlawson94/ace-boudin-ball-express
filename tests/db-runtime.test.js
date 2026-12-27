import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {databaseSettings} from '../server/database-config.js';
import {openDb,openConfiguredDb,tx,SCHEMA_VERSION} from '../server/db.js';
import {toPostgresSql,openPostgres} from '../server/postgres.js';

const local={DB_ENGINE:'postgres',ACE_DB_TARGET:'local',PGHOST:'127.0.0.1',PGPORT:'5432',PGDATABASE:'ace_test_fixture',PGUSER:'fixture',PGPASSWORD:'fixture-only'};
test('database selection fails closed; local demo keeps SQLite',()=>{
 assert.deepEqual(databaseSettings({}),{engine:'sqlite'});
 assert.throws(()=>databaseSettings({DEMO_MODE:'false'}),/Live mode requires/);
 assert.throws(()=>databaseSettings({PGHOST:'example.invalid'}),/DB_ENGINE/);
 assert.throws(()=>databaseSettings({DATABASE_URL:'postgres://example.invalid/db'}),/unsupported/);
 assert.throws(()=>databaseSettings({...local,PGHOST:'example.invalid'}),/Local PostgreSQL/);
 assert.throws(()=>databaseSettings({...local,PGDATABASE:'defaultdb'}),/Local PostgreSQL/);
 assert.throws(()=>databaseSettings(local,false),/Local PostgreSQL/);
 assert.throws(()=>databaseSettings({...local,PGPOOL_MAX:'100'}),/PGPOOL_MAX/);
 assert.throws(()=>databaseSettings({...local,ACE_DB_TARGET:'aiven',PGHOST:'example.invalid',PGSSLMODE:'require'}),/verify-full/);
 assert.equal(databaseSettings(local).options.ssl,false);
});
test('placeholder translation preserves SQL string literals and quoted identifiers',()=>{
 assert.equal(toPostgresSql("SELECT '?' AS x, ? AS y, 'it''s?' AS z, \"?\" FROM t WHERE a=?"),"SELECT '?' AS x, $1 AS y, 'it''s?' AS z, \"?\" FROM t WHERE a=$2");
});
test('SQLite adopts old data without dropping orders and records repeatable versions',()=>{
 const dir=mkdtempSync(join(tmpdir(),'ace-db06-')),path=join(dir,'orders.sqlite');
 try{
  let db=new DatabaseSync(path);
  db.exec("CREATE TABLE orders(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, request_key TEXT UNIQUE NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, session TEXT UNIQUE, invoice TEXT, created TEXT NOT NULL, updated TEXT NOT NULL); INSERT INTO orders VALUES('old','private-fixture','old-request','{\"total\":500}','awaiting_payment',NULL,NULL,'2026-01-01','2026-01-01'); CREATE TABLE outbox(id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), channel TEXT NOT NULL, kind TEXT NOT NULL, destination TEXT NOT NULL, message TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, UNIQUE(order_id,channel,kind)); INSERT INTO outbox(order_id,channel,kind,destination,message,attempts) VALUES('old','email','paid','fixture@example.invalid','fixture',1);");
  db.close();
  for(let i=0;i<2;i++){
   db=openDb(path);try{
    assert.equal(db.prepare('SELECT token FROM orders WHERE id=?').get('old').token,'private-fixture');
    assert.equal(db.prepare('SELECT state FROM outbox').get().state,'uncertain');
    assert.equal(db.prepare('SELECT count(*) n FROM schema_migrations').get().n,SCHEMA_VERSION);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
   }finally{db.close();}
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('SQLite transaction rejects async callbacks and rolls back synchronous failure',()=>{
 const db=openDb(':memory:');
 try{
  assert.throws(()=>tx(db,()=>Promise.resolve(1)),/must be synchronous/);
  assert.throws(()=>tx(db,()=>{db.prepare('INSERT INTO optouts VALUES(?)').run('+17135550123');throw Error('fixture');}),/fixture/);
  assert.equal(db.prepare('SELECT count(*) n FROM optouts').get().n,0);
 }finally{db.close();}
});
test('worker protocol preserves transaction ordering, results and errors (mock, not PostgreSQL)',()=>{
 const db=openPostgres({},2,{workerUrl:new URL('../db/tests/mock-worker.mjs',import.meta.url),timeoutMs:5000});
 try{
  assert.equal(db.prepare('SELECT ?').get(7).value,7);
  assert.equal(tx(db,()=>db.prepare('UPDATE fixture SET x=?').run(2)).changes,1);
  assert.throws(()=>tx(db,()=>db.prepare('SELECT failure').get()),/PostgreSQL operation failed/);
  assert.equal(db.prepare('SELECT ?').get(9).value,9);
 }finally{db.close();}
});
test('configured PostgreSQL failure is not silently replaced with SQLite (mock worker startup failure)',()=>{
 assert.throws(()=>openPostgres({fail:true},2,{workerUrl:new URL('../db/tests/mock-worker.mjs',import.meta.url),timeoutMs:5000}),/PostgreSQL operation failed/);
 assert.throws(()=>openConfiguredDb({database:{engine:'invalid'},dbPath:':memory:'}),/Unsupported database engine/);
});
