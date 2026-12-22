import {parentPort,workerData} from 'node:worker_threads';
import {responder} from './postgres-protocolo.js';
import {inteiroSeguro} from './postgres-sql.js';
let pool, client, pronto=false, escrita=false;
import {verificarSchema,verificarSessao} from './postgres-schema.js';
async function adquirir(){
 const conexao=await pool.connect();
 try{await verificarSessao(conexao);return conexao;}
 catch(e){conexao.release(true);pronto=false;e.fatal=true;throw e;}
}
async function iniciar(){
 const {default:pg}=await import('pg');pg.types.setTypeParser(20,inteiroSeguro);
 // A transação mantém a mesma conexão até COMMIT/ROLLBACK.
 // O canal síncrono admite apenas uma operação por processo.
 pool=new pg.Pool({
  connectionString:workerData.dsn, max:1, connectionTimeoutMillis:5000,
  statement_timeout:5000, lock_timeout:400, idle_in_transaction_session_timeout:30000,
  application_name:'w9-avaliacao-demo',
  options:'-c search_path=pg_catalog,w9_avaliacao,pg_temp -c standard_conforming_strings=on'
 });
 // Conexão caída sem pedido em curso: ninguém está esperando resposta, então o processo principal precisa ser avisado.
 const perdida=()=>{pronto=false;parentPort.postMessage({tipo:'w9-conexao-perdida'});};
 pool.on('error',perdida);
 pool.on('connect',connection=>connection.on('error',perdida));

 const actual=await pool.query('SELECT current_database() AS nome');if(actual.rows[0].nome!==new URL(workerData.dsn).pathname.slice(1))throw Object.assign(Error(),{code:'W9_PG_BANCO'});
 const ver=await pool.query('SHOW server_version_num');
 await verificarSchema(pool,Math.floor(Number(ver.rows[0].server_version_num)/10000),workerData.administrativo);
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
   if(op==='begin'||op==='snapshot'){
    if(client)throw Error();
    client=await adquirir();
    try{
     if(op==='snapshot'){
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
     }else{
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
       await client.query("SET LOCAL synchronous_commit = 'on'");
       const {rows}=await client.query('SELECT pg_catalog.pg_try_advisory_xact_lock(146337825, 8) AS adquirido');
      if(!rows[0].adquirido){
       await client.query('ROLLBACK');
       client.release();
       client=null;
       throw Object.assign(Error(),{code:'W9_PG_ESCRITOR_OCUPADO'});
      }
     }
    }catch(e){
     // Descartar a sessão força rollback mesmo se a conexão falhou.
     client?.release(true);
     client=null;
     throw e;
    }
    escrita=op==='begin';
    value=null;
   }else if(op==='commit'||op==='rollback'){
    if(!client)throw Error();
    try{
     if(op==='commit'&&escrita)await verificarSessao(client);
     const r=await client.query(op==='commit'?'COMMIT':'ROLLBACK');
     if(r.command!==(op==='commit'?'COMMIT':'ROLLBACK'))throw Object.assign(Error(),{code:'W9_TRANSACAO_ABORTADA'});
     client.release();
    }catch(e){
     client.release(true);
     e.fatal=true;
     throw e;
    }finally{
     client=null;escrita=false;
    }
    value=null;
   }else if(op==='query'){
    if(!/^\s*SELECT\b/i.test(sql)&&!client)throw Object.assign(Error(),{code:'W9_ESCRITA_SEM_TRANSACAO'});
    const conexao=client??await adquirir();
    try{
     const r=await conexao.query(sql,params);
     value={rows:r.rows,changes:r.rowCount??0};
    }finally{if(!client)conexao.release();}
   }else throw Error();
  }
  responder(buffer,{ok:true,value});
 }catch(e){responder(buffer,{ok:false,code:e.code??'W9_PG_ERRO',fatal:op==='init'||e.fatal===true||!pronto});}
});
