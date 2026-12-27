import {readFileSync} from 'node:fs';
import {isIP} from 'node:net';

export function databaseSettings(env=process.env,demo=env.DEMO_MODE!=='false'){
 const engine=env.DB_ENGINE||'sqlite';
 if(!['sqlite','postgres'].includes(engine))throw Error('Invalid DB_ENGINE');
 if(env.DATABASE_URL)throw Error('DATABASE_URL unsupported; configure explicit PostgreSQL settings');
 if(engine==='sqlite'){
  if(env.PGHOST||env.PGDATABASE||env.PGUSER||env.PGPASSWORD||env.ACE_DB_TARGET)throw Error('PostgreSQL settings require DB_ENGINE=postgres');
  if(!demo)throw Error('Live mode requires DB_ENGINE=postgres');
  return {engine};
 }
 const {PGHOST:host,PGPORT:port,PGDATABASE:database,PGUSER:user,PGPASSWORD:password,ACE_DB_TARGET:target}=env;
 if(!host||!port||!/^\d+$/.test(port)||Number(port)<1||Number(port)>65535||!database||!user||!password)
  throw Error('Explicit PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD required');
 const max=Number(env.PGPOOL_MAX||4);
 if(!Number.isInteger(max)||max<1||max>10)throw Error('Invalid PGPOOL_MAX (1–10)');
 let ssl;
 if(target==='local'){
  if(!demo||!['127.0.0.1','::1'].includes(host)||!/^ace_(dev|test)_[a-zA-Z0-9_]+$/.test(database))throw Error('Local PostgreSQL requires demo mode, loopback and an isolated ace_dev_* or ace_test_* database');
  ssl=false;
 }else if(target==='aiven'){
  if(isIP(host)||!host.includes('.')||!/^[a-zA-Z0-9.-]+$/.test(host)||env.PGSSLMODE!=='verify-full'||!env.PGSSLROOTCERT)
   throw Error('Aiven requires DNS hostname, PGSSLMODE=verify-full and PGSSLROOTCERT');
  let ca;try{ca=readFileSync(env.PGSSLROOTCERT,'utf8');}catch{throw Error('Unable to read PostgreSQL CA certificate');}
  if(!ca.includes('-----BEGIN CERTIFICATE-----'))throw Error('Invalid PostgreSQL CA certificate');
  ssl={ca,rejectUnauthorized:true,servername:host};
 }else throw Error('ACE_DB_TARGET must be local or aiven');
 return {engine,options:{host,port:Number(port),database,user,password,ssl,max,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,statement_timeout:10000,lock_timeout:5000,idle_in_transaction_session_timeout:30000,options:'-c search_path=ace_runtime,pg_catalog'}};
}
