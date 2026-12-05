// Habilitação local e irreversível para um evento ainda sem fichas enviadas.
import {pathToFileURL} from 'node:url';
import {openConfiguredDb,transaction,audit,now} from './fase1-db.js';
import {exigeAssinaturaIndividual} from './assinatura-individual.js';
export function exigirAssinatura(db,evento,login,motivo){
 if(typeof motivo!=='string'||!motivo.trim()||motivo.length>1000)throw Error('Justificativa obrigatória');
 return transaction(db,()=>{const u=db.prepare("SELECT * FROM usuario WHERE evento_id=? AND login=? AND perfil='coordenador'").get(evento,login);if(!u)throw Error('Coordenador do evento não encontrado');if(exigeAssinaturaIndividual(db,evento))return {evento,obrigatoria:true,repeticao:true};if(db.prepare("SELECT 1 FROM planilha p JOIN escala s ON s.id=p.escala_id WHERE s.evento_id=? AND p.status='enviada' LIMIT 1").get(evento))throw Error('Evento com envios anteriores; não alterar política retroativamente');const em=now();db.prepare('INSERT INTO politica_assinatura_evento VALUES(?,?,?,?)').run(evento,em,u.id,motivo.trim());audit(db,u,'exigir_assinatura_local',evento,null,{em,motivo:motivo.trim(),origem:'operador_local'});return {evento,obrigatoria:true,repeticao:false};});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){let db;try{if(process.argv.length!==5)throw Error('Uso: node src/exigir-assinatura.js EVENTO LOGIN_COORDENADOR MOTIVO');db=openConfiguredDb(process.env,{administrativo:true});console.log(JSON.stringify(exigirAssinatura(db,...process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=1;}finally{db?.close();}}
