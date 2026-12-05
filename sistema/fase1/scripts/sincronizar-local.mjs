// Operador local. Sem servidor HTTP adicional, sem Supabase Auth ou chave no navegador.
// Execução explícita, limitada e exclusivamente de demonstração até homologação.
import {openConfiguredDb} from '../src/fase1-db.js';
import {abrirCursor,sincronizarUm} from '../src/sync-cursor.js';
import {identidade,lerProximoEvento,cursorInicial,cursorDoEnvelope,validarEnvelope} from '../src/sync-outbox.js';
import {ingerir} from '../src/sync-central.js';
const env=process.env;
let source,cursor;
const fail=m=>{throw Error(m);};
function urlCentral(value){
 let u;try{u=new URL(value);}catch{fail('URL central inválida');}
 if(!['postgresql:','postgres:'].includes(u.protocol)||!u.hostname||!u.username||!u.password||!u.pathname.slice(1)||u.hash||
  u.searchParams.get('sslmode')!=='verify-full'||[...u.searchParams.keys()].length!==1)fail('Central exige credencial dedicada e sslmode=verify-full');
 if(['localhost','127.0.0.1','[::1]'].includes(u.hostname))fail('Central remota obrigatória no CLI de demonstração');
 u.search='';return u.href;
}
try{
 if(env.W9_SYNC_DEMO!=='1'||env.W9_DB_BACKEND!=='postgresql'||env.W9_PG_DEMO!=='1')fail('Sincronização experimental: exige W9_SYNC_DEMO=1, PostgreSQL local de demonstração');
 const acao=process.argv[2];if(!['iniciar','drenar','reconciliar'].includes(acao)||process.argv.length!==3)fail('Uso: node scripts/sincronizar-local.mjs iniciar|drenar|reconciliar');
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
 const connect=async()=>{const c=new pg.Client({connectionString:central,ssl:{rejectUnauthorized:true},connectionTimeoutMillis:5000,statement_timeout:10000,lock_timeout:3000,application_name:'w9-sync-demonstracao'});await c.connect();return c;};
 if(acao==='iniciar'){
  // Impede criar checkpoint novo sobre origem/autoridade já em uso ou incompatível.
  const c=await connect();
  try{
   const {rows:[a]}=await c.query('SELECT epoca,seq,ativa,bloqueada,regulamento,versao_regulamento FROM w9_sync.autoridade WHERE org=$1 AND evento=$2 AND papel=current_user',[scope.org,scope.evento]);
   const e=source.prepare('SELECT e.regulamento_id,r.versao FROM evento e JOIN regulamento r ON r.id=e.regulamento_id AND r.org_id=e.org_id WHERE e.id=? AND e.org_id=?').get(scope.evento,scope.org);
   if(!e||!a||!a.ativa||a.bloqueada||Number(a.epoca)!==scope.epoca||Number(a.seq)!==0||a.regulamento!==e.regulamento_id||a.versao_regulamento!==e.versao)fail('Autoridade inicial ou regulamento incompatível; reconciliação obrigatória');
   cursor=abrirCursor(env.W9_SYNC_CURSOR,scope,{criar:true});
   console.log(JSON.stringify({estado:'cursor_inicializado',epoca:scope.epoca}));
  }finally{await c.end();}
 }else if(acao==='drenar'){
  cursor=abrirCursor(env.W9_SYNC_CURSOR,scope);
  let confirmados=0,resultado;
  for(let k=0;k<100;k++){
   resultado=await sincronizarUm({source,cursor,secret,ingestao:async e=>{const c=await connect();try{return await ingerir(c,e);}finally{await c.end().catch(()=>{});}}});
   if(resultado.estado!=='confirmado')break;confirmados++;
  }
  console.log(JSON.stringify({estado:resultado?.estado,confirmados,...cursor.estado()}));
  if(['quarentena','retry'].includes(resultado?.estado))process.exitCode=2;
 }else{
  // Comparação somente leitura do prefixo confirmado, nunca destrava nem troca época.
  const c=await connect();let localCursor=cursorInicial(),total=0;
  try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[a]}=await c.query('SELECT epoca,seq,audit_id,hash,ativa,bloqueada FROM w9_sync.autoridade WHERE org=$1 AND evento=$2 AND papel=current_user',[scope.org,scope.evento]);
   if(!a||Number(a.epoca)!==scope.epoca)fail('Autoridade divergente');
   const esperado=Number(a.seq);if(!Number.isSafeInteger(esperado)||esperado<0||esperado>100000)fail('Reconciliação excede o limite deste CLI');
   while(total<esperado){
    const {rows}=await c.query('SELECT seq,audit_id,hash,corpo FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND epoca=$3 AND seq>$4 ORDER BY seq LIMIT 100',[scope.org,scope.evento,scope.epoca,total]);
    if(!rows.length)fail('Lacuna na réplica central');
    for(const r of rows){
     const localEvent=lerProximoEvento(source,scope,localCursor,secret);
     if(!localEvent||localEvent.hash!==r.hash||localEvent.corpo!==r.corpo||validarEnvelope(localEvent).seq!==Number(r.seq)||validarEnvelope(localEvent).auditId!==Number(r.audit_id))fail('Histórico central diverge da origem');
     localCursor=cursorDoEnvelope(localEvent);total++;
    }
   }
   if(total!==esperado||localCursor.auditId!==Number(a.audit_id)||localCursor.hash!==a.hash)fail('Cursor central diverge da cadeia de eventos');
   const faltam=lerProximoEvento(source,scope,localCursor,secret)!==null;
   await c.query('COMMIT');
   console.log(JSON.stringify({estado:'prefixo_conferido',total,hash:localCursor.hash,pendenciasLocais:faltam,ativa:a.ativa,bloqueada:a.bloqueada}));
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{await c.end();}
 }
}catch(e){
 // Erros de driver podem conter DSN, SQL ou dados pessoais. Não imprimir stack/mensagem.
 console.error('Sincronização não concluída; preserve o cursor e faça reconciliação. Código: '+(typeof e.code==='string'&&/^W9_[A-Z0-9_]+$/.test(e.code)?e.code:'W9_SYNC_OPERACAO'));
 process.exitCode=1;
}finally{cursor?.close();source?.close();}
