// Ensaio sintético do runtime em dois processos, sem escrita na nuvem.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as esperar} from 'node:timers/promises';
import {connect,createServer} from 'node:net';
import {once} from 'node:events';

const ms=(values,p)=>+values.toSorted((a,b)=>a-b)[Math.ceil(p*values.length)-1]?.toFixed(1);
export const resumo=values=>({p50:ms(values,.5),p95:ms(values,.95),p99:ms(values,.99),max:ms(values,1)});

export async function cargaPostgres({start,parar,dsn,req,one,two,token,path,signed,sheet,medir}){
 const inicio=performance.now();
 const duracao=20000;
 const latencias=[];
 let leituras=0,reenvios=0;
 const workers=Array.from({length:12},(_,i)=>(async()=>{
  const base=i%2?one:two;
  while(performance.now()-inicio<duracao){
   const started=performance.now();
   if(i<4){
    const response=await req(base,path,'POST',signed,token);
    assert.equal(response.status,200);
    assert.equal(response.data.repeticao,true);
    reenvios++;
   }else{
    const response=await req(base,sheet,'GET',null,token);
    assert.equal(response.status,200);
    assert.equal(response.data.integridade.estado,'verificado');
    leituras++;
   }
   latencias.push(performance.now()-started);
   await esperar(50);
  }
 })());
 await Promise.all(workers);
 assert.ok(reenvios>=60&&leituras>=120,'carga concorrente insuficiente');
 const concorrente={duracao_ms:Math.round(performance.now()-inicio),clientes:12,leituras,reenvios,
  disponibilidade:1,http_ms:resumo(latencias),event_loop_ms:await medir(one,two)};

 const {default:pg}=await import('pg');
 const admin=new pg.Client({application_name:'w9-teste-indisponibilidade'});
 await admin.connect();
 try{
  await admin.query('BEGIN');
  await admin.query('SELECT pg_advisory_xact_lock(146337825,8)');
  const antes=performance.now();
  const escrita=req(one,path,'POST',signed,token);
  await esperar(500);
  const estatico=performance.now();
  const health=fetch(one.replace(/api\/$/,''),{signal:AbortSignal.timeout(20000)}).then(r=>{
   assert.equal(r.status,200);
   return Math.round(performance.now()-estatico);
  });
  const [erro,estaticoMs]=await Promise.all([escrita,health]);
  assert.equal(erro.status,503);
  assert.ok(estaticoMs<1000,'lock do escritor atrasou conteúdo estático');
  const bloqueio={http_ms:Math.round(performance.now()-antes),estatico_ms:estaticoMs,event_loop_ms:await medir(one)};
  await admin.query('ROLLBACK');
  assert.equal((await req(one,path,'POST',signed,token)).status,200);

  // Um lock de relação simula operação SQL lenta fora da espera do escritor.
  await admin.query('BEGIN');
  await admin.query('LOCK TABLE w9_avaliacao.sessao IN ACCESS EXCLUSIVE MODE');
  const tSql=performance.now();
  const lento=await req(one,sheet,'GET',null,token);
  assert.equal(lento.status,503);
  assert.ok(performance.now()-tSql<1800,'espera SQL excedeu a margem do lock_timeout');
  const sqlLento={http_ms:Math.round(performance.now()-tSql),event_loop_ms:await medir(one)};
  await admin.query('ROLLBACK');
  assert.equal((await req(one,sheet,'GET',null,token)).status,200);

  const name=process.env.PGDATABASE;
  assert.match(name,/^w9_test_[a-z0-9_]{1,40}$/);
  const {rows:[{datconnlimit:limite}]}=await admin.query('SELECT datconnlimit FROM pg_database WHERE datname=current_database()');
  assert.ok(Number.isInteger(limite));
  await admin.query(`ALTER DATABASE "${name}" CONNECTION LIMIT 0`);
  try{
   await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname=current_database() AND application_name='w9-avaliacao-demo'`);
   const t=performance.now();
   const recusas=[];
   for(let i=0;i<6;i++){
    const seen=await Promise.all([req(one,sheet,'GET',null,token),req(two,path,'POST',signed,token)]);
    for(const response of seen)assert.equal(response.status,503);
    recusas.push(...seen);
    await esperar(1000);
   }
   console.log('Carga PostgreSQL '+JSON.stringify({concorrente,bloqueio,sql_lento:sqlLento,indisponibilidade:{
    duracao_ms:Math.round(performance.now()-t),respostas_503:recusas.length
   }}));
  }finally{await admin.query(`ALTER DATABASE "${name}" CONNECTION LIMIT ${limite}`);}
  const inicioRecuperacao=performance.now();
  assert.equal((await req(one,sheet,'GET',null,token)).status,503);
  await parar(one);
  await parar(two);
  const recovered=await start();
  const retry=await req(recovered,path,'POST',signed,token);
  assert.equal(retry.status,200);
  assert.equal(retry.data.repeticao,true);
  assert.equal((await req(recovered,sheet,'GET',null,token)).data.integridade.estado,'verificado');
  console.log(`Recuperação PostgreSQL: supervisor encerrou instâncias afetadas, reiniciou e verificou envio autenticado em ${Math.round(performance.now()-inicioRecuperacao)} ms`);
  await verificarTimeout({start,parar,dsn,req,token,path,signed,sheet,medir});
 }finally{await admin.end();}
}

// Interrompe as respostas numa conexão TCP real sem fechar o socket.
async function verificarTimeout({start,parar,dsn,req,token,path,signed,sheet,medir}){
 const target=new URL(dsn);
 assert.equal(target.hostname,'127.0.0.1');
 const sockets=new Set();
 let obstruido=false,transmissao;
 const recebido=new Promise(resolve=>{transmissao=resolve;});
 const proxy=createServer(client=>{
  const upstream=connect(Number(target.port),'127.0.0.1');
  for(const socket of [client,upstream]){
   sockets.add(socket);
   socket.on('error',()=>{client.destroy();upstream.destroy();});
   socket.on('close',()=>{sockets.delete(socket);client.destroy();upstream.destroy();});
  }
  client.pipe(upstream);
  upstream.on('data',part=>{
   if(obstruido)transmissao();
   else client.write(part);
  });
 });
 proxy.listen(0,'127.0.0.1');
 await once(proxy,'listening');
 const endpoint=new URL(dsn);
 endpoint.port=String(proxy.address().port);
 let instavel,saudavel;
 try{
  instavel=await start(endpoint.href);
  assert.equal((await req(instavel,sheet,'GET',null,token)).status,200);
  await medir(instavel);
  await esperar(35);
  obstruido=true;
  const t=performance.now();
  const escrita=req(instavel,path,'POST',signed,token);
  const [falha]=await Promise.all([escrita,Promise.race([
   recebido,esperar(9500,undefined,{ref:false}).then(()=>{throw Error('O proxy não observou resposta PostgreSQL');})
  ])]);
  const espera=Math.round(performance.now()-t);
  assert.equal(falha.status,503);
  assert.ok(espera>=6000&&espera<9500,'o prazo real do canal deveria encerrar a operação');
  await esperar(35);
  const loop=await medir(instavel);
  assert.ok(loop[0].max>=6000,'monitor deve observar o bloqueio síncrono');
  const depois=performance.now();
  assert.equal((await req(instavel,path,'POST',signed,token)).status,503);
  assert.ok(performance.now()-depois<1500,'canal expirado não deve repetir a escrita');
  await parar(instavel);
  obstruido=false;
  const reinicio=performance.now();
  saudavel=await start();
  const r=await req(saudavel,path,'POST',signed,token);
  assert.equal(r.status,200);
  assert.equal(r.data.repeticao,true);
  assert.equal((await req(saudavel,sheet,'GET',null,token)).data.integridade.estado,'verificado');
  console.log('Timeout real do canal PostgreSQL '+JSON.stringify({
   http_ms:espera,event_loop_ms:loop,reinicio_ms:Math.round(performance.now()-reinicio)
  }));
 }finally{
  if(instavel)await parar(instavel);
  if(saudavel)await parar(saudavel);
  for(const socket of sockets)socket.destroy();
  await new Promise(resolve=>proxy.close(resolve));
 }
}
