// Ensaio sintético do runtime em dois processos, sem escrita na nuvem.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as esperar} from 'node:timers/promises';
import pg from 'pg';

const ms=(values,p)=>+values.toSorted((a,b)=>a-b)[Math.ceil(p*values.length)-1]?.toFixed(1);
const resumo=values=>({p50:ms(values,.5),p95:ms(values,.95),p99:ms(values,.99),max:ms(values,1)});

export async function cargaPostgres({start,req,one,two,token,path,signed,sheet,medir}){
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
  assert.ok(performance.now()-tSql<3500,'espera SQL excedeu a margem do lock_timeout');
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
  const recovered=await start();
  const retry=await req(recovered,path,'POST',signed,token);
  assert.equal(retry.status,200);
  assert.equal(retry.data.repeticao,true);
  assert.equal((await req(recovered,sheet,'GET',null,token)).data.integridade.estado,'verificado');
  console.log(`Recuperação PostgreSQL: processo reiniciado e envio autenticado em ${Math.round(performance.now()-inicioRecuperacao)} ms`);
 }finally{await admin.end();}
}
