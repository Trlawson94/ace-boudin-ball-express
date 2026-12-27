// Protocol fixture only; it does not execute SQL or open any DB.
import {workerData} from 'node:worker_threads';
const {port,options}=workerData;
let active=false;
port.on('message',({op,sql,params,signal})=>{
 let response={ok:true,value:true};
 if(op==='ready'&&options.fail)response={ok:false};
 if(op==='begin'){if(active)response={ok:false};active=true;}
 if(op==='commit'||op==='rollback'){if(!active)response={ok:false};active=false;}
 if(op==='query'){
  if(sql==='SELECT failure'||sql.startsWith('UPDATE')&&!active)response={ok:false,code:'23505'};
  else if(sql==='SELECT $1'||sql==='UPDATE fixture SET x=$1')response.value={rows:[{value:params[0]}],rowCount:1};
  else response={ok:false};
 }
 port.postMessage(response);
 Atomics.store(signal,0,1);Atomics.notify(signal,0);
});
