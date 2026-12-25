// Checkpoint privado e durável. A fila original é o diário W9, nunca apagado por ACK.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,openSync,closeSync} from 'node:fs';
import {identidade,cursorInicial,cursorDoEnvelope,validarEnvelope,lerProximoEvento} from './sync-outbox.js';
import {reconciliarPrefixo} from './sync-reconciliacao.js';
const fail=m=>{throw Object.assign(Error(m),{code:'W9_SYNC_CURSOR'});};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function abrirCursorInterno(path,scope,{criar=false,inicial=cursorInicial()}={}){
 if(typeof path!=='string'||!path||path===':memory:'||path.startsWith('file:')||path.includes('\0'))fail('Arquivo de cursor privado obrigatório');
 const i=identidade(scope),key=JSON.stringify(i);
 if(criar){if(existsSync(path))fail('Cursor existente não será sobrescrito');closeSync(openSync(path,'wx',0o600));}
 else if(!existsSync(path))fail('Cursor ausente; inicialização explícita ou reconciliação necessária');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  if(criar){
   db.exec('CREATE TABLE checkpoint(id INTEGER PRIMARY KEY CHECK(id=1), identidade TEXT NOT NULL, cursor TEXT NOT NULL, pendente TEXT, tentativas INTEGER NOT NULL DEFAULT 0, proxima INTEGER NOT NULL DEFAULT 0, bloqueio TEXT)');
   db.prepare('INSERT INTO checkpoint(id,identidade,cursor) VALUES(1,?,?)').run(key,JSON.stringify(inicial));
  }
  const read=()=>{const row=db.prepare('SELECT * FROM checkpoint WHERE id=1').get();if(!row||row.identidade!==key)fail('Cursor pertence a outra autoridade');return {...row,cursor:JSON.parse(row.cursor),pendente:row.pendente===null?null:JSON.parse(row.pendente)};};
  read();
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}};
  return {
   estado:()=>{const {cursor,pendente,tentativas,proxima,bloqueio}=read();return {cursor,pendente:pendente!==null,tentativas,proxima,bloqueio};},
   reservar(source,secret,agora=Date.now()){
    return tx(()=>{const r=read();if(r.bloqueio)fail('Sincronização em quarentena; reconciliação presencial obrigatória');if(r.proxima>agora)return null;
     if(r.pendente){validarEnvelope(r.pendente);const original=lerProximoEvento(source,i,r.cursor,secret);if(!same(original,r.pendente))fail('Origem divergente da pendência persistida; reconciliação obrigatória');return r.pendente;}
     const e=lerProximoEvento(source,i,r.cursor,secret);if(e)db.prepare('UPDATE checkpoint SET pendente=? WHERE id=1').run(JSON.stringify(e));return e;});
   },
   confirmar(envelope,ack){
    const e=validarEnvelope(envelope),c=cursorDoEnvelope(envelope);
    if(!same(identidade(e),i)||ack?.status!=='confirmado'||ack.seq!==c.seq||ack.auditId!==c.auditId||ack.hash!==c.hash)fail('ACK não corresponde ao evento');
    return tx(()=>{const r=read();if(!r.pendente&&same(r.cursor,c))return false;
     if(r.bloqueio||!same(r.pendente,envelope))fail('ACK obsoleto ou pendência divergente');
     db.prepare('UPDATE checkpoint SET cursor=?,pendente=NULL,tentativas=0,proxima=0 WHERE id=1').run(JSON.stringify(c));return true;});
   },
   falha(envelope,agora=Date.now()){
    return tx(()=>{const r=read();if(!same(r.pendente,envelope))return false;
     const tentativas=Math.min(r.tentativas+1,30),atraso=Math.min(60000,1000*2**Math.min(tentativas-1,6));
     db.prepare('UPDATE checkpoint SET tentativas=?,proxima=? WHERE id=1').run(tentativas,agora+atraso);return true;});
   },
   bloquear(envelope,codigo){return tx(()=>{const r=read();if(!same(r.pendente,envelope))return false;db.prepare('UPDATE checkpoint SET bloqueio=? WHERE id=1').run(['CONFLITO','LACUNA','VERSAO','AUTORIDADE','ACK_INVALIDO','ORIGEM','PRIVILEGIOS'].includes(codigo)?codigo:'CONFLITO');return true;});},
   close:()=>db.close()
  };
 }catch(e){db.close();throw e;}
}
export function abrirCursor(path,scope,{criar=false}={}){return abrirCursorInterno(path,scope,{criar});}
// Não sobrescreve checkpoint existente nem troca autoridade: operador cria novo arquivo privado
// somente após conferir cada evento confirmado contra a origem íntegra.
export async function reconstruirCursor(path,scope,source,secret,client){
 if(typeof path!=='string'||!path||existsSync(path))fail('Reconstrução exige novo arquivo de cursor');
 const r=await reconciliarPrefixo(client,source,scope,secret);
 if(!r.ativa||r.bloqueada)fail('Autoridade inativa ou em quarentena; reconstrução recusada');
 return abrirCursorInterno(path,scope,{criar:true,inicial:r.cursor});
}
export async function sincronizarUm({source,cursor,secret,ingestao,agora=Date.now()}){
 const e=cursor.reservar(source,secret,agora);if(!e)return {estado:'sem_envio'};
 let ack;try{ack=await ingestao(e);}catch(err){
  if(err?.code==='W9_SYNC_PRIVILEGIOS'){cursor.bloquear(e,'PRIVILEGIOS');return {estado:'quarentena'};}
  // Só o central resolve (migração ou correção das regras): a pendência fica como está e segue na próxima tentativa depois disso.
  if(err?.code==='W9_SYNC_CENTRAL_DESATUALIZADA')return {estado:'central_desatualizada',tipos:err.tipos};
  if(err?.code==='W9_SYNC_CENTRAL_FORA_DO_CONTRATO')return {estado:'central_fora_do_contrato',restricoes:err.restricoes};
  cursor.falha(e,agora);return {estado:'retry'};
 }
 if(ack?.status==='conflito'||ack?.status==='negado'){cursor.bloquear(e,ack.codigo??'AUTORIDADE');return {estado:'quarentena'};}
 try{cursor.confirmar(e,ack);}catch{cursor.bloquear(e,'ACK_INVALIDO');return {estado:'quarentena'};}
 return {estado:'confirmado',seq:ack.seq};
}
