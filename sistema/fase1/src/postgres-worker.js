import {parentPort,workerData} from 'node:worker_threads';
import {responder} from './postgres-protocolo.js';
import {inteiroSeguro} from './postgres-sql.js';
let pool, client, pronto=false;
// Startup requires the exact exported demo schema, not a new empty database.
const triggers=['bloquear_auditoria_delete','bloquear_auditoria_update','bloquear_danca_update','bloquear_enviada','bloquear_evento_regra','bloquear_exclusao','bloquear_regra_update','chave_avaliador_delete','chave_avaliador_perfil','chave_avaliador_update','chave_inicial_sem_reuso','ciclo_chave_delete','ciclo_chave_insert','ciclo_chave_update','classificacao_demo_delete','classificacao_demo_update','escala_imutavel','escala_perfil_insert','manifesto_escala_delete','manifesto_escala_insert','manifesto_grupo_update','manifesto_sem_delete','manifesto_sem_update','politica_assinatura_delete','politica_assinatura_perfil','politica_assinatura_sem_envios','politica_assinatura_update','registro_imutavel','registro_sem_exclusao','usuario_escala'];
const tabelas=['apresentacao_manifesto','auditoria','chave_avaliador','ciclo_chave_avaliador','classificacao_demo','danca','escala','evento','grupo','org','planilha','politica_assinatura_evento','registro_enviado','regulamento','sessao','tentativa_login','usuario'];
async function iniciar(){
 const {default:pg}=await import('pg');pg.types.setTypeParser(20,inteiroSeguro);
 // A transação mantém a mesma conexão até COMMIT/ROLLBACK.
 // O canal síncrono admite apenas uma operação por processo.
 pool=new pg.Pool({
  connectionString:workerData.dsn, max:1, connectionTimeoutMillis:5000,
  statement_timeout:5000, lock_timeout:5000, idle_in_transaction_session_timeout:30000,
  application_name:'w9-avaliacao-demo',
  options:'-c search_path=pg_catalog,w9_avaliacao -c standard_conforming_strings=on'
 });
 pool.on('error',()=>{pronto=false;});
 pool.on('connect',connection=>connection.on('error',()=>{pronto=false;}));

 const actual=await pool.query('SELECT current_database() AS nome');if(actual.rows[0].nome!==new URL(workerData.dsn).pathname.slice(1))throw Object.assign(Error(),{code:'W9_PG_BANCO'});
 const ver=await pool.query('SHOW server_version_num');if(Number(ver.rows[0].server_version_num)<160000)throw Object.assign(Error(),{code:'W9_PG_VERSION'});
 const list=await pool.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='w9_avaliacao' ORDER BY tablename COLLATE \"C\"");
 const count=await pool.query("SELECT t.tgname AS nome FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_avaliacao' AND NOT t.tgisinternal AND t.tgenabled='O' ORDER BY t.tgname COLLATE \"C\"");
 if(JSON.stringify(list.rows.map(r=>r.tablename))!==JSON.stringify(tabelas)||JSON.stringify(count.rows.map(r=>r.nome))!==JSON.stringify(triggers))throw Object.assign(Error(),{code:'W9_SCHEMA_INCOMPATIVEL'});
 pronto=true;return {backend:'postgresql'};
}
parentPort.on('message',async ({op,sql,params,buffer})=>{
 try{
  let value;
  if(op==='init'){
   if(pool)throw Error();
   value=await iniciar();
  }else if(op==='close'){
   client?.release(true);
   client=null;
   await pool?.end();
   pronto=false;
   value=null;
  }else{
   if(!pronto)throw Object.assign(Error(),{code:'W9_CONEXAO_ENCERRADA',fatal:true});
   if(op==='begin'){
    if(client)throw Error();
    client=await pool.connect();
    try{
     await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
     await client.query('SELECT pg_catalog.pg_advisory_xact_lock(146337825, 8)');
    }catch(e){
     // Descartar a sessão força rollback mesmo se a conexão falhou.
     client.release(true);
     client=null;
     throw e;
    }
    value=null;
   }else if(op==='commit'||op==='rollback'){
    if(!client)throw Error();
    try{
     const r=await client.query(op==='commit'?'COMMIT':'ROLLBACK');
     if(r.command!==(op==='commit'?'COMMIT':'ROLLBACK'))throw Object.assign(Error(),{code:'W9_TRANSACAO_ABORTADA'});
     client.release();
    }catch(e){
     client.release(true);
     e.fatal=true;
     throw e;
    }finally{
     client=null;
    }
    value=null;
   }else if(op==='query'){
    if(!/^\s*SELECT\b/i.test(sql)&&!client)throw Object.assign(Error(),{code:'W9_ESCRITA_SEM_TRANSACAO'});
    const r=await (client??pool).query(sql,params);
    value={rows:r.rows,changes:r.rowCount??0};
   }else throw Error();
  }
  responder(buffer,{ok:true,value});
 }catch(e){responder(buffer,{ok:false,code:e.code??'W9_PG_ERRO',fatal:op==='init'||e.fatal===true||!pronto});}
});
