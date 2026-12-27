import {workerData} from 'node:worker_threads';
const {port,options,version}=workerData;
let pool,client;
async function ready(){
 const {default:pg}=await import('pg');
 pg.types.setTypeParser(20,value=>{
  const n=Number(value);if(!Number.isSafeInteger(n))throw Error('Unsafe PostgreSQL bigint');return n;
 });
 pool=new pg.Pool(options);
 // Avoid leaking connection details or crashing on an idle connection error.
 pool.on('error',()=>{});
 const r=await pool.query('SELECT version FROM schema_migrations ORDER BY version');
 if(r.rows.length!==version||r.rows.some((row,i)=>row.version!==i+1))throw Error('Database migration required');
 return true;
}
async function begin(){
 if(client)throw Error('Nested PostgreSQL transaction');
 client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  // Single application-wide write gate, also used by migration. Prevents races
  // between the integrated check-then-write transactions across app replicas.
  await client.query('SELECT pg_advisory_xact_lock(606,2)');
 }catch(e){try{await client.query('ROLLBACK');}catch{}client.release(true);client=undefined;throw e;}
}
async function end(commit){
 if(!client)throw Error('No active PostgreSQL transaction');
 const c=client;client=undefined;
 try{await c.query(commit?'COMMIT':'ROLLBACK');c.release();}
 catch(e){c.release(true);throw e;}
}
async function execute({op,sql,params}){
 if(op==='ready')return ready();
 if(op==='begin')return begin();
 if(op==='commit'||op==='rollback')return end(op==='commit');
 if(op==='close'){if(client)await end(false);await pool.end();return true;}
 if(op!=='query'||!pool)throw Error('Unsupported database operation');
 // The app has no writes outside its transaction boundary. Enforce this for PG.
 if(!client&&!/^\s*SELECT\b/i.test(sql))throw Error('PostgreSQL writes require transaction');
 const r=await (client||pool).query(sql,params);
 return {rows:r.rows,rowCount:r.rowCount};
}
port.on('message',async request=>{
 let response;
 try{response={ok:true,value:await execute(request)};}
 catch(e){response={ok:false,code:typeof e.code==='string'&&/^[A-Z0-9]{5}$/.test(e.code)?e.code:undefined};}
 try{port.postMessage(response);}finally{Atomics.store(request.signal,0,1);Atomics.notify(request.signal,0);}
});
