// Called ONLY after the synthetic snapshot has been imported to a disposable
// PostgreSQL instance by validar-postgres.mjs. Two separate API processes exercise
// database-level serialization, not just concurrency in the same Node event loop.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {openConfiguredDb} from '../src/fase1-db.js';
import {auditarPostgres} from '../src/auditar-registros.js';
import {reemitirPin} from '../src/reemitir-pin.js';
import {assinarDesafio} from '../public/assinatura-local.js';
import {verificarProvaSnapshot} from '../src/assinatura-individual.js';

export async function validarRuntimePostgres({secret,key,primeira,segunda,tokenAntigo,dados,runtimeUser,runtimePassword}){
 assert.equal(process.env.W9_PG_TEST_DISPOSABLE,'1');assert.equal(process.env.PGHOST,'127.0.0.1');assert.match(process.env.PGDATABASE,/^w9_test_[a-z0-9_]+$/);
 const dsn=new URL('postgresql://127.0.0.1:'+process.env.PGPORT+'/'+process.env.PGDATABASE);dsn.username=runtimeUser;dsn.password=runtimePassword;
 const conf={W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:dsn.href};
 const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)&&!['DATABASE_URL','W9_DB','W9_MODO','W9_TLS_CERT','W9_TLS_KEY'].includes(k))),...conf,W9_SIGNING_KEY:secret,PORT:'0',W9_HOST:'127.0.0.1'};
 const children=[];let db;
 async function start(){
  const p=spawn(process.execPath,['src/server.js'],{env,stdio:['ignore','pipe','pipe']});children.push(p);
  // Never print the DSN or credential material on failure.
  let stderr='';p.stderr.on('data',b=>{stderr+=b.toString().slice(0,4000);});
  const lines=createInterface({input:p.stdout});let timer;
  try{return await Promise.race([new Promise((resolve,reject)=>{p.once('error',reject);p.once('exit',code=>reject(Error('Servidor PostgreSQL encerrou na inicialização: '+code+' '+(stderr.match(/W9_[A-Z_]+/g)?.join(',')??''))));lines.on('line',line=>{const m=line.match(/^W9 local: (http:\/\/127\.0\.0\.1:\d+)$/);if(m)resolve(m[1]+'/api/');});}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Servidor PostgreSQL não iniciou')),20000);})]);}finally{clearTimeout(timer);lines.close();}
 }
 const req=async(base,path,method='GET',body,token)=>{const r=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(30000)});return {status:r.status,data:await r.json()};};
 const ok=async(...args)=>{const r=await req(...args);assert.equal(r.status,200,`Rota ${args[1]} retornou ${r.status}`);return r.data;};
 try{
  db=openConfiguredDb(conf);const before=auditarPostgres(db,secret);assert.equal(before.ok,true);assert.equal(before.contagens.verificadas,1);
  const one=await start(),two=await start();
  assert.equal((await req(one,'planilhas','GET',null,tokenAntigo)).status,401);
  const token=(await ok(one,'login','POST',{evento:'demo',login:'a1',pin:'112233'})).token;
  const peer=(await ok(two,'login','POST',{evento:'demo',login:'a2',pin:'223344'})).token;
  assert.equal((await req(two,'planilhas/'+primeira,'GET',null,peer)).status,404);
  const old=await ok(one,'planilhas/'+primeira+'/comprovante','GET',null,token);assert.equal(verificarProvaSnapshot(old.snapshot),true);
  const draft=await ok(two,'planilhas/'+segunda,'GET',null,token);assert.equal(draft.planilha.versao,1);assert.equal(draft.planilha.status,'rascunho');
  const b={versao:1,dados,requisicao:randomBytes(16).toString('hex')},path='planilhas/'+segunda+'/enviar';
  const challenge=await ok(one,path,'POST',{...b,preparar_assinatura:true},token);
  const signed={...b,prova:await assinarDesafio(key,challenge)};
  const out=await Promise.all([req(one,path,'POST',signed,token),req(two,path,'POST',signed,token)]);
  assert.deepEqual(out.map(r=>r.status),[200,200]);assert.equal(out.filter(r=>r.data.repeticao===true).length,1);assert.equal(out[0].data.assinatura,out[1].data.assinatura);
  assert.equal((await req(two,path,'POST',{...signed,dados:{...dados,parecer:'alterado'}},token)).status,409);
  assert.equal(verificarProvaSnapshot((await ok(two,'planilhas/'+segunda+'/comprovante','GET',null,token)).snapshot),true);
  assert.equal(db.prepare("SELECT count(*) AS n FROM auditoria WHERE acao='enviar' AND alvo=?").get(segunda).n,1);
  const after=auditarPostgres(db,secret);assert.equal(after.ok,true);assert.equal(after.contagens.verificadas,2);
  const pin=reemitirPin(db,'demo','a1');assert.ok(pin.sessoes_revogadas>=1);assert.equal((await req(one,'planilhas','GET',null,token)).status,401);assert.equal((await req(two,'planilhas','GET',null,token)).status,401);
  const renewed=(await ok(two,'login','POST',{evento:'demo',login:'a1',pin:pin.pin})).token;
  assert.equal(verificarProvaSnapshot((await ok(one,'planilhas/'+primeira+'/comprovante','GET',null,renewed)).snapshot),true);
  assert.equal(auditarPostgres(db,secret).ok,true);
  console.log('Runtime PostgreSQL: importação, login, rascunho, assinatura, dois processos concorrentes, idempotência, auditoria e revogação de PIN aprovados');
 }finally{for(const p of children){if(p.exitCode===null&&p.signalCode===null){const done=once(p,'exit');p.kill();await done;}}db?.close();}
}
