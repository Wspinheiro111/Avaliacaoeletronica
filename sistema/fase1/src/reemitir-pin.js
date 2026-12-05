// Ferramenta de operação local, não exposta em HTTP. Reemite código e revoga todas as sessões da conta.
import { randomInt } from 'node:crypto';import {pathToFileURL} from 'node:url';
import {openConfiguredDb,transaction,passwordHash,passwordMatches,audit,digest} from './fase1-db.js';
export function reemitirPin(db,evento,login){
 if(typeof evento!=='string'||!evento||evento.length>100||typeof login!=='string'||!login||login.length>100)throw Error('Evento ou login inválido');
 return transaction(db,()=>{const u=db.prepare('SELECT * FROM usuario WHERE evento_id=? AND login=?').get(evento,login);if(!u)throw Error('Conta indisponível');let pin;do{pin=String(randomInt(100000,1000000));}while(passwordMatches(pin,u.hash));db.prepare('UPDATE usuario SET hash=? WHERE id=?').run(passwordHash(pin),u.id);const revogadas=db.prepare('DELETE FROM sessao WHERE usuario_id=?').run(u.id).changes;db.prepare('DELETE FROM tentativa_login WHERE chave=?').run('conta:'+digest(JSON.stringify([evento,login])));audit(db,u,'reemitir_pin_local',u.id,null,{origem:'operador_local',sessoes_revogadas:revogadas});return {evento,login,pin,sessoes_revogadas:revogadas};});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){let db;try{if(process.argv.length!==4)throw Error('Uso: node src/reemitir-pin.js EVENTO LOGIN');db=openConfiguredDb();console.log(JSON.stringify(reemitirPin(db,process.argv[2],process.argv[3]),null,2));console.error('Novo PIN exibido uma única vez. Não publique a saída.');}catch(e){console.error(e.message);process.exitCode=1;}finally{db?.close();}}
