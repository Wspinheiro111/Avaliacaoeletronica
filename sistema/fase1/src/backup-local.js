// Cópia consistente do SQLite, incluindo alterações já confirmadas no WAL.
// Não usa openDb: não cria nem migra a origem. Nunca sobrescreve destino.
import { DatabaseSync } from 'node:sqlite';
import { existsSync,openSync,closeSync,unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
export function verificarBanco(path){
 const db=new DatabaseSync(path,{readOnly:true});
 try{const checks=db.prepare('PRAGMA integrity_check').all();if(checks.length!==1||checks[0].integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Banco com falhas de integridade');if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='planilha'").get())throw Error('Não é banco W9');return true;}finally{db.close();}
}
export function backupLocal(origem,destino){
 if(!origem||!destino||!existsSync(origem)||existsSync(destino)||resolve(origem)===resolve(destino))throw Error('Origem existente e destino novo são obrigatórios');
 verificarBanco(origem);const db=new DatabaseSync(origem,{readOnly:true});let reserved=false;
 try{const fd=openSync(destino,'wx',0o600);reserved=true;closeSync(fd);db.exec('PRAGMA busy_timeout=5000');db.prepare('VACUUM INTO ?').run(destino);verificarBanco(destino);return destino;}catch(e){if(reserved)unlinkSync(destino);throw e;}finally{db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){console.log('Cópia verificada:',backupLocal(process.argv[2],process.argv[3]));}
