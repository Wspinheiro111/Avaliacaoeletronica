import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, digest, transaction, seedDemo } from '../src/fase1-db.js';
import { createApp } from '../src/server.js';
import { provisionarEvento } from '../src/provisionar.js';
import { regrasDemo } from '../src/avaliacao.js';
import { exigirAssinatura } from '../src/exigir-assinatura.js';
import { vincularChave } from '../src/vincular-chave.js';
import { gerarPar, assinarDesafio } from '../public/assinatura-local.js';
import { verificarProvaSnapshot } from '../src/assinatura-individual.js';
import { auditarRegistros } from '../src/auditar-registros.js';
import { backupLocal } from '../src/backup-local.js';
import { chaveRegistro } from '../src/seguranca-registros.js';
import { fecharManifesto } from '../src/apuracao.js';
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

test('Competição sintética HTTP: 3 grupos, 90 assinaturas individuais, descartes, empate, isolamento, backup e reconstrução histórica',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'w9-competition-')),file=join(dir,'main.sqlite'),backup=join(dir,'restore.sqlite'),secret=randomBytes(32).toString('hex');
 let db=openDb(file),app;
 const close=async()=>{if(app?.listening)await new Promise(r=>app.close(r));};
 try{
  const a=provisionarEvento(db,config('evento-a','RS'),cat),b=provisionarEvento(db,config('evento-b','SC'),cat);
  exigirAssinatura(db,'evento-a','coord','Política de teste');
  const keys=new Map();
  for(const u of a.credenciais.filter(x=>x.perfil==='avaliador')){const k=await gerarPar();vincularChave(db,'evento-a',u.login,k.spki,k.fingerprint);keys.set(u.login,k);}
  app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
  const req=async(path,method='GET',body,token)=>{const r=await fetch('http://127.0.0.1:'+app.address().port+'/api/'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
  const ok=async(path,method,body,token,status=200)=>{const r=await req(path,method,body,token);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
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
  let sent=0;
  for(const m of ms)for(const s of m.esperado){
   const name=byId.get(s.usuario_id),token=tokens.get(name),q=s.quesito,i=roster[q].indexOf(s.usuario_id),path='planilhas/'+s.id+'/enviar';
   const body={versao:0,dados:input(q,i),manifesto_hash:m.hash,requisicao:randomBytes(16).toString('hex')};
   if(sent===0){assert.equal((await req(path,'POST',body,token)).status,409);assert.equal((await req('planilhas/'+s.id,'GET',null,tokens.get('correcao2'))).status,404);assert.equal((await req('planilhas/'+s.id,'GET',null,other)).status,404);}
   const p=await ok(path,'POST',{...body,preparar_assinatura:true},token);assert.equal(p.modo,'individual');
   const prova=await assinarDesafio(keys.get(name),p);const out=await ok(path,'POST',{...body,prova,nota:999},token);assert.equal(out.status,'enviada');
   const c=await ok('planilhas/'+s.id+'/comprovante','GET',null,token);assert.equal(verificarProvaSnapshot(c.snapshot),true);assert.equal(c.snapshot.assinatura_individual.fingerprint,keys.get(name).fingerprint);assert.equal(c.snapshot.nota,out.nota);
   if(sent===0){const r=await ok(path,'POST',{...body,preparar_assinatura:true},token);assert.equal(r.repeticao,true);assert.equal(r.assinatura,out.assinatura);}
   sent++;
  }
  assert.equal(sent,90);
  const ranking=await ok('classificacoes-demo','POST',rankingBody,coord,201);assert.equal(ranking.homologavel,false);
  assert.deepEqual(ranking.ranking.map(x=>x.posicao),[1,1,3]);
  // Valores calculados independentemente: 18 + 3*(3.6+3.7+3.8) + 6 + 3 - 0.1 = 60.2.
  assert.deepEqual(ranking.ranking.map(x=>x.resultado.total),[60.2,60.2,59.2]);
  for(const row of ranking.ranking)for(const d of row.detalhes)assert.deepEqual(d.quesitos.interpretacao.filter(x=>x.descartada).map(x=>x.nota),[3.5,3.9]);
  assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,other)).status,404);
  const check=auditarRegistros(file,secret);assert.equal(check.ok,true,JSON.stringify(check));assert.deepEqual(check.contagens,{enviadas:90,verificadas:90,rascunhos:0,manifestos:3,classificacoes:1});
  backupLocal(file,backup);await close();db.close();db=openDb(backup);db.exec('DELETE FROM sessao');app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
  assert.equal((await req('classificacoes-demo/'+ranking.id,'GET',null,coord)).status,401);const renewed=(await login('evento-a',a.credenciais[0])).token;const recovered=await ok('classificacoes-demo/'+ranking.id,'GET',null,renewed);assert.equal(recovered.hash,ranking.hash);assert.deepEqual(recovered.ranking,ranking.ranking);assert.equal(auditarRegistros(backup,secret).ok,true);
  // Simula adulteração privilegiada com HMAC válido: a auditoria deve recomputar a classificação.
  const row=db.prepare('SELECT * FROM classificacao_demo WHERE id=?').get(ranking.id),fake=JSON.parse(row.payload);fake.ranking[0].resultado.total+=1;const payload=JSON.stringify(fake);db.exec('DROP TRIGGER classificacao_demo_update');db.prepare('UPDATE classificacao_demo SET payload=?,hash=?,assinatura=? WHERE id=?').run(payload,digest(payload),chaveRegistro(secret)(payload),row.id);
  const bad=auditarRegistros(backup,secret);assert.equal(bad.ok,false);assert.ok(bad.falhas.some(x=>x.tipo==='classificacao'&&x.motivo.includes('diverge')));
  db.prepare('UPDATE classificacao_demo SET payload=?,hash=?,assinatura=? WHERE id=?').run(row.payload,row.hash,row.assinatura,row.id);assert.equal(auditarRegistros(backup,secret).ok,true);
  // Remover uma ficha complementar, mesmo junto com seu log, deve invalidar a reconstrução histórica.
  const missing=ms[0].esperado.find(x=>x.quesito==='entrada').id;db.exec('DROP TRIGGER registro_sem_exclusao; DROP TRIGGER bloquear_exclusao; DROP TRIGGER bloquear_auditoria_delete');db.prepare('DELETE FROM registro_enviado WHERE escala_id=?').run(missing);db.prepare('DELETE FROM planilha WHERE escala_id=?').run(missing);db.prepare("DELETE FROM auditoria WHERE alvo=? AND acao='enviar'").run(missing);const lost=auditarRegistros(backup,secret);assert.equal(lost.ok,false);assert.ok(lost.falhas.some(x=>x.tipo==='classificacao'&&x.motivo.includes('fichas históricas')));
 }finally{await close();if(db.isOpen)db.close();rmSync(dir,{recursive:true,force:true});}
});

test('Manifesto não vincula grupo de origem com identidade divergente',t=>{
 const db=openDb(':memory:');t.after(()=>db.close());seedDemo(db,cat,['111111','222222','333333','444444','555555','666666','777777','888888','999999']);const u=db.prepare("SELECT * FROM usuario WHERE id='coord'").get();db.exec("INSERT INTO grupo SELECT 'falso',evento_id,'Outro nome',cidade,regiao,estado,categoria FROM grupo WHERE id='grupo-demo'");const dancas=db.prepare('SELECT DISTINCT danca_id FROM escala WHERE danca_id IS NOT NULL').all().map(x=>x.danca_id);assert.throws(()=>transaction(db,()=>fecharManifesto(db,u,{grupo_id:'grupo-demo',grupo_origem_id:'falso',etapa:'Final',dancas,avaliadores:{correcao:['a1','a2'],interpretacao:['i1'],harmonia:['h1'],musica:['musica'],indumentaria:['indumentaria'],entrada:['entrada'],saida:['saida']}})),/Identificação/);assert.equal(db.prepare('SELECT count(*) n FROM apresentacao_manifesto').get().n,0);
});
