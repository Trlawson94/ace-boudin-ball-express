import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export function connectionEnvironment(env, command) {
  if (!['migrate','seed','test'].includes(command)) throw Error('Expected migrate, seed or test');
  const {ACE_DB_TARGET:target, PGHOST:host, PGPORT:port, PGDATABASE:database, PGUSER:user}=env;
  if (!host || !/^[a-zA-Z0-9.:-]+$/.test(host) ||
      !port || !/^\d+$/.test(port) || Number(port)<1 || Number(port)>65535 ||
      !database || !/^[a-zA-Z0-9_]+$/.test(database) ||
      !user || !/^[a-zA-Z0-9_.-]+$/.test(user)) throw Error('Explicit valid PGHOST, PGPORT, PGDATABASE and PGUSER required');
  if (target==='local') {
    if (!['127.0.0.1','::1'].includes(host) || !/^ace_(dev|test)_[a-zA-Z0-9_]+$/.test(database))
      throw Error('Local operations require loopback and ace_dev_* or ace_test_* database');
    if (command==='test' && !database.startsWith('ace_test_')) throw Error('Tests require ace_test_* database');
  } else if (target==='aiven') {
    if (command!=='migrate') throw Error('Remote seed and test prohibited');
    if (env.ACE_DB_ALLOW_REMOTE_MIGRATION!=='yes') throw Error('Explicit remote migration approval required');
    if (env.PGSSLMODE!=='verify-full' || !env.PGSSLROOTCERT || !existsSync(env.PGSSLROOTCERT))
      throw Error('Aiven requires verify-full and an existing CA certificate file');
    if (['127.0.0.1','::1','localhost'].includes(host)) throw Error('Aiven requires the actual service hostname');
  } else throw Error('ACE_DB_TARGET must be local or aiven');

  // Do not forward PGOPTIONS, PGSERVICE, PGHOSTADDR or connection URIs.
  const result={PATH:env.PATH, HOME:env.HOME, SYSTEMROOT:env.SYSTEMROOT,
    PGHOST:host, PGPORT:port, PGDATABASE:database, PGUSER:user,
    PGCONNECT_TIMEOUT:'10', PGSSLMODE:target==='aiven'?'verify-full':'disable'};
  for (const key of ['PGPASSWORD','PGPASSFILE']) if(env[key]) result[key]=env[key];
  if(target==='aiven') result.PGSSLROOTCERT=env.PGSSLROOTCERT;
  return Object.fromEntries(Object.entries(result).filter(([,v])=>v!==undefined));
}
export function run(command, env=process.env) {
  const clean=connectionEnvironment(env,command);
  const file=fileURLToPath(new URL({migrate:'./migrate.sql',seed:'./seed.sql',test:'./tests/constraints.sql'}[command],import.meta.url));
  const result=spawnSync('psql',['-X','-w','--set=ON_ERROR_STOP=1','--file',file],{env:clean,stdio:'inherit'});
  if(result.error) throw Error('Unable to start psql; install PostgreSQL client tools');
  if(result.status!==0) throw Error('Database command failed');
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) {
  try {run(process.argv[2]);} catch(e) {console.error(e.message);process.exitCode=1;}
}
