import {openPostgres} from './postgres-db.js';
import { configuracaoBanco } from './configuracao-banco.js';
import { rejeitarRodapeCorrecao } from './validar-catalogo.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { instalarAssinaturas, instalarCicloChaves } from './assinatura-individual.js';
import { instalarClassificacao } from './classificacao.js';
import { instalarApuracao } from './apuracao.js';
import { normalizarHarmonia, regrasDemo } from './avaliacao.js';
export const id = () => randomUUID();
export const digest = v => createHash('sha256').update(v).digest('hex');
export const now = () => new Date().toISOString();
export const passwordHash = (pin, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
export function passwordMatches(pin, saved) {
  const [salt] = saved.split(':');
  return timingSafeEqual(Buffer.from(passwordHash(pin,salt)), Buffer.from(saved));
}
export function openDb(path) {
  const db = new DatabaseSync(path);
  // Banco de demonstração v1 é preservado; não há migração destrutiva.
  const existing=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='escala'").get();
  if(existing&&!existing.sql.includes("'interpretacao'")){db.close();throw Error('Banco de demonstração v1: use novo W9_DB; dados antigos preservados');}
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(version>9){db.close();throw Error('Banco de versão mais recente; atualização recusada');}
  db.exec('PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  try {transaction(db,()=>db.exec(`
    CREATE TABLE IF NOT EXISTS org(id TEXT PRIMARY KEY, nome TEXT NOT NULL, estado TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS regulamento(id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES org(id), versao TEXT NOT NULL, config TEXT NOT NULL, UNIQUE(org_id,versao), UNIQUE(org_id,id));
    CREATE TABLE IF NOT EXISTS danca(id TEXT PRIMARY KEY, regulamento_id TEXT NOT NULL REFERENCES regulamento(id), nome TEXT NOT NULL, itens TEXT NOT NULL, UNIQUE(regulamento_id,nome), UNIQUE(regulamento_id,id));
    CREATE TABLE IF NOT EXISTS evento(id TEXT PRIMARY KEY, org_id TEXT NOT NULL, regulamento_id TEXT NOT NULL, nome TEXT NOT NULL, promotora TEXT NOT NULL, cidade TEXT NOT NULL, regiao TEXT NOT NULL, estado TEXT NOT NULL, arredondamento TEXT NOT NULL DEFAULT 'truncar' CHECK(arredondamento IN ('truncar','arredondar')), FOREIGN KEY(org_id,regulamento_id) REFERENCES regulamento(org_id,id), UNIQUE(id,regulamento_id));
    CREATE TABLE IF NOT EXISTS grupo(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), nome TEXT NOT NULL, cidade TEXT NOT NULL, regiao TEXT NOT NULL, estado TEXT NOT NULL, categoria TEXT NOT NULL, UNIQUE(evento_id,id));
    CREATE TABLE IF NOT EXISTS usuario(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), nome TEXT NOT NULL, login TEXT NOT NULL, hash TEXT NOT NULL, perfil TEXT NOT NULL CHECK(perfil IN ('avaliador','coordenador','revisor','entidade','telao')), quesito TEXT, UNIQUE(evento_id,login), UNIQUE(evento_id,id));
    CREATE TABLE IF NOT EXISTS escala(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL, regulamento_id TEXT NOT NULL, grupo_id TEXT NOT NULL, danca_id TEXT NOT NULL, usuario_id TEXT NOT NULL, quesito TEXT NOT NULL CHECK(quesito IN ('correcao','harmonia','interpretacao')), FOREIGN KEY(evento_id,regulamento_id) REFERENCES evento(id,regulamento_id), FOREIGN KEY(evento_id,grupo_id) REFERENCES grupo(evento_id,id), FOREIGN KEY(regulamento_id,danca_id) REFERENCES danca(regulamento_id,id), FOREIGN KEY(evento_id,usuario_id) REFERENCES usuario(evento_id,id), UNIQUE(grupo_id,danca_id,usuario_id,quesito));
    CREATE TABLE IF NOT EXISTS planilha(escala_id TEXT PRIMARY KEY REFERENCES escala(id), dados TEXT NOT NULL, nota REAL, versao INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('rascunho','enviada')), assinatura TEXT, assinado_em TEXT, CHECK(status='rascunho' OR (nota IS NOT NULL AND assinatura IS NOT NULL AND assinado_em IS NOT NULL)));
    CREATE TABLE IF NOT EXISTS sessao(token TEXT PRIMARY KEY, usuario_id TEXT NOT NULL REFERENCES usuario(id), expira INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auditoria(id INTEGER PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), usuario_id TEXT NOT NULL REFERENCES usuario(id), acao TEXT NOT NULL, alvo TEXT NOT NULL, antes TEXT, depois TEXT, em TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS escala_perfil_insert BEFORE INSERT ON escala WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='avaliador' AND quesito=NEW.quesito) BEGIN SELECT RAISE(ABORT,'perfil ou quesito incompatível'); END;
    CREATE TRIGGER IF NOT EXISTS escala_imutavel BEFORE UPDATE ON escala BEGIN SELECT RAISE(ABORT,'escala imutável'); END;
    CREATE TRIGGER IF NOT EXISTS usuario_escala BEFORE UPDATE OF perfil,quesito,evento_id ON usuario WHEN EXISTS(SELECT 1 FROM escala WHERE usuario_id=OLD.id) BEGIN SELECT RAISE(ABORT,'usuário escalado'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_enviada BEFORE UPDATE ON planilha WHEN OLD.status='enviada' BEGIN SELECT RAISE(ABORT,'planilha enviada'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_exclusao BEFORE DELETE ON planilha BEGIN SELECT RAISE(ABORT,'planilha não pode ser excluída'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_regra_update BEFORE UPDATE ON regulamento BEGIN SELECT RAISE(ABORT,'criar nova versão'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_danca_update BEFORE UPDATE ON danca BEGIN SELECT RAISE(ABORT,'criar nova versão'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_evento_regra BEFORE UPDATE OF regulamento_id,arredondamento ON evento WHEN EXISTS(SELECT 1 FROM escala WHERE evento_id=OLD.id) BEGIN SELECT RAISE(ABORT,'evento já escalado'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_auditoria_update BEFORE UPDATE ON auditoria BEGIN SELECT RAISE(ABORT,'log imutável'); END;
    CREATE TRIGGER IF NOT EXISTS bloquear_auditoria_delete BEFORE DELETE ON auditoria BEGIN SELECT RAISE(ABORT,'log imutável'); END;
    CREATE TABLE IF NOT EXISTS registro_enviado(escala_id TEXT PRIMARY KEY REFERENCES planilha(escala_id), payload TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, assinatura TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS registro_imutavel BEFORE UPDATE ON registro_enviado BEGIN SELECT RAISE(ABORT,'registro imutável'); END;
    CREATE TRIGGER IF NOT EXISTS registro_sem_exclusao BEFORE DELETE ON registro_enviado BEGIN SELECT RAISE(ABORT,'registro imutável'); END;
    CREATE TABLE IF NOT EXISTS tentativa_login(chave TEXT PRIMARY KEY, desde INTEGER NOT NULL, quantidade INTEGER NOT NULL CHECK(quantidade>0));
    `));}catch(e){db.close();throw e;}
  try { if(version<4) migrarEscalaV4(db); if(version<5) transaction(db,()=>{instalarApuracao(db);db.exec('PRAGMA user_version=5;');if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração v5 com violação de integridade');}); if(version<6) transaction(db,()=>{instalarClassificacao(db);db.exec('PRAGMA user_version=6;');if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração v6 com violação de integridade');}); if(version<7) transaction(db,()=>{instalarAssinaturas(db);db.exec('PRAGMA user_version=7;');if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração v7 com violação de integridade');}); if(version<8) transaction(db,()=>{instalarCicloChaves(db);db.exec('PRAGMA user_version=8;');if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração v8 com violação de integridade');}); if(version<9) migrarPerfilPortariaV9(db); } catch(e){db.close();throw e;}
  return db;
}
// v9 (13/12/2026, autorizado pelo Will): perfil 'portaria' no CHECK de usuario, para a portaria da fase 3 (tela 21).
// Só amplia a lista de perfis; nenhuma linha muda. O SQLite não altera CHECK: a tabela é recriada com o mesmo texto
// (12 passos da documentação do SQLite), e gatilhos e índices dela são recriados com o texto original.
const USUARIO_V8="CREATE TABLE usuario(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), nome TEXT NOT NULL, login TEXT NOT NULL, hash TEXT NOT NULL, perfil TEXT NOT NULL CHECK(perfil IN ('avaliador','coordenador','revisor','entidade','telao')), quesito TEXT, UNIQUE(evento_id,login), UNIQUE(evento_id,id))";
// Texto que o SQLite grava depois do RENAME (nome entre aspas); é o mesmo em banco novo e em banco migrado.
const USUARIO_V9=USUARIO_V8.replace('CREATE TABLE usuario(','CREATE TABLE "usuario"(').replace("'entidade','telao')","'entidade','telao','portaria')");
function migrarPerfilPortariaV9(db){
 db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON;');
 try{transaction(db,()=>{
  const atual=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='usuario'").get()?.sql;
  if(atual===USUARIO_V9){db.exec('PRAGMA user_version=9;');return;} // já recriada (versão rebaixada à mão): nada a refazer
  if(atual!==USUARIO_V8)throw Error('Migração v9: tabela usuario diferente da v8; revisão manual necessária');
  const linhas=db.prepare('SELECT count(*) n FROM usuario').get().n;
  const dependentes=db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='usuario' AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name").all().map(x=>x.sql);
  db.exec(USUARIO_V9.replace('CREATE TABLE "usuario"(','CREATE TABLE usuario_v9('));
  db.exec('INSERT INTO usuario_v9(id,evento_id,nome,login,hash,perfil,quesito) SELECT id,evento_id,nome,login,hash,perfil,quesito FROM usuario; DROP TABLE usuario; ALTER TABLE usuario_v9 RENAME TO usuario;');
  for(const sql of dependentes)db.exec(sql);
  if(db.prepare('SELECT count(*) n FROM usuario').get().n!==linhas)throw Error('Migração v9: contagem de usuários divergente');
  db.exec('PRAGMA user_version=9;');
  if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração v9 com violação de integridade');
 });}finally{db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON;');}
}
function migrarEscalaV4(db){
 db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON;');
 try{transaction(db,()=>{
  const schema=db.prepare("SELECT sql FROM sqlite_master WHERE name='escala'").get().sql;
  if(!schema.includes("'indumentaria'")){
   db.exec(`DROP TRIGGER IF EXISTS usuario_escala; DROP TRIGGER IF EXISTS bloquear_evento_regra;
    CREATE TABLE escala_v4(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL, regulamento_id TEXT NOT NULL, grupo_id TEXT NOT NULL, danca_id TEXT, usuario_id TEXT NOT NULL, quesito TEXT NOT NULL CHECK(quesito IN ('correcao','harmonia','interpretacao','musica','entrada','saida','indumentaria')), FOREIGN KEY(evento_id,regulamento_id) REFERENCES evento(id,regulamento_id), FOREIGN KEY(evento_id,grupo_id) REFERENCES grupo(evento_id,id), FOREIGN KEY(regulamento_id,danca_id) REFERENCES danca(regulamento_id,id), FOREIGN KEY(evento_id,usuario_id) REFERENCES usuario(evento_id,id), CHECK((quesito IN ('correcao','harmonia','interpretacao','musica') AND danca_id IS NOT NULL) OR (quesito IN ('entrada','saida','indumentaria') AND danca_id IS NULL)), UNIQUE(grupo_id,danca_id,usuario_id,quesito));
    INSERT INTO escala_v4 SELECT * FROM escala;
    DROP TABLE escala;
    ALTER TABLE escala_v4 RENAME TO escala;
    CREATE TRIGGER escala_perfil_insert BEFORE INSERT ON escala WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='avaliador' AND quesito=NEW.quesito) BEGIN SELECT RAISE(ABORT,'perfil ou quesito incompatível'); END;
    CREATE TRIGGER escala_imutavel BEFORE UPDATE ON escala BEGIN SELECT RAISE(ABORT,'escala imutável'); END;
    CREATE TRIGGER usuario_escala BEFORE UPDATE OF perfil,quesito,evento_id ON usuario WHEN EXISTS(SELECT 1 FROM escala WHERE usuario_id=OLD.id) BEGIN SELECT RAISE(ABORT,'usuário escalado'); END;
    CREATE TRIGGER bloquear_evento_regra BEFORE UPDATE OF regulamento_id,arredondamento ON evento WHEN EXISTS(SELECT 1 FROM escala WHERE evento_id=OLD.id) BEGIN SELECT RAISE(ABORT,'evento já escalado'); END;`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS escala_sem_danca ON escala(grupo_id,usuario_id,quesito) WHERE danca_id IS NULL; PRAGMA user_version=4;');
  if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Migração com violação de integridade');
 });}finally{db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON;');}
}
export function openConfiguredDb(env=process.env,options){const c=configuracaoBanco(env);return c.backend==='postgresql'?openPostgres(c.dsn,options):openDb(c.path);}
export function transaction(db, fn, {leitura=false}={}) {
 db.exec(leitura?(db.backend==='postgresql'?'BEGIN READ SNAPSHOT':'BEGIN'):'BEGIN IMMEDIATE'); try { const r=fn(); if(r&&typeof r.then==='function')throw Error('Transação síncrona não aceita Promise'); db.exec('COMMIT'); return r; } catch(e){try{db.exec('ROLLBACK');}catch(rollback){throw new AggregateError([e,rollback],'Transação falhou e rollback não foi confirmado');}throw e;} }
export function audit(db,u,acao,alvo,antes=null,depois=null){db.prepare('INSERT INTO auditoria(evento_id,usuario_id,acao,alvo,antes,depois,em) VALUES(?,?,?,?,?,?,?)').run(u.evento_id,u.id,acao,alvo,antes==null?null:JSON.stringify(antes),depois==null?null:JSON.stringify(depois),now());}
// Importação explicitamente de demonstração: o arquivo original fica fora do repositório público.
export function seedDemo(db, catalog, pins) {
  if (db.prepare('SELECT 1 FROM org LIMIT 1').get()) throw Error('Banco já inicializado');
  if (![3,5,9].includes(pins.length)||!pins.every(p=>/^\d{6}$/.test(p)) || new Set(pins).size!==pins.length) throw Error('Use PINs distintos de 6 dígitos');
  if (Object.keys(catalog).length!==28) throw Error('Esperadas 28 danças do painel de referência');
  return transaction(db,()=>{
    db.prepare('INSERT INTO org VALUES(?,?,?)').run('org-demo','MTG-RS','RS');
    db.prepare('INSERT INTO regulamento VALUES(?,?,?,?)').run('reg-demo','org-demo','2026-demo',JSON.stringify(regrasDemo));
    const insert=db.prepare('INSERT INTO danca VALUES(?,?,?,?)');
    for(const [nome, ficha] of Object.entries(catalog)) {
      rejeitarRodapeCorrecao(ficha?.correcao,nome);
      if(!Array.isArray(ficha.correcao)||!ficha.correcao.length||ficha.correcao.some(x=>typeof x.item!=='string'||!Array.isArray(x.pesos)||x.pesos.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<=0||v>3))) throw Error('Catálogo inválido: '+nome);
      const completa=pins.length>=5;
      if(completa&&(!Array.isArray(ficha.interpretacao)||ficha.interpretacao.length!==9||ficha.interpretacao.some(x=>typeof x!=='string'||!x.trim())))throw Error('Interpretação inválida: '+nome);
      insert.run(id(),'reg-demo',nome,JSON.stringify(completa?{...ficha,harmonia:normalizarHarmonia(ficha.harmonia)}:ficha));
    }
    db.prepare('INSERT INTO evento VALUES(?,?,?,?,?,?,?,?,?)').run('demo','org-demo','reg-demo','Rodeio de demonstração','Entidade promotora fictícia','Santo Ângelo','3ª RT','RS','truncar');
    db.prepare('INSERT INTO grupo VALUES(?,?,?,?,?,?,?)').run('grupo-demo','demo','CTG fictício','Santo Ângelo','3ª RT','RS','veterana');
    const add=db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)');
    add.run('a1','demo','Avaliador 1','a1',passwordHash(pins[0]),'avaliador','correcao');
    add.run('a2','demo','Avaliador 2','a2',passwordHash(pins[1]),'avaliador','correcao');
    add.run('coord','demo','Coordenação','coord',passwordHash(pins[2]),'coordenador',null);
    if(pins.length>=5){add.run('h1','demo','Avaliador Harmonia','h1',passwordHash(pins[3]),'avaliador','harmonia');add.run('i1','demo','Avaliador Interpretação','i1',passwordHash(pins[4]),'avaliador','interpretacao');}
    if(pins.length===9)for(const [i,q] of ['musica','entrada','saida','indumentaria'].entries())add.run(q,'demo','Avaliador '+q,q,passwordHash(pins[5+i]),'avaliador',q);
    const d=db.prepare('SELECT id FROM danca WHERE regulamento_id=? ORDER BY nome LIMIT 3').all('reg-demo');
    for(const x of d) for(const u of ['a1','a2']) db.prepare('INSERT INTO escala VALUES(?,?,?,?,?,?,?)').run(id(),'demo','reg-demo','grupo-demo',x.id,u,'correcao');
    if(pins.length>=5)for(const x of d)for(const [u,q] of [['h1','harmonia'],['i1','interpretacao']])db.prepare('INSERT INTO escala VALUES(?,?,?,?,?,?,?)').run(id(),'demo','reg-demo','grupo-demo',x.id,u,q);
    if(pins.length===9){const a=db.prepare('INSERT INTO escala VALUES(?,?,?,?,?,?,?)');for(const x of d)a.run(id(),'demo','reg-demo','grupo-demo',x.id,'musica','musica');for(const q of ['entrada','saida','indumentaria'])a.run(id(),'demo','reg-demo','grupo-demo',null,q,q);}
  });
}
if(process.argv[1] && process.argv[1].endsWith('fase1-db.js')) {
 const db=openConfiguredDb();
 const catalog=JSON.parse(readFileSync(process.argv[2],'utf8'));
 const pins=[]; while(pins.length<9){const p=String(randomInt(100000,1000000));if(!pins.includes(p))pins.push(p);}
 seedDemo(db,catalog,pins); console.log('Demonstração local: evento demo; a1, a2, coord, h1, i1, musica, entrada, saida, indumentaria. PINs:',pins.join(' / ')); db.close();
}
