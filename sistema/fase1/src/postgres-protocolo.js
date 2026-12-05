// One bounded synchronous compatibility call at a time. No SQL or secrets in
// errors returned to clients. The real driver runs on a dedicated worker.
import {Worker} from 'node:worker_threads';
const LIMIT=16*1024*1024;
const indisponivel=msg=>Object.assign(Error(msg),{code:'W9_PG_INDISPONIVEL'});
export function responder(buffer,result){
 const state=new Int32Array(buffer,0,2), bytes=new Uint8Array(buffer,8);
 let encoded=Buffer.from(JSON.stringify(result));
 if(encoded.length>bytes.length)encoded=Buffer.from(JSON.stringify({ok:false,code:'W9_RESPONSE_LIMIT'}));
 bytes.set(encoded);Atomics.store(state,1,encoded.length);Atomics.store(state,0,1);Atomics.notify(state,0);
}
export function canalWorker(url,data,{timeout=6500,initTimeout=timeout}={}){
 const worker=new Worker(url,{workerData:data,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)))});let fechado=false;
 // The synchronous caller cannot receive a worker error until it unblocks.
 // Timeout poisons the channel; never reuse a potentially committed connection.
 worker.on('error',()=>{fechado=true;});worker.on('exit',()=>{fechado=true;});worker.unref();
 const abortar=()=>{fechado=true;void worker.terminate();};
 const buffer=new SharedArrayBuffer(8+LIMIT),state=new Int32Array(buffer,0,2),bytes=new Uint8Array(buffer,8);
 const call=(op,params={})=>{
  if(fechado)throw indisponivel('Conexão PostgreSQL encerrada; reinicie o processo');
  Atomics.store(state,0,0);Atomics.store(state,1,0);
  try{worker.postMessage({op,...params,buffer});}catch{abortar();throw indisponivel('Falha no canal PostgreSQL');}
  if(Atomics.wait(state,0,0,op==='init'?initTimeout:timeout)==='timed-out'){abortar();throw indisponivel('Tempo limite PostgreSQL; conexão encerrada, confirme o estado antes de repetir');}
  let result;try{const n=Atomics.load(state,1);if(n<=0||n>bytes.length)throw Error();result=JSON.parse(Buffer.from(bytes.subarray(0,n)).toString('utf8'));if(typeof result?.ok!=='boolean')throw Error();}catch{abortar();throw Error('Resposta PostgreSQL inválida');}finally{const n=Atomics.load(state,1);if(n>0&&n<=bytes.length)bytes.fill(0,0,n);}
  if(!result.ok){if(result.fatal)abortar();throw Object.assign(Error('Operação PostgreSQL recusada ('+(String(result.code??'ERRO').match(/^[A-Z0-9_]{1,40}$/)?.[0]??'ERRO')+')'),{code:result.code});}
  return result.value;
 };
 return {call,close(){if(!fechado)try{call('close');}finally{abortar();}},abortar};
}
