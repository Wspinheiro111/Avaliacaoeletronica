// Assinatura de demonstração por chave ECDSA P-256 do avaliador, não certificado ICP-Brasil.
import {createPublicKey,verify,createHash} from 'node:crypto';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const hashChave=spki=>createHash('sha256').update(Buffer.from(spki,'base64')).digest('hex');
export function chavePublica(spki){
 if(typeof spki!=='string'||spki.length>300||!/^[A-Za-z0-9+/]+={0,2}$/.test(spki))throw Error('Chave pública inválida');
 const raw=Buffer.from(spki,'base64');if(raw.toString('base64')!==spki)throw Error('Chave pública inválida');
 const key=createPublicKey({key:raw,type:'spki',format:'der'});
 if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails.namedCurve!=='prime256v1'||!key.export({type:'spki',format:'der'}).equals(raw))throw Error('Use chave ECDSA P-256 em SPKI canônico');
 return key;
}
export function instalarAssinaturas(db){db.exec(`CREATE TABLE IF NOT EXISTS chave_avaliador(usuario_id TEXT PRIMARY KEY REFERENCES usuario(id), evento_id TEXT NOT NULL, spki TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL UNIQUE, cadastrada_em TEXT NOT NULL, FOREIGN KEY(evento_id,usuario_id) REFERENCES usuario(evento_id,id));
 CREATE TRIGGER IF NOT EXISTS chave_avaliador_perfil BEFORE INSERT ON chave_avaliador WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='avaliador') BEGIN SELECT RAISE(ABORT,'chave exige avaliador do evento'); END;
 CREATE TRIGGER IF NOT EXISTS chave_avaliador_update BEFORE UPDATE ON chave_avaliador BEGIN SELECT RAISE(ABORT,'chave vinculada imutável'); END;
 CREATE TRIGGER IF NOT EXISTS chave_avaliador_delete BEFORE DELETE ON chave_avaliador BEGIN SELECT RAISE(ABORT,'chave vinculada imutável'); END;`);}
// Eventos imutáveis de revogação e recuperação, separados do vínculo original v7.
export function instalarCicloChaves(db){db.exec(`
 CREATE TABLE IF NOT EXISTS ciclo_chave_avaliador(
  id INTEGER PRIMARY KEY, usuario_id TEXT NOT NULL, evento_id TEXT NOT NULL,
  acao TEXT NOT NULL CHECK(acao IN ('revogar','recuperar')), em TEXT NOT NULL,
  anterior TEXT NOT NULL, spki TEXT UNIQUE, fingerprint TEXT UNIQUE, motivo TEXT NOT NULL CHECK(length(trim(motivo)) BETWEEN 1 AND 1000),
  FOREIGN KEY(evento_id,usuario_id) REFERENCES usuario(evento_id,id),
  CHECK((acao='revogar' AND spki IS NULL AND fingerprint IS NULL) OR (acao='recuperar' AND spki IS NOT NULL AND fingerprint IS NOT NULL)));
 CREATE TABLE IF NOT EXISTS politica_assinatura_evento(evento_id TEXT PRIMARY KEY REFERENCES evento(id), em TEXT NOT NULL, operador_id TEXT NOT NULL, motivo TEXT NOT NULL CHECK(length(trim(motivo)) BETWEEN 1 AND 1000), FOREIGN KEY(evento_id,operador_id) REFERENCES usuario(evento_id,id));
 CREATE TRIGGER IF NOT EXISTS politica_assinatura_update BEFORE UPDATE ON politica_assinatura_evento BEGIN SELECT RAISE(ABORT,'política de assinatura imutável'); END;
 CREATE TRIGGER IF NOT EXISTS politica_assinatura_delete BEFORE DELETE ON politica_assinatura_evento BEGIN SELECT RAISE(ABORT,'política de assinatura imutável'); END;
 CREATE TRIGGER IF NOT EXISTS politica_assinatura_sem_envios BEFORE INSERT ON politica_assinatura_evento WHEN EXISTS(SELECT 1 FROM planilha p JOIN escala s ON s.id=p.escala_id WHERE s.evento_id=NEW.evento_id AND p.status='enviada') BEGIN SELECT RAISE(ABORT,'evento com envios anteriores'); END;
 CREATE TRIGGER IF NOT EXISTS politica_assinatura_perfil BEFORE INSERT ON politica_assinatura_evento WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.operador_id AND evento_id=NEW.evento_id AND perfil='coordenador') BEGIN SELECT RAISE(ABORT,'política exige coordenador do evento'); END;
 CREATE INDEX IF NOT EXISTS ciclo_chave_usuario ON ciclo_chave_avaliador(usuario_id,id);
 CREATE TRIGGER IF NOT EXISTS ciclo_chave_update BEFORE UPDATE ON ciclo_chave_avaliador BEGIN SELECT RAISE(ABORT,'histórico de chave imutável'); END;
 CREATE TRIGGER IF NOT EXISTS ciclo_chave_delete BEFORE DELETE ON ciclo_chave_avaliador BEGIN SELECT RAISE(ABORT,'histórico de chave imutável'); END;
 CREATE TRIGGER IF NOT EXISTS ciclo_chave_insert BEFORE INSERT ON ciclo_chave_avaliador BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM chave_avaliador WHERE usuario_id=NEW.usuario_id AND evento_id=NEW.evento_id) THEN RAISE(ABORT,'vínculo inicial obrigatório') END;
  SELECT CASE WHEN NEW.em<=COALESCE((SELECT em FROM ciclo_chave_avaliador WHERE usuario_id=NEW.usuario_id ORDER BY id DESC LIMIT 1),(SELECT cadastrada_em FROM chave_avaliador WHERE usuario_id=NEW.usuario_id)) THEN RAISE(ABORT,'relógio não monotônico') END;
  SELECT CASE WHEN NEW.acao=COALESCE((SELECT acao FROM ciclo_chave_avaliador WHERE usuario_id=NEW.usuario_id ORDER BY id DESC LIMIT 1),'recuperar') THEN RAISE(ABORT,'transição de chave inválida') END;
  SELECT CASE WHEN NEW.anterior<>COALESCE((SELECT fingerprint FROM ciclo_chave_avaliador WHERE usuario_id=NEW.usuario_id AND acao='recuperar' ORDER BY id DESC LIMIT 1),(SELECT fingerprint FROM chave_avaliador WHERE usuario_id=NEW.usuario_id)) THEN RAISE(ABORT,'fingerprint anterior divergente') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM chave_avaliador WHERE fingerprint=NEW.fingerprint OR spki=NEW.spki) THEN RAISE(ABORT,'chave já utilizada') END;
 END;
 CREATE TRIGGER IF NOT EXISTS chave_inicial_sem_reuso BEFORE INSERT ON chave_avaliador WHEN EXISTS(SELECT 1 FROM ciclo_chave_avaliador WHERE fingerprint=NEW.fingerprint OR spki=NEW.spki) BEGIN SELECT RAISE(ABORT,'chave já utilizada'); END;
 `);}
export const exigeAssinaturaIndividual=(db,evento)=>Boolean(db.prepare('SELECT 1 FROM politica_assinatura_evento WHERE evento_id=?').get(evento));
const inicial=(db,u)=>db.prepare('SELECT spki,fingerprint,cadastrada_em FROM chave_avaliador WHERE usuario_id=? AND evento_id=?').get(u.id??u.usuario_id,u.evento_id);
export function historicoChaves(db,u){const first=inicial(db,u);const eventos=db.prepare('SELECT * FROM ciclo_chave_avaliador WHERE usuario_id=? AND evento_id=? ORDER BY id').all(u.id??u.usuario_id,u.evento_id);if(!first){if(eventos.length)throw Error('Histórico sem vínculo inicial');return [];}const chaves=[{...first,revogada_em:null}];const dataValida=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;const chaveValida=k=>{try{return hashChave(k.spki)===k.fingerprint&&!!chavePublica(k.spki);}catch{return false;}};if(!dataValida(first.cadastrada_em)||!chaveValida(first))throw Error('Vínculo inicial inválido');let anterior=first.cadastrada_em;
 for(const e of eventos){const k=chaves.at(-1);if(!dataValida(e.em)||e.em<=anterior||e.anterior!==k.fingerprint)throw Error('Histórico de chave inconsistente');if(e.acao==='revogar'&&!k.revogada_em)k.revogada_em=e.em;else if(e.acao==='recuperar'&&k.revogada_em&&chaveValida(e)&&!chaves.some(x=>x.fingerprint===e.fingerprint))chaves.push({spki:e.spki,fingerprint:e.fingerprint,cadastrada_em:e.em,revogada_em:null});else throw Error('Histórico de chave inconsistente');anterior=e.em;}
 return chaves;}
export function estadoChave(db,u){const historico=historicoChaves(db,u),ultima=historico.at(-1);return {estado:!ultima?'sem_vinculo':ultima.revogada_em?'revogada':'ativa',ultima};}
export function chaveVinculada(db,u){const e=estadoChave(db,u);return e.estado==='ativa'?e.ultima:undefined;}
export function conferirAssinatura(payload,spki,assinatura){try{if(typeof assinatura!=='string'||!/^[a-f0-9]{128}$/.test(assinatura))return false;return verify('sha256',Buffer.from(payload,'utf8'),{key:chavePublica(spki),dsaEncoding:'ieee-p1363'},Buffer.from(assinatura,'hex'));}catch{return false;}}
export const desafio=(mac,payload)=>mac('w9:assinatura-individual:v1:'+payload);
export function validarProva({chave,prova,payload,mac,equalHex,agora=Date.now()}){
 if(!chave){if(prova!==undefined)fail(400,'Conta sem chave individual vinculada');return null;}
 if(!prova||typeof prova!=='object'||Array.isArray(prova))fail(409,'Assinatura individual obrigatória para esta conta');
 const em=JSON.parse(payload).em,ms=Date.parse(em);if(!Number.isFinite(ms)||new Date(ms).toISOString()!==em||ms>agora||agora-ms>120000||em<chave.cadastrada_em)fail(409,'Desafio expirado; prepare a assinatura novamente');
 if(!equalHex(prova.desafio,desafio(mac,payload)))fail(409,'Ficha alterada após preparação da assinatura');
 if(!conferirAssinatura(payload,chave.spki,prova.assinatura))fail(409,'Assinatura individual inválida');
 return {algoritmo:'ECDSA-P256-SHA256-P1363',spki:chave.spki,fingerprint:chave.fingerprint,assinatura:prova.assinatura};
}
export function verificarProvaSnapshot(snapshot){
 if(!Object.hasOwn(snapshot,'assinatura_individual'))return true; // histórico interno sem assinatura individual
 const {assinatura_individual:p,...base}=snapshot;
 try{return p.algoritmo==='ECDSA-P256-SHA256-P1363'&&p.fingerprint===hashChave(p.spki)&&conferirAssinatura(JSON.stringify(base),p.spki,p.assinatura);}catch{return false;}
}
export function vinculoSnapshotValido(db,snapshot){try{const p=snapshot.assinatura_individual;const chaves=historicoChaves(db,{id:snapshot.cabecalho.usuario_id,evento_id:snapshot.cabecalho.evento_id});if(!p)return !exigeAssinaturaIndividual(db,snapshot.cabecalho.evento_id)&&(!chaves.length||snapshot.em<chaves[0].cadastrada_em);return chaves.some(k=>k.spki===p.spki&&k.fingerprint===p.fingerprint&&snapshot.em>=k.cadastrada_em&&(!k.revogada_em||snapshot.em<k.revogada_em));}catch{return false;}}
