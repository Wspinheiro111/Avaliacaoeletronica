// Ensaiar somente em PostgreSQL descartável com o papel runtime dedicado.
import assert from 'node:assert/strict';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {createServer,connect} from 'node:net';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as esperar} from 'node:timers/promises';
import {pg,bancoDescartavel} from './postgres-fixture.mjs';

export async function validarSupervisor({dsn,secret,papel}){
 bancoDescartavel();
 assert.match(papel,/^w9_runtime_[a-f0-9]{16}$/);
 const porta=await new Promise((resolve,reject)=>{
  const s=createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(e=>e?reject(e):resolve(p));});
 });
 const perfil=mkdtempSync(join(tmpdir(),'w9-supervisor-browser-'));
 const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)
  &&!['DATABASE_URL','W9_DB','W9_MODO','W9_TLS_CERT','W9_TLS_KEY'].includes(k))),
  W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:dsn,W9_SIGNING_KEY:secret,W9_HOST:'127.0.0.1',PORT:String(porta)};
 const zero=spawnSync(process.execPath,['src/supervisor-local.js'],{env:{...env,PORT:'0'},encoding:'utf8',timeout:5000});
 assert.equal(zero.status,1);assert.match(zero.stderr,/PORT fixa/);
 const browser=(fase,url)=>JSON.parse(execFileSync('python',['scripts/e2e-supervisor-origem.py',fase,url,perfil],{env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)&&!['DATABASE_URL','W9_DATABASE_URL','W9_SIGNING_KEY'].includes(k))),encoding:'utf8',timeout:90000,stdio:['ignore','pipe','pipe']}));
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
  let chave;
  if(process.env.W9_PG_BROWSER==='1'){
   chave=browser('antes',primeiro.url);
   const admin=new URL(dsn);admin.username=process.env.PGUSER;admin.password=process.env.PGPASSWORD;
   const resultado=JSON.parse(execFileSync(process.execPath,['src/vincular-chave.js','demo','a2',chave.spki,chave.fingerprint],{
    env:{...env,W9_DATABASE_URL:admin.href},encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000}));
   assert.equal(resultado.fingerprint,chave.fingerprint);
  }
  const mortos=Number(pg('-c',`WITH alvos AS MATERIALIZED (SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND usename='${papel}' AND pid<>pg_backend_pid() AND backend_type='client backend' AND application_name='w9-avaliacao-demo') SELECT count(*) FROM alvos WHERE pg_terminate_backend(pid)`));
  assert.ok(mortos>=1,'O ensaio deve encerrar uma conexão real do runtime');
  await aguardar(e=>e.evento==='encerrado'&&e.pid===primeiro.pid);
  const segundo=await aguardar(e=>e.evento==='pronto'&&e.pid!==primeiro.pid);
  await aguardar(e=>e.evento==='saudavel'&&e.pid===segundo.pid);
  assert.ok(eventos.findIndex(e=>e.evento==='encerrado'&&e.pid===primeiro.pid)<
   eventos.findIndex(e=>e.evento==='iniciando'&&e.pid===segundo.pid));
  assert.equal(segundo.url,primeiro.url,'Reinício deve preservar a origem dos tablets');
  assert.equal((await listar(primeiro.url)).status,200);
  if(chave){
   const r=browser('depois',primeiro.url);assert.equal(r.fingerprint,chave.fingerprint);
   assert.match(r.id,/^[a-zA-Z0-9_-]+$/);
   assert.equal(pg('-c',`SELECT count(*) FROM w9_avaliacao.auditoria WHERE acao='enviar' AND alvo='${r.id}'`),'1');
   console.log('Chromium supervisor: mesma origem, rascunho cifrado, chave existente e envio idempotente preservados');
  }
  console.log('Supervisor PostgreSQL: conexão real encerrada, processo substituído após saída, sessão e leitura recuperadas sem dupla instância e na mesma origem');
  // Morte do supervisor: o filho deve encerrar pelo evento de desconexão IPC.
  const saiu=once(filho,'exit');filho.kill('SIGKILL');await saiu;
  let parou=false;
  for(let i=0;i<50;i++){
   parou=await new Promise(resolve=>{
    const socket=connect(porta,'127.0.0.1');
    socket.once('connect',()=>{socket.destroy();resolve(false);});
    socket.once('error',e=>{socket.destroy();resolve(e.code==='ECONNREFUSED');});
    socket.setTimeout(500,()=>{socket.destroy();resolve(false);});
   });
   if(parou)break;
   await esperar(200);
  }
  assert.ok(parou,'Filho permaneceu atendendo após morte do supervisor');
  console.log('Supervisor PostgreSQL: filho deixou de atender após perda do supervisor');
 }finally{
  if(filho.exitCode===null&&filho.signalCode===null){
   const saida=once(filho,'exit');
   filho.kill('SIGTERM');
   const force=setTimeout(()=>filho.kill('SIGKILL'),15000);
   try{await saida;}finally{clearTimeout(force);}
  }
  linhas.close();rmSync(perfil,{recursive:true,force:true});
 }
}
