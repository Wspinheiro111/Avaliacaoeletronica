// Called ONLY after the synthetic snapshot has been imported to a disposable
// PostgreSQL instance by validar-postgres.mjs. Two separate API processes exercise
// database-level serialization, not just concurrency in the same Node event loop.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {iniciarServidorPostgres} from './runtime-http-ensaio.mjs';
import {randomBytes} from 'node:crypto';
import {createApp} from '../src/server.js';
import {openConfiguredDb} from '../src/fase1-db.js';
import {auditarPostgres} from '../src/auditar-registros.js';
import {reemitirPin} from '../src/reemitir-pin.js';
import {assinarDesafio} from '../public/assinatura-local.js';
import {cargaPostgres} from './carga-postgres.mjs';
import {verificarProvaSnapshot} from '../src/assinatura-individual.js';

export async function validarRuntimePostgres({secret,key,primeira,segunda,tokenAntigo,dados,dsn}){
 assert.equal(process.env.W9_PG_TEST_DISPOSABLE,'1');assert.equal(process.env.PGHOST,'127.0.0.1');assert.match(process.env.PGDATABASE,/^w9_test_[a-z0-9_]+$/);
 const conf={W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:dsn};
 const servidores=new Map();
 let db;
 const medir=(...urls)=>Promise.all(urls.map(url=>servidores.get(url).medir()));
 const parar=url=>servidores.get(url).parar();
 async function start(override=dsn){
  const servidor=await iniciarServidorPostgres(override,secret);
  servidores.set(servidor.base,servidor);
  return servidor.base;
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
  const third=(await ok(one,'planilhas','GET',null,token)).find(row=>![primeira,segunda].includes(row.id));
  const finalPath='planilhas/'+third.id+'/enviar';
  const finalBody={versao:0,dados,requisicao:randomBytes(16).toString('hex')};
  const finalChallenge=await ok(one,finalPath,'POST',{...finalBody,preparar_assinatura:true},token);
  finalBody.prova=await assinarDesafio(key,finalChallenge);
  let intercalou=false;
  const instrumentado={...db,prepare(sql){
   const stmt=db.prepare(sql);
   if(sql!=='SELECT * FROM planilha WHERE escala_id=?')return stmt;
   return {...stmt,get(id){
    const row=stmt.get(id);
    if(id===third.id&&!intercalou){
     intercalou=true;
     const status=execFileSync(process.execPath,['--input-type=module','-e',`
      import {readFileSync} from 'node:fs';
      const {url,token,body}=JSON.parse(readFileSync(0,'utf8'));
      const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',
       Authorization:'Bearer '+token},body:JSON.stringify(body)});
      process.stdout.write(String(r.status));
     `],{input:JSON.stringify({url:one+finalPath,token,body:finalBody}),encoding:'utf8',timeout:15000});
     assert.equal(status,'200');
    }
    return row;
   }};
  }};
  const leitor=createApp({db:instrumentado,secret});
  await new Promise(r=>leitor.listen(0,'127.0.0.1',r));
  try{
   const api='http://127.0.0.1:'+leitor.address().port+'/api/';
   const anterior=await ok(api,'planilhas/'+third.id,'GET',null,token);
   assert.equal(intercalou,true);
   assert.equal(anterior.planilha,null);
   assert.equal(anterior.integridade.estado,'nao_enviada');
   const posterior=await ok(api,'planilhas/'+third.id,'GET',null,token);
   assert.equal(posterior.planilha.status,'enviada');
   assert.equal(posterior.integridade.estado,'verificado');
   console.log('Snapshot PostgreSQL: COMMIT em outro processo entre leitura da ficha e do registro, sem falso erro de integridade');
  }finally{await new Promise(r=>leitor.close(r));}
  const pin=reemitirPin(db,'demo','a1');assert.ok(pin.sessoes_revogadas>=1);assert.equal((await req(one,'planilhas','GET',null,token)).status,401);assert.equal((await req(two,'planilhas','GET',null,token)).status,401);
  const renewed=(await ok(two,'login','POST',{evento:'demo',login:'a1',pin:pin.pin})).token;
  assert.equal(verificarProvaSnapshot((await ok(one,'planilhas/'+primeira+'/comprovante','GET',null,renewed)).snapshot),true);
  assert.equal(auditarPostgres(db,secret).ok,true);
  if(process.env.W9_PG_CARGA==='1'){
   await medir(one,two);
   await cargaPostgres({start,parar,dsn,req,one,two,token:renewed,path,signed,sheet:'planilhas/'+segunda,medir});
   db.close();
   db=openConfiguredDb(conf);
   const recuperado=auditarPostgres(db,secret);
   assert.equal(recuperado.ok,true,JSON.stringify(recuperado));
   assert.equal(recuperado.contagens.verificadas,3);
   assert.equal(db.prepare("SELECT count(*) AS n FROM auditoria WHERE acao='enviar' AND alvo=?").get(segunda).n,1);

  }
  console.log('Runtime PostgreSQL: importação, login, rascunho, assinatura, dois processos concorrentes, idempotência, auditoria e revogação de PIN aprovados');
 }finally{await Promise.all([...servidores.values()].map(item=>item.parar()));db?.close();}
}
