// Operador local. Sem servidor HTTP adicional, sem Supabase Auth ou chave no navegador.
// Execução explícita, limitada e exclusivamente de demonstração até homologação.
import {openConfiguredDb} from '../src/fase1-db.js';
import {abrirCursor,reconstruirCursor,sincronizarUm} from '../src/sync-cursor.js';
import {identidade,TIPOS} from '../src/sync-outbox.js';
import {setTimeout as esperar} from 'node:timers/promises';
import {reconciliarPrefixo} from '../src/sync-reconciliacao.js';
import {ingerir} from '../src/sync-central.js';
import {conferirCentral,exigirCentral} from '../src/sync-contrato-central.js';
import {verificarPapelCentral} from '../src/sync-privilegios.js';
const env=process.env;
const CENTRAL=['central_desatualizada','central_fora_do_contrato'];
let source,cursor;
const fail=m=>{throw Error(m);};
const MIGRAR='Central desatualizada: aplique sql/sync-central-migracao-f2.sql no central. Nada se perde; a fila continua do mesmo ponto.';
const CONTRATO='Central fora do contrato: as regras de w9_sync.evento não são as de sql/sync-central.sql. Compare as restrições listadas e corrija o central; se a diferença for só na lista de tipos, sql/sync-central-migracao-f2.sql a refaz. Nada se perde; a fila continua do mesmo ponto.';
const avisar=c=>{if(c.restricoes.length)console.error(CONTRATO+' Restrições: '+c.restricoes.join('; '));else if(c.tipos.length)console.error(MIGRAR);};
function urlCentral(value){
 let u;try{u=new URL(value);}catch{fail('URL central inválida');}
 if(!['postgresql:','postgres:'].includes(u.protocol)||!u.hostname||!u.username||!u.password||!u.pathname.slice(1)||u.hash||
  u.searchParams.get('sslmode')!=='verify-full'||[...u.searchParams.keys()].length!==1)fail('Central exige credencial dedicada e sslmode=verify-full');
 if(['localhost','127.0.0.1','[::1]'].includes(u.hostname))fail('Central remota obrigatória no CLI de demonstração');
 u.search='';return u.href;
}
try{
 if(env.W9_SYNC_DEMO!=='1'||env.W9_DB_BACKEND!=='postgresql'||env.W9_PG_DEMO!=='1')fail('Sincronização experimental: exige W9_SYNC_DEMO=1, PostgreSQL local de demonstração');
 const acao=process.argv[2];if(!['iniciar','drenar','acompanhar','reconciliar','reconstruir'].includes(acao)||process.argv.length!==3)fail('Uso: node scripts/sincronizar-local.mjs iniciar|drenar|acompanhar|reconciliar|reconstruir');
 if(!/^[1-9]\d*$/.test(env.W9_SYNC_EPOCA??''))fail('Época explícita obrigatória');
 const scope=identidade({org:env.W9_SYNC_ORG,evento:env.W9_SYNC_EVENTO,epoca:Number(env.W9_SYNC_EPOCA)});
 const local=new URL(env.W9_DATABASE_URL);
 if(!['localhost','127.0.0.1','[::1]'].includes(local.hostname))fail('Autoridade PostgreSQL deve estar no servidor local');
 const central=urlCentral(env.W9_SYNC_CENTRAL_URL);
 const secret=env.W9_SIGNING_KEY;
 if(typeof secret!=='string'||secret.length<32)fail('Chave de integridade local ausente');
 // Não propagar credencial central ao worker do banco de origem.
 delete env.W9_SYNC_CENTRAL_URL;
 source=openConfiguredDb();
 const {default:pg}=await import('pg');
 const connect=async()=>{const c=new pg.Client({connectionString:central,ssl:{rejectUnauthorized:true},connectionTimeoutMillis:5000,statement_timeout:10000,query_timeout:15000,lock_timeout:3000,application_name:'w9-sync-demonstracao'});try{await c.connect();await verificarPapelCentral(c);return c;}catch(e){await c.end().catch(()=>{});throw e;}};
 if(acao==='iniciar'){
  // Impede criar checkpoint novo sobre origem/autoridade já em uso ou incompatível.
  const c=await connect();
  try{
   await exigirCentral(c);
   const {rows:[a]}=await c.query('SELECT epoca,seq,ativa,bloqueada,regulamento,versao_regulamento FROM w9_sync.autoridade WHERE org=$1 AND evento=$2 AND papel=current_user',[scope.org,scope.evento]);
   const e=source.prepare('SELECT e.regulamento_id,r.versao FROM evento e JOIN regulamento r ON r.id=e.regulamento_id AND r.org_id=e.org_id WHERE e.id=? AND e.org_id=?').get(scope.evento,scope.org);
   if(!e||!a||!a.ativa||a.bloqueada||Number(a.epoca)!==scope.epoca||Number(a.seq)!==0||a.regulamento!==e.regulamento_id||a.versao_regulamento!==e.versao)fail('Autoridade inicial ou regulamento incompatível; reconciliação obrigatória');
   cursor=abrirCursor(env.W9_SYNC_CURSOR,scope,{criar:true});
   console.log(JSON.stringify({estado:'cursor_inicializado',epoca:scope.epoca}));
  }finally{await c.end();}
 }else if(acao==='drenar'||acao==='acompanhar'){
  cursor=abrirCursor(env.W9_SYNC_CURSOR,scope);
  let parar=false,ultimoAck=null,c=null,central={restricoes:[],tipos:[]};
  const stop=()=>{parar=true;};
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
  const fechar=async()=>{const old=c;c=null;if(old)await old.end().catch(()=>{});};
  // A cada conexão confere o contrato do central e se ele aceita todos os tipos deste servidor. Avisa uma vez por mudança, mesmo antes
  // de o tipo novo entrar na fila.
  const conectar=async()=>{c=await connect();const antes=JSON.stringify(central);central=await conferirCentral(c);if(JSON.stringify(central)!==antes)avisar(central);};
  const backlog=()=>source.prepare('SELECT count(*) AS n FROM auditoria WHERE evento_id=? AND id>? AND acao IN ('+TIPOS.map(()=>'?').join(',')+')').get(scope.evento,cursor.estado().cursor.auditId,...TIPOS).n;
  try{
   if(!cursor.estado().bloqueio)try{await conectar();}catch{await fechar();}
   do{
    // Reinício de processo não libera uma quarentena já persistida.
    const inicial=cursor.estado();
    if(inicial.bloqueio){console.log(JSON.stringify({estado:'quarentena',confirmados:0,backlog:backlog(),ultimoAck,...inicial}));process.exitCode=2;break;}
    let confirmados=0,resultado;
    for(let k=0;k<100&&!parar;k++){
     resultado=await sincronizarUm({source,cursor,secret,ingestao:async e=>{
      try{if(!c)await conectar();return await ingerir(c,e);}catch(err){await fechar();throw err;}
     }});
     if(resultado.estado!=='confirmado')break;
     confirmados++;ultimoAck=new Date().toISOString();
    }
    await fechar();
    const estado=cursor.estado();
    console.log(JSON.stringify({estado:resultado?.estado??'parando',confirmados,backlog:backlog(),ultimoAck,...(central.restricoes.length?{restricoesForaDoContrato:central.restricoes}:central.tipos.length?{tiposAusentesNoCentral:central.tipos}:{}),...estado}));
    if(resultado?.estado==='quarentena'||estado.bloqueio){process.exitCode=2;break;}
    if(acao==='drenar'){if(['retry',...CENTRAL].includes(resultado?.estado))process.exitCode=2;break;}
    if(!parar)await esperar(CENTRAL.includes(resultado?.estado)?5000:Math.max(1000,Math.min(5000,estado.proxima-Date.now())));
   }while(!parar);
  }finally{await fechar();process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);}
 }else{
  const c=await connect();
  try{
   if(acao==='reconstruir'){
    if(env.W9_SYNC_RECONSTRUCAO_AUTORIZADA!=='1')fail('Reconstrução exige autorização operacional explícita e novo arquivo');
    cursor=await reconstruirCursor(env.W9_SYNC_CURSOR,scope,source,secret,c);
    console.log(JSON.stringify({estado:'checkpoint_reconstruido',...cursor.estado()}));
   }else{
    const r=await reconciliarPrefixo(c,source,scope,secret);
    console.log(JSON.stringify({estado:'prefixo_conferido',total:r.total,hash:r.cursor.hash,pendenciasLocais:r.pendenciasLocais,ativa:r.ativa,bloqueada:r.bloqueada}));
   }
  }finally{await c.end();}
 }
}catch(e){
 // Erros de driver podem conter DSN, SQL ou dados pessoais. Não imprimir stack/mensagem.
 if(['W9_SYNC_CENTRAL_DESATUALIZADA','W9_SYNC_CENTRAL_FORA_DO_CONTRATO'].includes(e.code))avisar({restricoes:e.restricoes??[],tipos:e.tipos??[]});
 console.error('Sincronização não concluída; preserve o cursor e faça reconciliação. Código: '+(typeof e.code==='string'&&/^W9_[A-Z0-9_]+$/.test(e.code)?e.code:'W9_SYNC_OPERACAO'));
 process.exitCode=1;
}finally{cursor?.close();source?.close();}
