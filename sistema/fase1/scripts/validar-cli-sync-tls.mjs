// Ensaio do entrypoint real, somente runner CI e dois bancos descartáveis.
// Um proxy TCP local interrompe o transporte TLS sem terminar/forjar TLS.
import assert from 'node:assert/strict';
import {createServer,connect} from 'node:net';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {pg,bancoDescartavel,papelRuntime} from './postgres-fixture.mjs';
import {openDb,seedDemo,audit,transaction} from '../src/fase1-db.js';
import {openPostgres} from '../src/postgres-db.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {catalogoSintetico} from './catalogo-sintetico.mjs';
const exec=promisify(execFile);
const dbname='w9_test_cli_source';
const org='org-demo',evento='demo';
const root=fileURLToPath(new URL('../',import.meta.url));
export async function validarCliSyncTls(roles){
 bancoDescartavel();
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(process.env.PGDATABASE,'w9_test_central17');
 const dir=mkdtempSync(join(tmpdir(),'w9-cli-sync-')),secret=randomBytes(32).toString('hex'),cursor=join(dir,'cursor.sqlite');
 const centralRole=papelRuntime();roles.push(centralRole);
 // A origem é um serviço PostgreSQL 16 separado, nunca o cluster central 17.
 const local=fn=>{const port=process.env.PGPORT,banco=process.env.PGDATABASE;try{process.env.PGPORT='5433';process.env.PGDATABASE=dbname;return fn();}finally{process.env.PGPORT=port;process.env.PGDATABASE=banco;}};
 let sourceRole,sourceDsn,db,child,online=true,server;
 const sockets=new Set();
 const fechar=()=>{for(const s of sockets)s.destroy();};
 const track=s=>{sockets.add(s);s.on('error',()=>{});s.once('close',()=>sockets.delete(s));};
 try{
  local(()=>{bancoDescartavel();assert.equal(pg('-c',"SELECT current_setting('server_version_num')::int/10000"),'16');assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_avaliacao'"),'0');sourceRole=papelRuntime();sourceDsn=sourceRole.dsn().href;});
  const sqlite=join(dir,'origem.sqlite'),dump=join(dir,'origem.sql');
  db=openDb(sqlite);seedDemo(db,catalogoSintetico(),['123456','234567','345678']);
  // Registros sintéticos de transporte, não simulam julgamento real.
  transaction(db,()=>{for(let i=0;i<105;i++)audit(db,{id:'coord',evento_id:evento},'preparacao_grupo','cli-fixture-'+i,null,{id:'cli-fixture-'+i});});
  db.close();db=null;exportarPostgres(sqlite,dump,secret);
  local(()=>{pg('-f',dump);sourceRole.grants();});
  db=openPostgres(sourceDsn);db.close();db=null;
  pg('-v','sync_role='+centralRole.user,'-f',join(root,'sql/sync-central-permissoes.sql'));
  pg('-c',"INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('org-demo','demo',1,'"+centralRole.user+"','reg-demo','2026-demo')");
  server=createServer(socket=>{
   track(socket);
   if(!online){socket.destroy();return;}
   const upstream=connect({host:'127.0.0.1',port:Number(process.env.PGPORT)});
   track(upstream);socket.on('close',()=>upstream.destroy());upstream.on('close',()=>socket.destroy());
   socket.pipe(upstream).pipe(socket);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const dsn=centralRole.dsn();dsn.hostname='w9-ci-central.test';dsn.port=String(server.address().port);dsn.search='?sslmode=verify-full';
  const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)&&!['DATABASE_URL','W9_DB','W9_MODO'].includes(k))),NODE_EXTRA_CA_CERTS:process.env.W9_TEST_TLS_CA,W9_SYNC_DEMO:'1',W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:sourceDsn,W9_SIGNING_KEY:secret,W9_SYNC_ORG:org,W9_SYNC_EVENTO:evento,W9_SYNC_EPOCA:'1',W9_SYNC_CURSOR:cursor,W9_SYNC_CENTRAL_URL:dsn.href};
  const args=acao=>[join(root,'scripts/sincronizar-local.mjs'),acao];
  const cli=async(acao,expected=0)=>{
   let code=0,stdout='',diagnostico='';
   try{({stdout}=await exec(process.execPath,args(acao),{env,timeout:45000,encoding:'utf8'}));}
   catch(e){code=e.code;stdout=e.stdout??'';diagnostico=String(e.stderr??'').match(/Código: (W9_[A-Z0-9_]+)/)?.[1]??'sem código W9';}
   assert.equal(code,expected,'Código do CLI '+acao+' — '+diagnostico);
   return stdout.trim().split('\n').filter(Boolean).map(JSON.parse);
  };
  assert.equal((await cli('iniciar'))[0].estado,'cursor_inicializado');
  online=false;fechar();
  const inicio=Date.now();let retry=false,lote=false,zerou=false;
  child=spawn(process.execPath,args('acompanhar'),{env,stdio:['ignore','pipe','ignore']});
  const linhas=createInterface({input:child.stdout});
  const timer=setTimeout(()=>child?.kill('SIGKILL'),120000);
  try{
   const terminou=once(child,'close');
   for await(const linha of linhas){
    const log=JSON.parse(linha);
    if(log.estado==='retry'){assert.equal(log.backlog,105);assert.equal(log.cursor.seq,0);assert.equal(log.pendente,true);retry=true;online=true;}
    if(log.confirmados===100)lote=true;
    if(log.backlog===0&&log.cursor.seq===105){zerou=true;child.kill('SIGTERM');}
   }
   const [code,signal]=await terminou;assert.equal(code,0);assert.equal(signal,null);
  }finally{clearTimeout(timer);linhas.close();child=null;}
  assert.ok(retry&&lote&&zerou,'O CLI precisa recuperar rede e drenar mais de um lote');
  const rec=(await cli('reconciliar'))[0];assert.equal(rec.total,105);assert.equal(rec.pendenciasLocais,false);
  assert.equal((await cli('drenar'))[0].confirmados,0);
  console.log('CLI TLS: queda real de transporte, retry, 105 eventos em lotes, reconciliação e parada por SIGTERM; ms='+ (Date.now()-inicio));
  // Central com o CHECK do main da23173 (reauditoria do PR 24, P2-DA23-01), que não conhece f2_tpo_decidir.
  const tipos=readFileSync(join(root,'sql/sync-central.sql'),'utf8').match(/CHECK\(tipo IN \(([^)]*)\)\)/)[1].replace(",'f2_tpo_decidir'",'');
  const nome=pg('-c',"SELECT conname FROM pg_constraint WHERE conrelid='w9_sync.evento'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%provisionar_demo%'");
  pg('-c','ALTER TABLE w9_sync.evento DROP CONSTRAINT '+nome+', ADD CONSTRAINT '+nome+' CHECK(tipo IN ('+tipos+'))');
  const vazia=(await cli('drenar'))[0];assert.deepEqual([vazia.estado,vazia.tiposAusentesNoCentral],['sem_envio',['f2_tpo_decidir']],'o aviso vem antes do primeiro evento recusado');
  env.W9_SYNC_CURSOR=join(dir,'outro.sqlite');
  await assert.rejects(()=>cli('iniciar'),/W9_SYNC_CENTRAL_DESATUALIZADA/,'ativação nova é impedida');
  assert.equal(existsSync(env.W9_SYNC_CURSOR),false);env.W9_SYNC_CURSOR=cursor;
  db=openPostgres(sourceDsn);
  transaction(db,()=>audit(db,{id:'coord',evento_id:evento},'f2_tpo_decidir','ap-ficticia',null,{decisao:'confirmar',sugerido:2}));
  db.close();db=null;
  for(let i=0;i<2;i++){const log=(await cli('drenar',2))[0];assert.deepEqual([log.estado,log.cursor.seq,log.pendente,log.backlog,log.bloqueio,log.tentativas,log.tiposAusentesNoCentral],['central_desatualizada',105,true,1,null,0,['f2_tpo_decidir']]);}
  pg('-f',join(root,'sql/sync-central-migracao-f2.sql'));
  const seguiu=(await cli('drenar'))[0];assert.deepEqual([seguiu.confirmados,seguiu.cursor.seq,seguiu.backlog,seguiu.tiposAusentesNoCentral],[1,106,0,undefined]);
  console.log('CLI TLS: central antigo avisado antes do uso, ativação nova impedida, fila parada com aviso próprio e retomada depois da migração');
  // Terceira rodada: a lista de tipos está certa, mas uma regra a mais barra parte deles. O contrato inteiro é conferido (PostgreSQL 17 aqui).
  pg('-c',"ALTER TABLE w9_sync.evento ADD CONSTRAINT so_antigos CHECK(tipo<>'f2_tpo_decidir') NOT VALID");
  db=openPostgres(sourceDsn);
  transaction(db,()=>audit(db,{id:'coord',evento_id:evento},'f2_tpo_decidir','ap-ficticia-2',null,{decisao:'confirmar',sugerido:1}));
  db.close();db=null;
  for(let i=0;i<2;i++){const log=(await cli('drenar',2))[0];assert.deepEqual([log.estado,log.cursor.seq,log.pendente,log.bloqueio,log.tentativas,log.restricoesForaDoContrato],['central_fora_do_contrato',106,true,null,0,['so_antigos']]);}
  env.W9_SYNC_CURSOR=join(dir,'outro.sqlite');
  await assert.rejects(()=>cli('iniciar'),/W9_SYNC_CENTRAL_FORA_DO_CONTRATO/,'ativação nova é impedida');
  env.W9_SYNC_CURSOR=cursor;
  pg('-c','ALTER TABLE w9_sync.evento DROP CONSTRAINT so_antigos');
  const corrigido=(await cli('drenar'))[0];assert.deepEqual([corrigido.confirmados,corrigido.cursor.seq,corrigido.restricoesForaDoContrato],[1,107,undefined]);
  console.log('CLI TLS: central fora do contrato avisado com a restrição que difere, sem gravar e sem quarentena; fila retomada depois da correção');
  db=openPostgres(sourceDsn);
  transaction(db,()=>audit(db,{id:'coord',evento_id:evento},'preparacao_grupo','cli-fixture-105',null,{id:'cli-fixture-105'}));
  db.close();db=null;
  pg('-c','CREATE POLICY cli_drift ON w9_sync.evento USING(true)');
  try{const log=(await cli('drenar',2))[0];assert.equal(log.bloqueio,'PRIVILEGIOS');assert.equal(log.cursor.seq,107);assert.equal(log.backlog,1);}
  finally{pg('-c','DROP POLICY cli_drift ON w9_sync.evento');}
  const bloqueado=(await cli('acompanhar',2))[0];assert.equal(bloqueado.estado,'quarentena');assert.equal(bloqueado.bloqueio,'PRIVILEGIOS');assert.equal(bloqueado.cursor.seq,107);
  assert.equal(pg('-c',"SELECT count(*) FROM w9_sync.evento WHERE org='org-demo' AND evento='demo'"),'107');
  console.log('CLI TLS: drift bloqueia checkpoint; reinício não libera fila; central preservada');
 }finally{
  child?.kill('SIGKILL');db?.close();fechar();if(server?.listening)await new Promise(r=>server.close(r));
  // O serviço de origem é descartado pelo runner; não executar DROP DATABASE.
  rmSync(dir,{recursive:true,force:true});
 }
}
