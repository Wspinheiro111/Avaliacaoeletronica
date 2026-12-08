// Ensaio integrado com origem PostgreSQL 16 real e schema central descartável.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {pg,bancoDescartavel,papelRuntime} from './postgres-fixture.mjs';
import {openPostgres} from '../src/postgres-db.js';
import {transaction,audit} from '../src/fase1-db.js';
import {sha256} from '../src/seguranca-registros.js';
import {abrirCursor,reconstruirCursor,sincronizarUm} from '../src/sync-cursor.js';
import {ingerir} from '../src/sync-central.js';
import {reconciliarPrefixo} from '../src/sync-reconciliacao.js';
import {validarEnvelope,lerProximoEvento,cursorInicial,TIPOS_FASE2} from '../src/sync-outbox.js';

export async function validarSyncPostgres({dsn,secret}){
 bancoDescartavel();
 const {default:driver}=await import('pg');
 const root=fileURLToPath(new URL('../sql/',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'w9-sync-')),file=join(dir,'cursor.sqlite');
 const scope={org:'org-demo',evento:'demo',epoca:1};
 let a,b,source,cursor,c1,c2,other,schemaCriado=false;
 const client=async role=>{const c=new driver.Client({connectionString:role.dsn().href,connectionTimeoutMillis:5000,statement_timeout:5000});await c.connect();return c;};
 try{
  assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_sync'"),'0','O ensaio nunca deve reutilizar schema preexistente');
  a=papelRuntime();b=papelRuntime();
  pg('-f',join(root,'sync-central.sql'));schemaCriado=true;
  for(const r of [a,b])pg('-v','sync_role='+r.user,'-f',join(root,'sync-central-permissoes.sql'));
  pg('-c', "INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('org-demo','demo',1,'"+a.user+"','reg-demo','2026-demo'),('org-outra','outro',1,'"+b.user+"','reg-outro','v1')");
  source=openPostgres(dsn);c1=await client(a);c2=await client(a);other=await client(b);
  cursor=abrirCursor(file,scope,{criar:true});
  const ator=source.prepare("SELECT id,evento_id FROM usuario WHERE evento_id=? AND login=?").get('demo','a1');
  const alvo='rollback-'+randomBytes(8).toString('hex');
  assert.throws(()=>transaction(source,()=>{audit(source,ator,'preparacao_grupo',alvo,null,{id:alvo});throw Error('falha simulada');}),/falha simulada/);
  assert.equal(source.prepare('SELECT count(*) AS n FROM auditoria WHERE alvo=?').get(alvo).n,0);
  const initial=lerProximoEvento(source,scope,cursorInicial(),secret);assert.ok(initial);
  assert.throws(()=>lerProximoEvento(source,{...scope,org:'outro'},cursorInicial(),secret),/fora da autoridade/);
  assert.deepEqual(await ingerir(other,initial),{status:'negado',codigo:'AUTORIDADE'});
  assert.deepEqual(await ingerir(c1,{...initial,corpo:initial.corpo+' '}).catch(()=>({invalido:true})),{invalido:true});
  // Credencial de ingestão não pode avançar sozinha nem confirmar um evento órfão.
  const ie=validarEnvelope(initial);
  const insert='INSERT INTO w9_sync.evento(org,evento,epoca,seq,audit_id,hash,anterior,tipo,alvo,versao,corpo) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)';
  const values=[ie.org,ie.evento,ie.epoca,ie.seq,ie.auditId,initial.hash,ie.anterior,ie.tipo,ie.alvo,ie.versao,initial.corpo];
  await assert.rejects(()=>c1.query('UPDATE w9_sync.autoridade SET seq=1,audit_id=$1,hash=$2',[ie.auditId,initial.hash]),e=>e.code==='23514');
  await c1.query('BEGIN');await c1.query(insert,values);
  await assert.rejects(()=>c1.query('COMMIT'),e=>e.code==='23514');
  assert.equal(Number((await c1.query('SELECT count(*) n FROM w9_sync.evento')).rows[0].n),0);
  assert.equal(Number((await c1.query('SELECT seq FROM w9_sync.autoridade')).rows[0].seq),0);
  // Real COMMIT seguido de perda simulada do ACK: nenhuma confirmação local ainda.
  const primeira=await sincronizarUm({source,cursor,secret,agora:1000,ingestao:async e=>{const ack=await ingerir(c1,e);assert.equal(ack.status,'confirmado');throw Error('ACK suprimido');}});
  assert.equal(primeira.estado,'retry');assert.equal(cursor.estado().cursor.seq,0);assert.equal(cursor.estado().pendente,true);
  cursor.close();cursor=null;cursor=abrirCursor(file,scope);
  assert.throws(()=>abrirCursor(file,{...scope,epoca:2}),/outra autoridade/);
  assert.equal(cursor.reservar(source,secret,1500),null);
  const pendente=cursor.reservar(source,secret,2000);assert.deepEqual(pendente,initial);
  const [r1,r2]=await Promise.all([ingerir(c1,pendente),ingerir(c2,pendente)]);
  assert.ok(r1.repeticao&&r2.repeticao);assert.equal(r1.hash,initial.hash);assert.equal(cursor.confirmar(pendente,r1),true);assert.equal(cursor.confirmar(pendente,r2),false);
  const partialPath=join(dir,'reconstruido-parcial.sqlite');
  const refeito=await reconstruirCursor(partialPath,scope,source,secret,c1);
  try{
   assert.deepEqual(refeito.estado().cursor,cursor.estado().cursor);
   assert.deepEqual(refeito.reservar(source,secret),cursor.reservar(source,secret));
   await assert.rejects(()=>reconstruirCursor(partialPath,scope,source,secret,c1),/novo arquivo/);
  }finally{refeito.close();}
  // D6: ações da fase 2 gravadas na auditoria da origem PostgreSQL atravessam o outbox e entram no schema central.
  transaction(source,()=>{for(const t of TIPOS_FASE2)audit(source,ator,t,'f2-'+t,null,{quesito:'correcao',hash:sha256(t)});});
  const originais=[initial];
  for(let k=0;k<1000;k++){
   const e=cursor.reservar(source,secret);if(!e)break;
   originais.push(e);const ack=await ingerir(c1,e);assert.equal(ack.status,'confirmado');cursor.confirmar(e,ack);
  }
  const {rows}=await c1.query('SELECT corpo,hash,seq FROM w9_sync.evento ORDER BY seq');
  assert.equal(rows.length,originais.length);
  assert.ok(rows.length>2,'O ensaio deve transportar registros reais da origem');
  assert.ok(originais.some(e=>validarEnvelope(e).tipo==='enviar'));
  assert.ok(originais.some(e=>validarEnvelope(e).tipo==='salvar'));
  for(const t of TIPOS_FASE2)assert.ok(originais.some(e=>validarEnvelope(e).tipo===t),'tipo da fase 2 transportado: '+t);
  for(let i=0;i<rows.length;i++){assert.equal(rows[i].corpo,originais[i].corpo);assert.equal(rows[i].hash,originais[i].hash);assert.equal(Number(rows[i].seq),i+1);}
  assert.equal(cursor.estado().cursor.seq,rows.length);assert.equal(cursor.estado().pendente,false);
  assert.equal(Number((await other.query('SELECT count(*) n FROM w9_sync.evento')).rows[0].n),0);
  await assert.rejects(()=>c1.query('DELETE FROM w9_sync.evento'),e=>e.code==='42501');
  await assert.rejects(()=>c1.query('UPDATE w9_sync.evento SET corpo=corpo'),e=>e.code==='42501');
  await assert.rejects(()=>c1.query("UPDATE w9_sync.autoridade SET epoca=2"),e=>e.code==='42501');
  const stale=JSON.parse(initial.corpo);stale.epoca=2;const staleBody=JSON.stringify(stale);
  assert.deepEqual(await ingerir(c1,{corpo:staleBody,hash:sha256(staleBody)}),{status:'negado',codigo:'AUTORIDADE'});
  // Lacuna real: identidade nova e hash consistente, mas predecessor/ordem divergente.
  const gap=JSON.parse(originais.at(-1).corpo),c=cursor.estado().cursor;
  gap.seq=c.seq+2;gap.auditId=c.auditId+100;gap.anterior=c.hash;
  gap.hashOrigem=sha256(JSON.stringify([gap.auditId,gap.evento,gap.ator,gap.tipo,gap.alvo,gap.antes,gap.depois,gap.em]));
  const corpo=JSON.stringify(gap);
  assert.deepEqual(await ingerir(c1,{corpo,hash:sha256(corpo)}),{status:'conflito',codigo:'LACUNA'});
  assert.equal((await c1.query('SELECT bloqueada FROM w9_sync.autoridade')).rows[0].bloqueada,true);
  await assert.rejects(()=>reconstruirCursor(join(dir,'bloqueado.sqlite'),scope,source,secret,c1),/quarentena/);
  await assert.rejects(()=>c1.query('UPDATE w9_sync.autoridade SET bloqueada=false'),e=>e.code==='23514');
  await assert.rejects(()=>c1.query("UPDATE w9_sync.autoridade SET seq=0,audit_id=0,hash=repeat('0',64)"),e=>e.code==='23514');
  assert.equal(Number((await c1.query('SELECT count(*) n FROM w9_sync.quarentena')).rows[0].n),1);
  assert.equal(Number((await c1.query('SELECT count(*) n FROM w9_sync.evento')).rows[0].n),rows.length);
  console.log('Sync PostgreSQL: rollback local, outbox imutável, ACK perdido, cursor reaberto, retry concorrente, hashes, RLS, época, quarentena e integridade SQL e reconstrução de cursor validados; eventos='+rows.length);
 }finally{
  cursor?.close();source?.close();await Promise.allSettled([c1?.end(),c2?.end(),other?.end()]);
  // O schema existe exclusivamente no banco descartável da execução.
  if(schemaCriado)pg('-c','DROP SCHEMA w9_sync CASCADE');a?.close();b?.close();rmSync(dir,{recursive:true,force:true});
 }
}
