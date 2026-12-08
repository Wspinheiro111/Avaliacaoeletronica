// Operação local, presencial. Nunca expor a recuperação por PIN ou via HTTP.
import {randomInt} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {openConfiguredDb,transaction,audit,now,passwordHash,passwordMatches,digest} from './fase1-db.js';
import {estadoChave,chavePublica,hashChave} from './assinatura-individual.js';
function transicao(db,evento,login,anterior,motivo,acao,novo){
 if(typeof motivo!=='string'||!motivo.trim()||motivo.length>1000)throw Error('Justificativa obrigatória (até 1000 caracteres)');
 if(!/^[a-f0-9]{64}$/.test(anterior??''))throw Error('Fingerprint anterior obrigatório');
 if(novo){chavePublica(novo.spki);if(hashChave(novo.spki)!==novo.fingerprint)throw Error('Fingerprint novo divergente');}
 return transaction(db,()=>{
  const u=db.prepare("SELECT * FROM usuario WHERE evento_id=? AND login=? AND perfil='avaliador'").get(evento,login);if(!u)throw Error('Avaliador não encontrado');
  const estado=estadoChave(db,u),k=estado.ultima;
  if(estado.estado!==(acao==='revogar'?'ativa':'revogada')||k?.fingerprint!==anterior)throw Error('Estado ou fingerprint anterior divergente; confira novamente');
  const em=now();if(em<=(k.revogada_em??k.cadastrada_em)||db.prepare("SELECT 1 FROM planilha p JOIN escala s ON s.id=p.escala_id WHERE s.usuario_id=? AND p.status='enviada' AND p.assinado_em>=? LIMIT 1").get(u.id,em))throw Error('Relógio incompatível com histórico; confira o horário');
  if(novo&&db.prepare('SELECT 1 FROM chave_avaliador WHERE fingerprint=? OR spki=? UNION ALL SELECT 1 FROM ciclo_chave_avaliador WHERE fingerprint=? OR spki=?').get(novo.fingerprint,novo.spki,novo.fingerprint,novo.spki))throw Error('Chave já utilizada; gere nova chave');
  db.prepare('INSERT INTO ciclo_chave_avaliador(usuario_id,evento_id,acao,em,anterior,spki,fingerprint,motivo) VALUES(?,?,?,?,?,?,?,?)').run(u.id,u.evento_id,acao,em,anterior,novo?.spki??null,novo?.fingerprint??null,motivo.trim());
  // Uma credencial nova é necessária tanto após perda quanto após recuperação.
  let pin;do{pin=String(randomInt(100000,1000000));}while(passwordMatches(pin,u.hash));
  db.prepare('UPDATE usuario SET hash=? WHERE id=?').run(passwordHash(pin),u.id);
  const sessoes_revogadas=db.prepare('DELETE FROM sessao WHERE usuario_id=?').run(u.id).changes;
  db.prepare('DELETE FROM tentativa_login WHERE chave=?').run('conta:'+digest(JSON.stringify([evento,login])));
  audit(db,u,acao+'_chave_local',u.id,{estado:estado.estado,fingerprint:anterior},{origem:'operador_local',em,motivo:motivo.trim(),fingerprint:novo?.fingerprint??anterior,sessoes_revogadas});
  return {evento,login,estado:novo?'ativa':'revogada',fingerprint:novo?.fingerprint??anterior,em,sessoes_revogadas,pin};
 });
}
export const revogarChave=(db,evento,login,anterior,motivo)=>transicao(db,evento,login,anterior,motivo,'revogar');
export const recuperarChave=(db,evento,login,anterior,motivo,spki,fingerprint)=>transicao(db,evento,login,anterior,motivo,'recuperar',{spki,fingerprint});
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){let db;try{const [acao,...args]=process.argv.slice(2);if(!(acao==='revogar'&&args.length===4||acao==='recuperar'&&args.length===6))throw Error('Uso: node src/ciclo-chave.js revogar EVENTO LOGIN FINGERPRINT_ANTERIOR MOTIVO | recuperar EVENTO LOGIN FINGERPRINT_ANTERIOR MOTIVO NOVO_SPKI NOVO_FINGERPRINT');db=openConfiguredDb(process.env,{administrativo:true});console.log(JSON.stringify((acao==='revogar'?revogarChave:recuperarChave)(db,...args),null,2));console.error('PIN exibido uma única vez; entregar por canal seguro, não publicar.');}catch(e){console.error(e.message);process.exitCode=1;}finally{db?.close();}}
