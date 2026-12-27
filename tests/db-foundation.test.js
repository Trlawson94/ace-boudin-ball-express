import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectionEnvironment} from '../db/pg-tools.mjs';
import {withTransaction,createOrReplayOrder,PersistenceConflict} from '../db/repository.mjs';
const local={ACE_DB_TARGET:'local',PGHOST:'127.0.0.1',PGPORT:'5432',PGDATABASE:'ace_test_fixture',PGUSER:'fixture'};
test('local DB guard prohibits remote hosts, ordinary DBs and injected libpq options',()=>{
  assert.throws(()=>connectionEnvironment({...local,PGHOST:'remote.example.invalid'},'seed'));
  assert.throws(()=>connectionEnvironment({...local,PGDATABASE:'defaultdb'},'migrate'));
  assert.throws(()=>connectionEnvironment({...local,PGDATABASE:'ace_dev_fixture'},'test'));
  const env=connectionEnvironment({...local,PGOPTIONS:'bad',PGSERVICE:'bad',PGHOSTADDR:'bad'},'test');
  assert.equal(env.PGSSLMODE,'disable');
  assert.equal(env.PGOPTIONS,undefined);
  assert.equal(env.PGSERVICE,undefined);
  assert.equal(env.PGHOSTADDR,undefined);
});
test('remote DB operations fail closed without approval and verified CA',()=>{
  const remote={...local,ACE_DB_TARGET:'aiven',PGHOST:'example.invalid',PGDATABASE:'defaultdb'};
  assert.throws(()=>connectionEnvironment(remote,'migrate'));
  assert.throws(()=>connectionEnvironment({...remote,ACE_DB_ALLOW_REMOTE_MIGRATION:'yes',PGSSLMODE:'require'},'migrate'));
  assert.throws(()=>connectionEnvironment(remote,'seed'));
  assert.throws(()=>connectionEnvironment(remote,'test'));
});
function fake(responses=[]) {
  const calls=[];
  const client={query:async(sql,args)=>{
    calls.push([sql,args]);
    const next=responses.shift();
    if(next instanceof Error) throw next;
    return next||{rows:[],rowCount:0};
  },release:(error)=>calls.push(['release',error])};
  return {pool:{connect:async()=>client},calls};
}
test('transaction commits and releases one client',async()=>{
  const x=fake();
  assert.equal(await withTransaction(x.pool,async()=>42),42);
  assert.deepEqual(x.calls.map(c=>c[0]),['BEGIN','COMMIT','release']);
});
test('transaction rolls back and discards client if rollback fails',async()=>{
  const rollback=new Error('rollback failed');
  const x=fake([undefined,rollback]);
  await assert.rejects(withTransaction(x.pool,async()=>{throw Error('work failed')}),/work failed/);
  assert.deepEqual(x.calls.map(c=>c[0]),['BEGIN','ROLLBACK','release']);
  assert.equal(x.calls[2][1],rollback);
});
test('idempotent replay returns stored order without creating children',async()=>{
  const order={id:'fixture',request_hash:'hash'};
  const x=fake([undefined,{rowCount:0},{rows:[order]}]);
  assert.deepEqual(await createOrReplayOrder(x.pool,{requestHash:'hash'}),{order,replayed:true});
  assert.equal(x.calls.length,5);
  assert.equal(x.calls[3][0],'COMMIT');
});
test('idempotency conflict rolls back rather than replacing order',async()=>{
  const x=fake([undefined,{rowCount:0},{rows:[{request_hash:'other'}]}]);
  await assert.rejects(createOrReplayOrder(x.pool,{requestHash:'hash'}),PersistenceConflict);
  assert.equal(x.calls[3][0],'ROLLBACK');
});
