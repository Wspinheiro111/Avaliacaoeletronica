// Validação da réplica sobre a competição integrada existente. Nenhum dado real.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bancoDescartavel,papelRuntime,pg} from './postgres-fixture.mjs';
import {abrirCursor} from '../src/sync-cursor.js';
import {ingerir} from '../src/sync-central.js';
import {validarEnvelope,lerProximoEvento,cursorInicial,cursorDoEnvelope} from '../src/sync-outbox.js';
const scope={org:'org-evento-a',evento:'evento-a',epoca:1};

export async function prepararReplicaCompeticao(db,secret,dir,ranking){
 bancoDescartavel();
 assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_sync'"),'0');
 const root=fileURLToPath(new URL('../sql/',import.meta.url));
 const {default:driver}=await import('pg');
 let role,other,client,c2,created=false,cursor;
 const checkpoint=join(dir,'competicao-sync.sqlite');
 const limpar=async()=>{
  cursor?.close();cursor=null;
  await Promise.allSettled([client?.end(),c2?.end()]);
  if(created){pg('-c','DROP SCHEMA w9_sync CASCADE');created=false;}
  role?.close();role=null;other?.close();other=null;
 };
 try{
  role=papelRuntime();other=papelRuntime();
  pg('-f',join(root,'sync-central.sql'));created=true;
  for(const r of [role,other])pg('-v','sync_role='+r.user,'-f',join(root,'sync-central-permissoes.sql'));
  const reg=db.prepare('SELECT regulamento_id FROM evento WHERE id=? AND org_id=?').get(scope.evento,scope.org).regulamento_id;
  const regB=db.prepare('SELECT regulamento_id FROM evento WHERE id=? AND org_id=?').get('evento-b','org-evento-b').regulamento_id;
  for(const v of [reg,regB])assert.match(v,/^[0-9a-f-]{36}$/);
  pg('-c', "INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('org-evento-a','evento-a',1,'"+role.user+"','"+reg+"','demo-v1'),('org-evento-b','evento-b',1,'"+other.user+"','"+regB+"','demo-v1')");
  const conn=async r=>{const c=new driver.Client({connectionString:r.dsn().href,connectionTimeoutMillis:5000,statement_timeout:5000});await c.connect();return c;};
  client=await conn(role);c2=await conn(other);
  cursor=abrirCursor(checkpoint,scope,{criar:true});
  const contagem={};let ultimo;
  for(let k=0;k<1000;k++){
   const env=cursor.reservar(db,secret);if(!env)break;
   const e=validarEnvelope(env);
   if(k===0)assert.deepEqual(await ingerir(c2,env),{status:'negado',codigo:'AUTORIDADE'});
   const ack=await ingerir(client,env);assert.equal(ack.status,'confirmado');assert.equal(cursor.confirmar(env,ack),true);
   contagem[e.tipo]=(contagem[e.tipo]??0)+1;ultimo=env;
  }
  assert.ok(ultimo);assert.equal(cursor.reservar(db,secret),null);
  assert.equal(contagem.enviar,90);
  assert.equal(contagem.fechar_manifesto,3);
  assert.equal(contagem.classificacao_demo,1);
  assert.equal(contagem.vincular_chave_local,12);
  const {rows}=await client.query("SELECT tipo,alvo,corpo FROM w9_sync.evento WHERE tipo IN ('enviar','fechar_manifesto','classificacao_demo') ORDER BY seq");
  assert.equal(rows.length,94);
  for(const row of rows){
   const e=JSON.parse(row.corpo),r=e.registro;
   if(row.tipo==='enviar'){
    const local=db.prepare('SELECT payload,hash,assinatura FROM registro_enviado WHERE escala_id=?').get(row.alvo);
    assert.deepEqual(r,local);
    assert.ok(JSON.parse(r.payload).assinatura_individual);
   }else if(row.tipo==='fechar_manifesto'){
    const local=db.prepare('SELECT manifesto,hash FROM apresentacao_manifesto WHERE id=?').get(row.alvo);
    assert.equal(r.payload,local.manifesto);assert.equal(r.hash,local.hash);
   }else{assert.equal(r.hash,ranking.hash);assert.deepEqual(JSON.parse(r.payload).ranking,ranking.ranking);}
  }
  assert.equal(Number((await c2.query('SELECT count(*) n FROM w9_sync.evento')).rows[0].n),0);
  const estado=cursor.estado();cursor.close();cursor=null;
  console.log('Réplica de competição: '+JSON.stringify({eventos:estado.cursor.seq,contagem,hash:estado.cursor.hash}));
  return {async conferirRestaurado(restored){
   cursor=abrirCursor(checkpoint,scope);
   assert.deepEqual(cursor.estado(),estado);
   let local=cursorInicial();
   const {rows}=await client.query('SELECT corpo,hash FROM w9_sync.evento ORDER BY seq');
   assert.equal(rows.length,estado.cursor.seq);
   for(const r of rows){
    const e=lerProximoEvento(restored,scope,local,secret);
    assert.deepEqual(e,r);local=cursorDoEnvelope(e);
   }
   assert.deepEqual(local,estado.cursor);
   assert.equal(lerProximoEvento(restored,scope,local,secret),null);
   assert.equal(cursor.reservar(restored,secret),null);
   assert.equal((await ingerir(client,ultimo)).repeticao,true);
   console.log('Réplica de competição: restauração local reproduziu todos os envelopes e hashes; ACK anterior idempotente');
  },limpar};
 }catch(e){await limpar();throw e;}
}
