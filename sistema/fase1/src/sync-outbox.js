// Diário transacional existente como outbox imutável: sem cópia posterior que possa perder um COMMIT.
// Somente registros de domínio; autenticação, tokens, hashes de PIN e segredos ficam no servidor local.
import {transaction} from './fase1-db.js';
import {sha256,equalHex,chaveRegistro,verificarFicha} from './seguranca-registros.js';
import {verificarProvaSnapshot,vinculoSnapshotValido} from './assinatura-individual.js';
export const ZERO='0'.repeat(64);
// D6: ações da fase 2 (telas 08, 09 e 16) entram como eventos SOMENTE de auditoria: o `depois` já traz hashes e ids dos
// registros imutáveis f2_*, então a fase 1 não lê tabelas da fase 2 (sem acoplamento de schema) e `registro` é null.
export const TIPOS_FASE2=Object.freeze(['f2_configurar_evento','f2_revisao_comentar','f2_revisao_manter','f2_revisao_devolver','f2_revisao_retirar_devolucao','f2_liberar_quesito','f2_tablado_iniciar','f2_tablado_encerrar','f2_tablado_cancelar','f2_tpo_decidir','f2_reabrir_ficha','f2_reassinar_ficha']);
export const TIPOS=Object.freeze(['provisionar_demo','preparacao_grupo','fechar_manifesto','salvar','enviar','classificacao_demo','vincular_chave_local','revogar_chave_local','recuperar_chave_local','exigir_assinatura_local',...TIPOS_FASE2]);
const filtros=TIPOS.map(()=>'?').join(',');
const fail=m=>{throw Object.assign(Error(m),{code:'W9_SYNC_INTEGRIDADE'});};
const check=(ok,m)=>{if(!ok)fail(m);};
const id=x=>typeof x==='string'&&x.length>0&&x.length<=160&&!/[\x00-\x1f\x7f]/.test(x);
const inteiro=x=>Number.isSafeInteger(x)&&x>0;
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const data=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x;
const canonical=x=>Array.isArray(x)?x.map(canonical):obj(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const serial=x=>JSON.stringify(canonical(x));
const get=(db,s,...a)=>db.prepare(s).get(...a);
export function identidade(x){check(obj(x)&&id(x.org)&&id(x.evento)&&inteiro(x.epoca),'Identidade de autoridade inválida');return {org:x.org,evento:x.evento,epoca:x.epoca};}
export const cursorInicial=()=>({seq:0,auditId:0,hash:ZERO,hashOrigem:ZERO});
function checkCursor(c){
 check(obj(c)&&Number.isSafeInteger(c.seq)&&c.seq>=0&&Number.isSafeInteger(c.auditId)&&c.auditId>=0&&hex(c.hash)&&hex(c.hashOrigem)&&
  (c.seq===0?c.auditId===0&&c.hash===ZERO&&c.hashOrigem===ZERO:c.auditId>0&&c.hash!==ZERO&&c.hashOrigem!==ZERO),'Cursor inválido');
}
const auditHash=a=>sha256(serial([a.id,a.evento_id,a.usuario_id,a.acao,a.alvo,a.antes,a.depois,a.em]));
function registro(db,a,mac){
 const d=JSON.parse(a.depois),antes=a.antes===null?null:JSON.parse(a.antes);
 check(obj(d),'Log de domínio sem conteúdo');
 if(a.acao==='salvar'||a.acao==='enviar'){
  const s=get(db,'SELECT * FROM escala WHERE id=? AND evento_id=?',a.alvo,a.evento_id);
  check(s&&s.usuario_id===a.usuario_id&&inteiro(d.versao)&&d.versao===(antes?.versao??0)+1&&obj(d.dados),'Log de avaliação incompatível');
  if(a.acao==='salvar'){
   check(d.status==='rascunho'&&d.assinatura===null&&d.assinado_em===null&&d.payload===null,'Log de rascunho incompatível');
   return {versao:d.versao,regulamento:s.regulamento_id,registro:null};
  }
  const p=get(db,'SELECT * FROM planilha WHERE escala_id=?',s.id),r=get(db,'SELECT * FROM registro_enviado WHERE escala_id=?',s.id);
  const v=verificarFicha(s,p,r,mac);
  check(v.estado==='verificado'&&vinculoSnapshotValido(db,v.snapshot)&&d.payload===r.payload&&d.assinatura===r.assinatura&&d.versao===p.versao&&d.nota===p.nota&&JSON.stringify(d.dados)===p.dados,'Envio sem prova íntegra e log correspondente');
  return {versao:d.versao,regulamento:s.regulamento_id,registro:{payload:r.payload,hash:r.hash,assinatura:r.assinatura}};
 }
 if(a.acao==='fechar_manifesto'){
  const r=get(db,'SELECT manifesto,hash FROM apresentacao_manifesto WHERE id=? AND evento_id=?',a.alvo,a.evento_id);
  check(r&&equalHex(r.hash,sha256(r.manifesto))&&d.hash===r.hash&&JSON.stringify(d.manifest)===r.manifesto,'Manifesto sem prova íntegra');
  const m=JSON.parse(r.manifesto);check(m.evento_id===a.evento_id&&m.id===a.alvo,'Manifesto fora do evento');
  return {versao:null,regulamento:m.regulamento_id,registro:{payload:r.manifesto,hash:r.hash,assinatura:null}};
 }
 if(a.acao==='classificacao_demo'){
  const r=get(db,'SELECT payload,hash,assinatura FROM classificacao_demo WHERE id=? AND evento_id=?',a.alvo,a.evento_id);
  check(r&&equalHex(r.hash,sha256(r.payload))&&equalHex(r.assinatura,mac(r.payload))&&d.hash===r.hash,'Classificação sem prova íntegra');
  const s=JSON.parse(r.payload);check(s.evento_id===a.evento_id&&s.id===a.alvo&&s.usuario_id===a.usuario_id&&s.homologavel===false,'Classificação fora do evento ou indevidamente oficial');
  return {versao:null,regulamento:null,registro:{payload:r.payload,hash:r.hash,assinatura:r.assinatura}};
 }
 // A chave pública é necessária para reconstruir vínculos; não exportar credencial de login.
 if(a.acao==='vincular_chave_local'||a.acao==='recuperar_chave_local'){
  const q=a.acao==='vincular_chave_local'?'SELECT spki,fingerprint,cadastrada_em AS em FROM chave_avaliador WHERE usuario_id=? AND evento_id=? AND fingerprint=?':'SELECT spki,fingerprint,em FROM ciclo_chave_avaliador WHERE usuario_id=? AND evento_id=? AND fingerprint=?';
  const r=get(db,q,a.alvo,a.evento_id,d.fingerprint);check(r&&r.em===d.em,'Vínculo público sem log correspondente');
  return {versao:null,regulamento:null,registro:{payload:serial(r),hash:sha256(serial(r)),assinatura:null}};
 }
 return {versao:null,regulamento:null,registro:null};
}
export function lerProximoEvento(db,scope,cursor,secret){
 const i=identidade(scope);checkCursor(cursor);const mac=chaveRegistro(secret);
 return transaction(db,()=>{
  const ev=get(db,'SELECT e.id,e.org_id,e.regulamento_id,r.versao FROM evento e JOIN regulamento r ON r.id=e.regulamento_id AND r.org_id=e.org_id WHERE e.id=? AND e.org_id=?',i.evento,i.org);
  check(ev&&id(ev.regulamento_id)&&id(ev.versao),'Evento ou organização fora da autoridade');
  if(cursor.seq){
   const a=get(db,'SELECT * FROM auditoria WHERE evento_id=? AND id=?',i.evento,cursor.auditId);
   const count=get(db,'SELECT COUNT(*) AS n FROM auditoria WHERE evento_id=? AND id<=? AND acao IN ('+filtros+')',i.evento,cursor.auditId,...TIPOS).n;
   check(a&&TIPOS.includes(a.acao)&&count===cursor.seq&&auditHash(a)===cursor.hashOrigem,'Origem restaurada ou divergente; reconciliação obrigatória');
  }
  const a=get(db,'SELECT * FROM auditoria WHERE evento_id=? AND id>? AND acao IN ('+filtros+') ORDER BY id LIMIT 1',i.evento,cursor.auditId,...TIPOS);
  if(!a)return null;
  const r=registro(db,a,mac);check(r.regulamento===null||r.regulamento===ev.regulamento_id,'Regulamento diverge da autoridade');
  if(a.acao==='provisionar_demo'){const d=JSON.parse(a.depois);check(d.org_id===i.org&&d.regulamento_id===ev.regulamento_id&&d.versao===ev.versao,'Provisionamento fora da autoridade');}
  const e={esquema:1,...i,seq:cursor.seq+1,auditId:a.id,anterior:cursor.hash,hashOrigem:auditHash(a),tipo:a.acao,alvo:a.alvo,ator:a.usuario_id,em:a.em,regulamento:ev.regulamento_id,versaoRegulamento:ev.versao,versao:r.versao,antes:a.antes,depois:a.depois,registro:r.registro};
  const corpo=serial(e),hash=sha256(corpo);validarEnvelope({corpo,hash});return {corpo,hash};
 },{leitura:true});
}
export function validarEnvelope(envelope){
 check(obj(envelope)&&typeof envelope.corpo==='string'&&Buffer.byteLength(envelope.corpo)<=8*1024*1024&&hex(envelope.hash)&&equalHex(envelope.hash,sha256(envelope.corpo)),'Hash do evento inválido');
 let e;try{e=JSON.parse(envelope.corpo);}catch{fail('JSON inválido');}
 check(obj(e)&&Object.keys(e).length===18&&serial(e)===envelope.corpo&&e.esquema===1,'Representação canônica inválida');
 identidade(e);
 check(inteiro(e.seq)&&inteiro(e.auditId)&&hex(e.anterior)&&hex(e.hashOrigem)&&TIPOS.includes(e.tipo)&&id(e.alvo)&&id(e.ator)&&data(e.em)&&id(e.regulamento)&&id(e.versaoRegulamento)&&
  (e.antes===null||typeof e.antes==='string')&&typeof e.depois==='string','Metadados de sincronização inválidos');
 let d;try{d=JSON.parse(e.depois);if(e.antes!==null)JSON.parse(e.antes);}catch{fail('Log inválido');}
 check(obj(d)&&e.hashOrigem===sha256(serial([e.auditId,e.evento,e.ator,e.tipo,e.alvo,e.antes,e.depois,e.em])),'Log ou hash de origem inválido');
 const nota=e.tipo==='salvar'||e.tipo==='enviar';
 check(nota?inteiro(e.versao)&&d.versao===e.versao:e.versao===null,'Versão de agregado incompatível');
 const comRegistro=['enviar','fechar_manifesto','classificacao_demo','vincular_chave_local','recuperar_chave_local'].includes(e.tipo);
 if(comRegistro){
  const r=e.registro;check(obj(r)&&Object.keys(r).length===3&&typeof r.payload==='string'&&hex(r.hash)&&equalHex(r.hash,sha256(r.payload)),'Registro associado inválido');
  let s;try{s=JSON.parse(r.payload);}catch{fail('Registro associado inválido');}
  if(e.tipo==='enviar')check(hex(r.assinatura)&&r.assinatura===d.assinatura&&d.payload===r.payload&&s.esquema===1&&s.status==='enviada'&&s.versao===e.versao&&s.cabecalho?.id===e.alvo&&s.cabecalho.evento_id===e.evento&&s.cabecalho.regulamento_id===e.regulamento&&s.cabecalho.usuario_id===e.ator&&d.status==='enviada'&&s.nota===d.nota&&serial(s.dados)===serial(d.dados)&&verificarProvaSnapshot(s),'Assinatura ou vínculo da avaliação inválido');
  if(e.tipo==='fechar_manifesto')check(r.assinatura===null&&s.id===e.alvo&&s.evento_id===e.evento&&s.regulamento_id===e.regulamento&&r.hash===d.hash,'Manifesto incompatível');
  if(e.tipo==='classificacao_demo')check(hex(r.assinatura)&&s.id===e.alvo&&s.evento_id===e.evento&&s.usuario_id===e.ator&&s.homologavel===false&&r.hash===d.hash,'Classificação incompatível');
  if(e.tipo.endsWith('_chave_local')||e.tipo==='vincular_chave_local')check(r.assinatura===null&&s.fingerprint===d.fingerprint&&typeof s.spki==='string','Vínculo público incompatível');
 }else check(e.registro===null,'Registro inesperado');
 if(e.tipo==='salvar')check(d.status==='rascunho'&&d.payload===null&&d.assinatura===null&&d.assinado_em===null&&obj(d.dados),'Rascunho incompatível');
 return e;
}
export const cursorDoEnvelope=envelope=>{const e=validarEnvelope(envelope);return {seq:e.seq,auditId:e.auditId,hash:envelope.hash,hashOrigem:e.hashOrigem};};
