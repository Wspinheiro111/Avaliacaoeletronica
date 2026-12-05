import {verificarProvaSnapshot} from './assinatura-individual.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export const sha256 = payload => createHash('sha256').update(payload).digest('hex');
export const equalHex = (a,b) => typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
export function chaveRegistro(secret){if(typeof secret!=='string'||secret.length<32)throw Error('Defina chave de autenticação de registros com pelo menos 32 caracteres');return payload=>createHmac('sha256',secret).update(payload).digest('hex');}
// Mantém o protocolo e as assinaturas históricas v1, sem recalcular notas.
export function verificarFicha(s,p,record,mac){
 if(!record)return {estado:p?.status==='enviada'?'legado_sem_snapshot':'nao_enviada'};
 try{const snap=JSON.parse(record.payload),h=snap.cabecalho;
  if(!s||!p||p.status!=='enviada'||!verificarProvaSnapshot(snap)||snap.esquema!==1||h.id!==s.id||h.evento_id!==s.evento_id||h.usuario_id!==s.usuario_id||h.grupo_id!==s.grupo_id||h.regulamento_id!==s.regulamento_id||h.danca_id!==s.danca_id||h.quesito!==s.quesito||snap.versao!==p.versao||snap.status!==p.status||snap.em!==p.assinado_em||snap.nota!==p.nota||JSON.stringify(snap.dados)!==p.dados||!equalHex(record.hash,sha256(record.payload))||!equalHex(record.assinatura,mac(record.payload))||!equalHex(p.assinatura,record.assinatura))return {estado:'invalido'};
  return {estado:'verificado',hash:record.hash,snapshot:snap};
 }catch{return {estado:'invalido'};}
}
