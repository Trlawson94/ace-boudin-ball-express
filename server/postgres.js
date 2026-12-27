import {Worker,MessageChannel,receiveMessageOnPort} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';

// Compatibility bridge for the existing synchronous repository API. No provider
// or HTTP requests run in the worker. All SQL and transaction ownership stay there.
// This deliberately blocks the caller; migrate to native async repositories in Codex.
export function toPostgresSql(sql){
 // The integrated query inventory uses positional '?' outside SQL literals.
 // Preserve single/double-quoted literals (including doubled quote escaping).
 let i=0;
 return sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|\?/g,token=>token==='?'?'$'+(++i):token);
}
export function openPostgres(options,version,{workerUrl=new URL('./postgres-worker.js',import.meta.url),timeoutMs=30000}={}){
 const {port1,port2}=new MessageChannel();
 const worker=new Worker(workerUrl,{workerData:{port:port2,options,version},transferList:[port2],env:{},execArgv:[]});
 worker.unref();port1.unref();
 let dead=false;
 const destroy=()=>{dead=true;port1.close();void worker.terminate().catch(()=>{});};
 worker.on('error',destroy);worker.on('exit',()=>{if(!dead){dead=true;port1.close();}});
 function call(op,sql,params=[]){
  if(dead)throw Error('PostgreSQL connection unavailable');
  const signal=new Int32Array(new SharedArrayBuffer(4));
  try{port1.postMessage({op,sql,params,signal});}catch{destroy();throw Error('PostgreSQL worker unavailable');}
  const end=performance.now()+timeoutMs;
  while(performance.now()<end){
   if(Atomics.load(signal,0)===0){Atomics.wait(signal,0,0,Math.max(1,end-performance.now()));continue;}
   const response=receiveMessageOnPort(port1)?.message;
   if(response){
    if(!response.ok){const error=Error('PostgreSQL operation failed');error.code=response.code;throw error;}
    return response.value;
   }
   // Posting a message and making it visible to receiveMessageOnPort may race.
   Atomics.wait(signal,0,1,1);
  }
  // Outcome may be ambiguous. Never replay automatically or fall back to SQLite.
  destroy();throw Error('PostgreSQL operation timed out; restart and reconcile');
 }
 try{call('ready');}catch(e){destroy();throw e;}
 return {
  engine:'postgres',
  prepare(sql){const statement=toPostgresSql(sql);return {
   get:(...params)=>call('query',statement,params).rows[0],
   all:(...params)=>call('query',statement,params).rows,
   run:(...params)=>{const result=call('query',statement,params);return {changes:result.rowCount};}
  };},
  exec(sql){if(!['BEGIN IMMEDIATE','COMMIT','ROLLBACK'].includes(sql))throw Error('Unsupported PostgreSQL transaction command');call(sql==='BEGIN IMMEDIATE'?'begin':sql.toLowerCase());},
  close(){if(dead)return;try{call('close');}finally{destroy();}}
 };
}
