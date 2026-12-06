import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as esperar } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, openConfiguredDb, digest, transaction, seedDemo } from '../src/fase1-db.js';
import { createApp } from '../src/server.js';
import { provisionarEvento } from '../src/provisionar.js';
import { regrasDemo } from '../src/avaliacao.js';
import { exigirAssinatura } from '../src/exigir-assinatura.js';
import { vincularChave } from '../src/vincular-chave.js';
import { gerarPar, assinarDesafio } from '../public/assinatura-local.js';
import { verificarProvaSnapshot } from '../src/assinatura-individual.js';
import { auditarRegistros, auditarPostgres } from '../src/auditar-registros.js';
import { backupLocal } from '../src/backup-local.js';
import { chaveRegistro } from '../src/seguranca-registros.js';
import { fecharManifesto } from '../src/apuracao.js';
import { exportarPostgres } from '../src/exportar-postgres.js';
import { execFileSync, spawn } from 'node:child_process';
import { iniciarServidorPostgres } from '../scripts/runtime-http-ensaio.mjs';
import { resumo } from '../scripts/carga-postgres.mjs';
import {prepararReplicaCompeticao} from '../scripts/replica-competicao.mjs';
import { bancoDescartavel, papelRuntime, pg as psql } from '../scripts/postgres-fixture.mjs';
const cat=Object.fromEntries(Array.from({length:28},(_,n)=>['D'+n,{correcao:[{item:'Figura',pesos:[.1]}],harmonia:[{item:'Outros',pesos:[.02]}],interpretacao:Array.from({length:9},(_,i)=>'Item '+(i+1))}]));
const users=[{login:'coord',nome:'Coordenação',perfil:'coordenador'},...Object.entries({correcao:2,interpretacao:5,harmonia:1,musica:1,indumentaria:1,entrada:1,saida:1}).flatMap(([q,n])=>Array.from({length:n},(_,i)=>({login:q+(i+1),nome:q+' '+(i+1),perfil:'avaliador',quesito:q})))];
const config=(id,uf)=>({organizacao:{id:'org-'+id,nome:'Organização '+id,estado:uf},regulamento:{versao:'demo-v1',config:structuredClone(regrasDemo)},evento:{id,nome:'Evento '+id,promotora:'Entidade fictícia',cidade:'Cidade',regiao:'Região',estado:uf},usuarios:users});
const zero={estado:'zero',ocorrencias:[],descritivo:''};
function input(q,i){
 const parecer='Simulação sintética';
 if(q==='correcao')return {itens:[zero],parecer};
 if(q==='harmonia')return {itens:[zero],parecer,valorizacao:0,justificativaValorizacao:''};
 if(q==='interpretacao')return {itens:Array.from({length:9},()=>({valor:[3.5,3.6,3.7,3.8,3.9][i],descritivo:''})),parecer,tradicionalidade:0,descritivoTradicionalidade:''};
 if(q==='musica')return {itens:regrasDemo.musica.itens.map(()=>zero),parecer};
 if(q==='indumentaria')return {itens:[3,2,3,2].map(valor=>({valor,descritivo:''})),parecer,estadoFiscalizacao:'desconto',fiscalizacao:[{valor:.1,participante:'14',descritivo:'Simulação'}]};
 return {itens:Array.from({length:4},()=>({valor:9,descritivo:''})),parecer};
}

const postgres = process.env.W9_PG_COMPETICAO === '1';
const conectar=url=>openConfiguredDb({
 W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:url.href
});
test('Competição sintética HTTP: 3 grupos, 90 assinaturas individuais, descartes, empate, isolamento, backup e reconstrução histórica',async ()=>{
 const dir=mkdtempSync(join(tmpdir(),'w9-competition-')),file=join(dir,'main.sqlite'),backup=join(dir,'restore.sqlite'),secret=randomBytes(32).toString('hex');
 let db=openDb(file),app,runtime,replica;
 const servidores=[];
 const close=async()=>{if(app?.listening)await new Promise(r=>app.close(r));};
 try{
  const a=provisionarEvento(db,config('evento-a','RS'),cat),b=provisionarEvento(db,config('evento-b','SC'),cat);
  exigirAssinatura(db,'evento-a','coord','Política de teste');
  const keys=new Map();
  for(const u of a.credenciais.filter(x=>x.perfil==='avaliador')){const k=await gerarPar();vincularChave(db,'evento-a',u.login,k.spki,k.fingerprint);keys.set(u.login,k);}
  if(postgres){
   bancoDescartavel();
   const exists=psql('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_avaliacao'");
   assert.equal(exists,'0','Exige banco descartável sem schema W9');
   const snapshot=join(dir,'competition.w9-export.sql');
   exportarPostgres(file,snapshot,secret);
   psql('-f',snapshot);
   runtime=papelRuntime();
   runtime.grants();
   db.close();
   db=conectar(runtime.dsn());
   assert.equal(db.prepare('SELECT current_user AS nome').get().nome,runtime.user);
   assert.notEqual(runtime.user,process.env.PGUSER);
   psql('-c',`CREATE TABLE public.w9_pai(id int PRIMARY KEY);
             CREATE TABLE public.w9_filho(id int REFERENCES public.w9_pai
              DEFERRABLE INITIALLY DEFERRED);
             GRANT SELECT, INSERT ON public.w9_filho TO "${runtime.user}"`);
   assert.throws(()=>transaction(db,()=>{
    db.prepare('INSERT INTO public.w9_filho VALUES (?)').run(1);
   }),error=>error instanceof AggregateError && error.errors[0].code==='23503');
   db.close();
   db=conectar(runtime.dsn());
   assert.equal(db.prepare('SELECT count(*) AS n FROM public.w9_filho').get().n,0);
   psql('-c','DROP TABLE public.w9_filho, public.w9_pai');
  }
  app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const apiLocal=()=> 'http://127.0.0.1:'+app.address().port+'/api/';
  const req=async(path,method='GET',body,token,base=apiLocal())=>{
   const r=await fetch(base+path,{
    method,signal:AbortSignal.timeout(30000),
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
   });
   return {status:r.status,data:await r.json()};
  };
  const ok=async(path,method,body,token,status=200,base)=>{
   const r=await req(path,method,body,token,base);
   assert.equal(r.status,status,JSON.stringify(r.data));
   return r.data;
  };
  const login=async(ev,c)=>ok('login','POST',{evento:ev,login:c.login,pin:c.pin});
  const tokens=new Map();for(const c of a.credenciais)tokens.set(c.login,(await login('evento-a',c)).token);
  const coord=tokens.get('coord'),other=(await login('evento-b',b.credenciais[0])).token;
  const prep=await ok('preparacao','GET',null,coord);
  const byId=new Map(db.prepare("SELECT id,login FROM usuario WHERE evento_id='evento-a'").all().map(x=>[x.id,x.login]));
  const roster=Object.fromEntries(Object.keys(regrasDemo).filter(q=>prep.avaliadores.some(x=>x.quesito===q)).map(q=>[q,prep.avaliadores.filter(x=>x.quesito===q).sort((x,y)=>byId.get(x.id).localeCompare(byId.get(y.id))).map(x=>x.id)]));
  const ms=[];
  for(let i=0;i<3;i++){
   const g=await ok('preparacao/grupos','POST',{nome:'Grupo fictício '+i,cidade:'Cidade '+i,regiao:'Região',estado:'RS',categoria:'adulta',requisicao:randomBytes(16).toString('hex')},coord,201);
   const m=await ok('preparacao/apresentacoes','POST',{grupo_origem_id:g.id,etapa:'Final',dancas:prep.dancas.slice(0,3).map(x=>x.id),avaliadores:roster},coord,201);assert.equal(m.esperado.length,30);ms.push(m);
  }
  const rankingBody={etapa:'Final',categoria:'adulta',apresentacoes:ms.map((m,i)=>({id:m.id,manifesto_hash:m.hash,tpo:i===2?1:0,reg:0,justificativa:'Simulação'}))};
  assert.equal((await ok('classificacoes-demo','POST',rankingBody,coord)).ranking,null);
  assert.equal((await req('classificacoes-demo','POST',rankingBody,other)).status,409);
  const fichas=ms.flatMap(m=>m.esperado.map(s=>{
   const name=byId.get(s.usuario_id),token=tokens.get(name),q=s.quesito;
   return {name,token,id:s.id,body:{versao:0,dados:input(q,roster[q].indexOf(s.usuario_id)),
    manifesto_hash:m.hash,requisicao:randomBytes(16).toString('hex')}};
  }));
  const primeira=fichas[0];
  assert.equal((await req('planilhas/'+primeira.id+'/enviar','POST',primeira.body,primeira.token)).status,409);
  assert.equal((await req('planilhas/'+primeira.id,'GET',null,tokens.get('correcao2'))).status,404);
  assert.equal((await req('planilhas/'+primeira.id,'GET',null,other)).status,404);

  const http=[],definitivos=[];
  async function assinar(ficha,base){
   const {id,name,body,token}=ficha;
   const path='planilhas/'+id+'/enviar';
   async function medido(path,method,dados,latencias){
    const t=performance.now();
    const result=await ok(path,method,dados,token,200,base);
    latencias.push(performance.now()-t);
    return result;
   }
   const p=await medido(path,'POST',{...body,preparar_assinatura:true},http);
   assert.equal(p.modo,'individual');
   const prova=await assinarDesafio(keys.get(name),p);
   const out=await medido(path,'POST',{...body,prova,nota:999},definitivos);
   assert.equal(out.status,'enviada');
   const c=await medido('planilhas/'+id+'/comprovante','GET',undefined,http);
   assert.equal(verificarProvaSnapshot(c.snapshot),true);
   assert.equal(c.snapshot.assinatura_individual.fingerprint,keys.get(name).fingerprint);
   assert.equal(c.snapshot.nota,out.nota);
   if(id===primeira.id){
    const r=await ok(path,'POST',{...body,preparar_assinatura:true},token,200,base);
    assert.equal(r.repeticao,true);
    assert.equal(r.assinatura,out.assinatura);
   }
  }
  if(postgres){
   for(let i=0;i<2;i++)servidores.push(await iniciarServidorPostgres(runtime.dsn().href,secret));
   await Promise.all(servidores.map(server=>server.medir()));
   const lanes=Object.values(Object.groupBy(fichas,f=>f.name));
   const iniciou=performance.now(),janela=60000;
   const leituras=[];
   let terminou=false;
   const leitores=servidores.map(server=>(async()=>{
    while(!terminou){
     const t=performance.now();
     const r=await ok('planilhas','GET',undefined,primeira.token,200,server.base);
     assert.ok(r.length>0);
     leituras.push(performance.now()-t);
     await esperar(150);
    }
   })());
   const pararCarga=new AbortController();
   const envios=lanes.map(async(fila,n)=>{
    for(const [i,ficha] of fila.entries()){
     const instante=iniciou+i*janela/(fila.length-1);
     await esperar(Math.max(0,instante-performance.now()),undefined,{signal:pararCarga.signal});
     await assinar(ficha,servidores[n%servidores.length].base);
    }
   });
   const supervisao=Promise.all(leitores);
   try{await Promise.race([supervisao,Promise.all(envios)]);}
   finally{
    terminou=true;
    pararCarga.abort();
    await Promise.allSettled([...leitores,...envios]);
   }
   const duracao=performance.now()-iniciou;
   assert.ok(duracao>=janela-50&&leituras.length>=150);
   assert.equal(http.length,180);
   assert.equal(definitivos.length,90);
   console.log('Carga sustentada com novos envios PostgreSQL '+JSON.stringify({
    duracao_ms:Math.round(duracao),avaliadores:lanes.length,processos:servidores.length,
    envios_novos:definitivos.length,leituras_periodicas:leituras.length,
    disponibilidade:1,http_ms:resumo([...http,...definitivos,...leituras]),
    envios_http_ms:resumo(definitivos),event_loop_ms:await Promise.all(servidores.map(server=>server.medir()))
   }));
   await Promise.all(servidores.map(server=>server.parar()));
  }else{
   for(const ficha of fichas)await assinar(ficha);
  }
  assert.equal(definitivos.length,90);
  const ranking=await ok('classificacoes-demo','POST',rankingBody,coord,201);assert.equal(ranking.homologavel,false);
  assert.deepEqual(ranking.ranking.map(x=>x.posicao),[1,1,3]);
  // Valores calculados independentemente: 18 + 3*(3.6+3.7+3.8) + 6 + 3 - 0.1 = 60.2.
  assert.deepEqual(ranking.ranking.map(x=>x.resultado.total),[60.2,60.2,59.2]);
  for(const row of ranking.ranking)for(const d of row.detalhes)assert.deepEqual(d.quesitos.interpretacao.filter(x=>x.descartada).map(x=>x.nota),[3.5,3.9]);
  assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,other)).status,404);
  const check=postgres?auditarPostgres(db,secret):auditarRegistros(file,secret);assert.equal(check.ok,true,JSON.stringify(check));assert.deepEqual(check.contagens,{enviadas:90,verificadas:90,rascunhos:0,manifestos:3,classificacoes:1});
  if(postgres){
   if(process.env.W9_PG_BROWSER==='1'){
    const cred=a.credenciais.find(c=>c.login==='coord');
    const proof=await ok('planilhas/'+fichas[0].id+'/comprovante','GET',null,coord);
    await new Promise((resolve,reject)=>{
     const child=spawn('python',['scripts/e2e-impressao.py'],{stdio:['pipe','inherit','inherit'],env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)&&!['W9_SIGNING_KEY','W9_DATABASE_URL','DATABASE_URL'].includes(k)))});
     const timeout=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Timeout de impressão'));},90000);
     child.once('error',e=>{clearTimeout(timeout);reject(e);});
     child.once('close',code=>{clearTimeout(timeout);code===0?resolve():reject(Error('Impressão Chromium reprovada: '+code));});
     child.stdin.on('error',e=>{clearTimeout(timeout);child.kill();reject(e);});
     child.stdin.end(JSON.stringify({url:apiLocal().replace(/api\/$/,''),evento:'evento-a',login:cred.login,pin:cred.pin,ranking:ranking.id,hash:ranking.hash,codigo:proof.codigo}));
    });
   }
   replica=await prepararReplicaCompeticao(db,secret,dir,ranking);
   const dump=join(dir,'competition-dump.sql');
   execFileSync('pg_dump',['--no-owner','--no-acl','--exclude-table-data=w9_avaliacao.sessao',
    '--schema=w9_avaliacao','--file='+dump],{timeout:30000});
   const restoreDb=process.env.PGDATABASE+'_restore';
   psql('-c','CREATE DATABASE "'+restoreDb+'"');
   try{
    execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-q','-d',restoreDb,'-f',dump],{timeout:30000});
    runtime.grants(restoreDb);
    await close();
    db.close();
    db=conectar(runtime.dsn(restoreDb));
    assert.equal(db.prepare('SELECT current_user AS nome').get().nome,runtime.user);
    const rebuilt=auditarPostgres(db,secret);
    assert.equal(rebuilt.ok,true,JSON.stringify(rebuilt));
    assert.deepEqual(rebuilt.contagens,check.contagens);
    assert.equal(db.prepare('SELECT count(*) AS n FROM sessao').get().n,0);
    assert.equal(db.prepare('SELECT hash FROM classificacao_demo WHERE id=?').get(ranking.id).hash,ranking.hash);
    app=createApp({db,secret});
    await new Promise(r=>app.listen(0,'127.0.0.1',r));
    assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,coord)).status,401);
    const renewed=(await login('evento-a',a.credenciais[0])).token;
    const result=await ok('classificacoes-demo/'+ranking.id,'GET',null,renewed);
    assert.equal(result.hash,ranking.hash);
    assert.deepEqual(result.ranking,ranking.ranking);
    assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,other)).status,401);
    const isolated=(await login('evento-b',b.credenciais[0])).token;
    assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,isolated)).status,404);
    await replica.conferirRestaurado(db);
    console.log('Runtime restrito confirmou 90 assinaturas antes e depois do restore e preservou isolamento por evento');
   }finally{
    await close();
    db.close();
    psql('-c','DROP DATABASE "'+restoreDb+'"');
   }
   return;
  }
  backupLocal(file,backup);await close();db.close();db=openDb(backup);db.exec('DELETE FROM sessao');app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
  assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,coord)).status,401);const renewed=(await login('evento-a',a.credenciais[0])).token;const recovered=await ok('classificacoes-demo/'+ranking.id,'GET',null,renewed);assert.equal(recovered.hash,ranking.hash);assert.deepEqual(recovered.ranking,ranking.ranking);assert.equal(auditarRegistros(backup,secret).ok,true);
  // Simula adulteração privilegiada com HMAC válido: a auditoria deve recomputar a classificação.
  const row=db.prepare('SELECT * FROM classificacao_demo WHERE id=?').get(ranking.id),fake=JSON.parse(row.payload);fake.ranking[0].resultado.total+=1;const payload=JSON.stringify(fake);db.exec('DROP TRIGGER classificacao_demo_update');db.prepare('UPDATE classificacao_demo SET payload=?,hash=?,assinatura=? WHERE id=?').run(payload,digest(payload),chaveRegistro(secret)(payload),row.id);
  const bad=auditarRegistros(backup,secret);assert.equal(bad.ok,false);assert.ok(bad.falhas.some(x=>x.tipo==='classificacao'&&x.motivo.includes('diverge')));
  db.prepare('UPDATE classificacao_demo SET payload=?,hash=?,assinatura=? WHERE id=?').run(row.payload,row.hash,row.assinatura,row.id);assert.equal(auditarRegistros(backup,secret).ok,true);
  // Remover uma ficha complementar, mesmo junto com seu log, deve invalidar a reconstrução histórica.
  const missing=ms[0].esperado.find(x=>x.quesito==='entrada').id;db.exec('DROP TRIGGER registro_sem_exclusao; DROP TRIGGER bloquear_exclusao; DROP TRIGGER bloquear_auditoria_delete');db.prepare('DELETE FROM registro_enviado WHERE escala_id=?').run(missing);db.prepare('DELETE FROM planilha WHERE escala_id=?').run(missing);db.prepare("DELETE FROM auditoria WHERE alvo=? AND acao='enviar'").run(missing);const lost=auditarRegistros(backup,secret);assert.equal(lost.ok,false);assert.ok(lost.falhas.some(x=>x.tipo==='classificacao'&&x.motivo.includes('fichas históricas')));
 }finally{await replica?.limpar();await Promise.all(servidores.map(server=>server.parar()));await close();if(db.isOpen!==false)db.close();runtime?.close();rmSync(dir,{recursive:true,force:true});}
});

test('Manifesto não vincula grupo de origem com identidade divergente',t=>{
 const db=openDb(':memory:');t.after(()=>db.close());seedDemo(db,cat,['111111','222222','333333','444444','555555','666666','777777','888888','999999']);const u=db.prepare("SELECT * FROM usuario WHERE id='coord'").get();db.exec("INSERT INTO grupo SELECT 'falso',evento_id,'Outro nome',cidade,regiao,estado,categoria FROM grupo WHERE id='grupo-demo'");const dancas=db.prepare('SELECT DISTINCT danca_id FROM escala WHERE danca_id IS NOT NULL').all().map(x=>x.danca_id);assert.throws(()=>transaction(db,()=>fecharManifesto(db,u,{grupo_id:'grupo-demo',grupo_origem_id:'falso',etapa:'Final',dancas,avaliadores:{correcao:['a1','a2'],interpretacao:['i1'],harmonia:['h1'],musica:['musica'],indumentaria:['indumentaria'],entrada:['entrada'],saida:['saida']}})),/Identificação/);assert.equal(db.prepare('SELECT count(*) n FROM apresentacao_manifesto').get().n,0);
});
