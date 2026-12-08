// Validação semântica independente sobre o prefixo central já confirmado.
import {chavePublica,hashChave,verificarProvaSnapshot} from './assinatura-individual.js';
const tipos=['vincular_chave_local','revogar_chave_local','recuperar_chave_local'];
const data=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function lerChave(e){
 try{
  const d=JSON.parse(e.depois),r=JSON.parse(e.registro.payload);
  if(!data(d.em)||r.em!==d.em||!hex(d.fingerprint)||r.fingerprint!==d.fingerprint||hashChave(r.spki)!==r.fingerprint)return null;
  chavePublica(r.spki);
  return {spki:r.spki,fingerprint:r.fingerprint,em:r.em,revogada:false};
 }catch{return null;}
}
function transicao(estado,e){
 if(e.alvo!==e.ator)return null;
 const d=JSON.parse(e.depois),a=e.antes===null?null:JSON.parse(e.antes);
 if(!data(d.em)||!hex(d.fingerprint)||estado&&d.em<=estado.em)return null;
 if(e.tipo==='vincular_chave_local')return estado||a!==null?null:lerChave(e);
 if(!estado||a?.fingerprint!==estado.fingerprint)return null;
 if(e.tipo==='revogar_chave_local')return !estado.revogada&&a.estado==='ativa'&&d.fingerprint===estado.fingerprint?{...estado,em:d.em,revogada:true}:null;
 if(e.tipo==='recuperar_chave_local')return estado.revogada&&a.estado==='revogada'&&d.fingerprint!==estado.fingerprint?lerChave(e):null;
 return null;
}
// O lock da autoridade em ingerir serializa a leitura do histórico e a gravação.
export async function validarAssinaturaCentral(client,e){
 if(!tipos.includes(e.tipo)&&e.tipo!=='enviar'&&e.tipo!=='exigir_assinatura_local')return true;
 const key=[e.org,e.evento];
 if(e.tipo==='exigir_assinatura_local'){
  const d=JSON.parse(e.depois);
  if(e.alvo!==e.evento||!data(d.em)||e.antes!==null)return false;
  const {rows}=await client.query("SELECT 1 FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND tipo IN ('enviar','exigir_assinatura_local') LIMIT 1",key);
  return !rows.length;
 }
 const {rows}=await client.query("SELECT corpo FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND alvo=$3 AND tipo IN ('vincular_chave_local','revogar_chave_local','recuperar_chave_local') ORDER BY epoca,seq",[...key,e.ator]);
 let estado=null;const usados=new Set();
 for(const row of rows){
  const h=JSON.parse(row.corpo);estado=transicao(estado,h);
  if(!estado)return false;
  if(h.tipo!=='revogar_chave_local'){if(usados.has(estado.fingerprint))return false;usados.add(estado.fingerprint);}
 }
 if(tipos.includes(e.tipo)){
  const next=transicao(estado,e);
  if(!next)return false;
  if(e.tipo==='revogar_chave_local')return true;
  if(usados.has(next.fingerprint))return false;
  const {rows:reuso}=await client.query("SELECT 1 FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND tipo IN ('vincular_chave_local','recuperar_chave_local') AND (corpo::jsonb->'registro'->>'payload')::jsonb->>'fingerprint'=$3 LIMIT 1",[...key,next.fingerprint]);
  return !reuso.length;
 }
 const s=JSON.parse(e.registro.payload),p=s.assinatura_individual;
 if(!data(s.em)||!verificarProvaSnapshot(s))return false;
 const {rows:politica}=await client.query("SELECT 1 FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND tipo='exigir_assinatura_local' LIMIT 1",key);
 if(!p)return !politica.length&&!estado;
 return !!estado&&!estado.revogada&&s.em>=estado.em&&p.spki===estado.spki&&p.fingerprint===estado.fingerprint;
}
