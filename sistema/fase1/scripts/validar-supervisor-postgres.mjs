// Ensaiar somente em PostgreSQL descartável com o papel runtime dedicado.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as esperar} from 'node:timers/promises';
import {pg,bancoDescartavel} from './postgres-fixture.mjs';

export async function validarSupervisor({dsn,secret,papel}){
 bancoDescartavel();
 assert.match(papel,/^w9_runtime_[a-f0-9]{16}$/);
 const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)
  &&!['DATABASE_URL','W9_DB','W9_MODO','W9_TLS_CERT','W9_TLS_KEY'].includes(k))),
  W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:dsn,W9_SIGNING_KEY:secret,W9_HOST:'127.0.0.1',PORT:'0'};
 const filho=spawn(process.execPath,['src/supervisor-local.js'],{env,stdio:['ignore','pipe','pipe']});
 const eventos=[];
 const linhas=createInterface({input:filho.stdout});
 linhas.on('line',l=>{if(l.startsWith('[w9-supervisor] '))eventos.push(JSON.parse(l.slice(16)));});
 filho.stderr.resume();
 async function aguardar(pred){
  const prazo=Date.now()+45000;
  while(Date.now()<prazo){
   const e=eventos.find(pred);if(e)return e;
   if(filho.exitCode!==null||filho.signalCode!==null)throw Error('Supervisor encerrou antes da recuperação');
   await esperar(50);
  }
  throw Error('Prazo de recuperação do supervisor expirado');
 }
 try{
  const primeiro=await aguardar(e=>e.evento==='pronto');
  await aguardar(e=>e.evento==='saudavel'&&e.pid===primeiro.pid);
  const login=await fetch(primeiro.url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({evento:'demo',login:'a2',pin:'223344'}),signal:AbortSignal.timeout(10000)});
  assert.equal(login.status,200);
  const {token}=await login.json();
  const listar=async url=>fetch(url+'/api/planilhas',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
  assert.equal((await listar(primeiro.url)).status,200);
  const mortos=Number(pg('-c',`WITH alvos AS MATERIALIZED (SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND usename='${papel}' AND pid<>pg_backend_pid() AND backend_type='client backend' AND application_name='w9-avaliacao-demo') SELECT count(*) FROM alvos WHERE pg_terminate_backend(pid)`));
  assert.ok(mortos>=1,'O ensaio deve encerrar uma conexão real do runtime');
  await aguardar(e=>e.evento==='encerrado'&&e.pid===primeiro.pid);
  const segundo=await aguardar(e=>e.evento==='pronto'&&e.pid!==primeiro.pid);
  await aguardar(e=>e.evento==='saudavel'&&e.pid===segundo.pid);
  assert.ok(eventos.findIndex(e=>e.evento==='encerrado'&&e.pid===primeiro.pid)<
   eventos.findIndex(e=>e.evento==='iniciando'&&e.pid===segundo.pid));
  assert.equal((await listar(segundo.url)).status,200);
  console.log('Supervisor PostgreSQL: conexão real encerrada, processo substituído após saída, sessão e leitura recuperadas sem dupla instância');
 }finally{
  if(filho.exitCode===null&&filho.signalCode===null){
   const saida=once(filho,'exit');
   filho.kill('SIGTERM');
   const force=setTimeout(()=>filho.kill('SIGKILL'),15000);
   try{await saida;}finally{clearTimeout(force);}
  }
  linhas.close();
 }
}
