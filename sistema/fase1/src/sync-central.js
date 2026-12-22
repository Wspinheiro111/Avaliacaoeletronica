// Ingestão exclusiva servidor-servidor. A conexão pg deve pertencer a um LOGIN
// dedicado à organização/evento (RLS), não ao proprietário do schema.
import {validarEnvelope,TIPOS} from './sync-outbox.js';
import {verificarPapelCentral} from './sync-privilegios.js';
import {validarAssinaturaCentral} from './sync-assinatura-central.js';
const confirm=(e,hash,repeticao=false)=>({status:'confirmado',seq:e.seq,auditId:e.auditId,hash,repeticao});
const n=x=>{const v=Number(x);if(!Number.isSafeInteger(v)||v<0)throw Error('Cursor central fora da faixa');return v;};
async function verificarDurabilidade(client){
 const {rows:[r]}=await client.query("SELECT current_setting('synchronous_commit') AS sinc,current_setting('fsync') AS fsync,current_setting('full_page_writes') AS paginas,current_setting('session_replication_role') AS papel");
 if(!r||r.sinc!=='on'||r.fsync!=='on'||r.paginas!=='on'||r.papel!=='origin')throw Error('Durabilidade central não confirmada');
}
// O central só guarda os tipos do CHECK de w9_sync.evento. Sem sql/sync-central-migracao-f2.sql, um tipo novo seria recusado
// só na gravação e a fila pararia atrás dele. Aqui a falta é lida do próprio banco, antes de gravar.
export async function tiposAusentesNoCentral(client,tipos=TIPOS){
 const {rows}=await client.query("SELECT pg_get_constraintdef(k.oid) AS def FROM pg_constraint k WHERE k.conrelid='w9_sync.evento'::regclass AND k.contype='c' AND pg_get_constraintdef(k.oid) LIKE '%provisionar_demo%'");
 const aceitos=new Set(rows.length===1?[...rows[0].def.matchAll(/'([^']*)'/g)].map(m=>m[1]):[]);
 return tipos.filter(t=>!aceitos.has(t));
}
export async function exigirTiposCentral(client,tipos=TIPOS){
 const faltam=await tiposAusentesNoCentral(client,tipos);
 if(faltam.length)throw Object.assign(Error('Central sem a migração de tipos'),{code:'W9_SYNC_CENTRAL_DESATUALIZADA',tipos:faltam});
}
export async function ingerir(client,envelope){
 const e=validarEnvelope(envelope),key=[e.org,e.evento],ep=[...key,e.epoca];
 await client.query('BEGIN');
 try{
  await client.query("SET LOCAL synchronous_commit='on'");
  await verificarDurabilidade(client);
  await verificarPapelCentral(client);
  await exigirTiposCentral(client,[e.tipo]);
  const {rows:[a]}=await client.query('SELECT epoca,regulamento,versao_regulamento,ativa,bloqueada,seq,audit_id,hash FROM w9_sync.autoridade WHERE org=$1 AND evento=$2 AND papel=current_user FOR UPDATE',key);
  // Nenhuma informação sobre outro tenant; autoridade nunca é transferida automaticamente.
  if(!a||!a.ativa||n(a.epoca)!==e.epoca||a.regulamento!==e.regulamento||a.versao_regulamento!==e.versaoRegulamento){await client.query('ROLLBACK');return {status:'negado',codigo:'AUTORIDADE'};}
  const commit=async result=>{await verificarDurabilidade(client);const committed=await client.query('COMMIT');if(committed.command!=='COMMIT')throw Error('COMMIT central não confirmado');return result;};
  const conflito=async codigo=>{
   await client.query('INSERT INTO w9_sync.quarentena(org,evento,epoca,seq,hash,codigo) VALUES($1,$2,$3,$4,$5,$6)',[...ep,e.seq,envelope.hash,codigo]);
   await client.query('UPDATE w9_sync.autoridade SET bloqueada=true WHERE org=$1 AND evento=$2',key);
   return commit({status:'conflito',codigo});
  };
  const {rows:anteriores}=await client.query('SELECT seq,audit_id,hash,corpo FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND epoca=$3 AND (seq=$4 OR audit_id=$5)',[...ep,e.seq,e.auditId]);
  if(anteriores.length===1&&n(anteriores[0].seq)===e.seq&&n(anteriores[0].audit_id)===e.auditId&&anteriores[0].hash===envelope.hash&&anteriores[0].corpo===envelope.corpo)return await commit(confirm(e,envelope.hash,true));
  if(anteriores.length)return await conflito('CONFLITO');
  if(a.bloqueada){await client.query('ROLLBACK');return {status:'conflito',codigo:'CONFLITO'};}
  if(e.seq!==n(a.seq)+1||e.auditId<=n(a.audit_id)||e.anterior!==a.hash)return await conflito('LACUNA');
  if(!await validarAssinaturaCentral(client,e))return await conflito('CONFLITO');
  if(e.tipo==='salvar'||e.tipo==='enviar'){
   const {rows:[old]}=await client.query("SELECT tipo,versao FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND alvo=$3 AND tipo IN ('salvar','enviar') ORDER BY epoca DESC,seq DESC LIMIT 1",[...key,e.alvo]);
   if(old?.tipo==='enviar'||e.versao!==(old?n(old.versao):0)+1)return await conflito('VERSAO');
  }
  if(['fechar_manifesto','classificacao_demo','provisionar_demo','preparacao_grupo','vincular_chave_local','exigir_assinatura_local'].includes(e.tipo)){
   const {rowCount}=await client.query('SELECT 1 FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND tipo=$3 AND alvo=$4 LIMIT 1',[...key,e.tipo,e.alvo]);
   if(rowCount)return await conflito('CONFLITO');
  }
  await client.query('INSERT INTO w9_sync.evento(org,evento,epoca,seq,audit_id,hash,anterior,tipo,alvo,versao,corpo) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[...ep,e.seq,e.auditId,envelope.hash,e.anterior,e.tipo,e.alvo,e.versao,envelope.corpo]);
  const changed=await client.query('UPDATE w9_sync.autoridade SET seq=$3,audit_id=$4,hash=$5 WHERE org=$1 AND evento=$2',[...key,e.seq,e.auditId,envelope.hash]);
  if(changed.rowCount!==1)throw Error('Autoridade central alterada');
  // Somente após COMMIT remoto; falha/timeout no COMMIT não retorna ACK.
  return await commit(confirm(e,envelope.hash));
 }catch(err){
  try{await client.query('ROLLBACK');}catch{/* conexão comprometida: chamador deve descartá-la */}
  throw err;
 }
}
