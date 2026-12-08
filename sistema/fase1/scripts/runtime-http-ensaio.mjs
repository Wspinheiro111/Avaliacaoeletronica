// Processos locais de teste com ciclo de vida supervisionado pelo ensaio.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as esperar} from 'node:timers/promises';

export async function iniciarServidorPostgres(dsn,secret){
 const env={...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^PG[A-Z_]+$/.test(key)
  &&!['DATABASE_URL','W9_DB','W9_MODO','W9_TLS_CERT','W9_TLS_KEY'].includes(key))),
  W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:dsn,W9_SIGNING_KEY:secret};
 const child=spawn(process.execPath,['scripts/servidor-postgres-ensaio.mjs'],
  {env,stdio:['ignore','pipe','pipe','ipc']});
 let stderr='';
 child.stderr.on('data',data=>{stderr=(stderr+data.toString()).slice(-4000);});
 const lines=createInterface({input:child.stdout});
 async function parar(){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const saida=once(child,'exit');
  child.kill('SIGTERM');
  const force=setTimeout(()=>child.kill('SIGKILL'),2000);
  try{await saida;}finally{clearTimeout(force);}
 }
 try{
  const base=await Promise.race([
   (async()=>{
    for await(const line of lines){
     const match=line.match(/^W9 local: (http:\/\/127\.0\.0\.1:\d+)$/);
     if(match)return match[1]+'/api/';
    }
    throw Error('Servidor PostgreSQL encerrou na inicialização. '+(stderr.match(/W9_[A-Z_]+/g)?.join(',')??''));
   })(),
   esperar(20000,undefined,{ref:false}).then(()=>{throw Error('Servidor PostgreSQL não iniciou');})
  ]);
  async function medir(){
   const resposta=once(child,'message');
   child.send('medir');
   return Promise.race([
    resposta.then(([value])=>value),
    esperar(10000,undefined,{ref:false}).then(()=>{throw Error('Métrica do runtime indisponível');})
   ]);
  }
  return {base,parar,medir};
 }catch(error){
  await parar();
  throw error;
 }finally{lines.close();}
}
