// Tabelas aditivas da fase 2. Nenhuma tabela, gatilho ou coluna da fase 1 é alterada.
// SQLite (demonstração): DDL abaixo, aplicado em instalarFase2.
// PostgreSQL (D1): schema próprio w9_fase2 (sql/fase2-postgres.sql), aplicado pelo proprietário. O runtime só
// executa DML; instalarFase2 MEDE o schema contra o manifesto versionado e recusa o banco se divergir.
import { fail } from './erros.js';
import { verificarSchemaFase2, TABELAS, SCHEMA } from './esquema-pg.js';

// Mantido por compatibilidade com consumidores antigos do código; já não é emitido (D1 resolvida).
export const CODIGO_MIGRACAO_PENDENTE = 'W9_FASE2_MIGRACAO_PG_PENDENTE';

const RAIZ = Symbol('w9.fase2.raiz');
const VERIFICADOS = new WeakSet();
const NOMES_PG = new RegExp('\\b(' + TABELAS.join('|') + ')\\b', 'g');
export const qualificar = sql => sql.replace(NOMES_PG, SCHEMA + '.$1');

// No PostgreSQL o runtime fixa search_path=pg_catalog,w9_avaliacao: as tabelas da fase 2 são qualificadas aqui,
// em um único ponto, para que o SQL das rotas continue idêntico nos dois backends.
export function adaptarBanco(db) {
  if (db?.backend !== 'postgresql' || db[RAIZ]) return db;
  return new Proxy(db, {
    get(alvo, prop) {
      if (prop === RAIZ) return alvo;
      if (prop === 'prepare') return sql => alvo.prepare(qualificar(sql));
      const v = alvo[prop];
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
}

// Chamado por todas as funções públicas que tocam as tabelas da fase 2.
// SQLite: nada a fazer. PostgreSQL: o banco precisa ter passado por instalarFase2 (schema medido).
export function exigirEsquema(db) {
  if (db?.backend === 'postgresql' && !(db[RAIZ] && VERIFICADOS.has(db[RAIZ]))) {
    fail(500, 'Banco PostgreSQL da fase 2 não verificado: use instalarFase2/montarFase2', { code: 'W9_FASE2_SCHEMA_NAO_VERIFICADO' });
  }
}
// Ordenação e numeração de sequência: rowid no SQLite, coluna seq (identity) no PostgreSQL.
export const ordem = db => (db.backend === 'postgresql' ? 'seq' : 'rowid');
export const colunaSeq = db => (db.backend === 'postgresql' ? '' : 'rowid AS seq, ');

const DDL = `
CREATE TABLE IF NOT EXISTS f2_config_evento(
  evento_id TEXT NOT NULL REFERENCES evento(id),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  origem_evento_id TEXT,
  criado_em TEXT NOT NULL,
  PRIMARY KEY(evento_id, versao),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f2_config_sem_update BEFORE UPDATE ON f2_config_evento BEGIN SELECT RAISE(ABORT,'configuração imutável: crie nova versão'); END;
CREATE TRIGGER IF NOT EXISTS f2_config_sem_delete BEFORE DELETE ON f2_config_evento BEGIN SELECT RAISE(ABORT,'configuração imutável'); END;

CREATE TABLE IF NOT EXISTS f2_revisao_acao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  quesito TEXT NOT NULL,
  escala_id TEXT,
  pendencia_id TEXT,
  acao TEXT NOT NULL CHECK(acao IN ('comentar','manter','devolver','retirar_devolucao')),
  texto TEXT NOT NULL CHECK(length(texto) BETWEEN 1 AND 2000),
  ficha_hash TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE INDEX IF NOT EXISTS f2_revisao_acao_ap ON f2_revisao_acao(apresentacao_id, quesito);
CREATE TRIGGER IF NOT EXISTS f2_revisao_sem_update BEFORE UPDATE ON f2_revisao_acao BEGIN SELECT RAISE(ABORT,'histórico de revisão imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_revisao_sem_delete BEFORE DELETE ON f2_revisao_acao BEGIN SELECT RAISE(ABORT,'histórico de revisão imutável'); END;

CREATE TABLE IF NOT EXISTS f2_liberacao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  quesito TEXT NOT NULL,
  modo TEXT NOT NULL CHECK(modo IN ('revisor')),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  UNIQUE(apresentacao_id, quesito),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f2_liberacao_sem_update BEFORE UPDATE ON f2_liberacao BEGIN SELECT RAISE(ABORT,'liberação imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_liberacao_sem_delete BEFORE DELETE ON f2_liberacao BEGIN SELECT RAISE(ABORT,'liberação imutável'); END;

CREATE TABLE IF NOT EXISTS f2_tablado(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  ciclo INTEGER NOT NULL CHECK(ciclo >= 1),
  acao TEXT NOT NULL CHECK(acao IN ('iniciar','encerrar','cancelar')),
  justificativa TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  UNIQUE(apresentacao_id, ciclo, acao),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f2_tablado_sem_update BEFORE UPDATE ON f2_tablado BEGIN SELECT RAISE(ABORT,'registro de tablado imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_tablado_sem_delete BEFORE DELETE ON f2_tablado BEGIN SELECT RAISE(ABORT,'registro de tablado imutável'); END;

-- D3: reabertura de ficha devolvida (somente coordenação) e versões reassinadas. A ficha original da fase 1 permanece intacta.
CREATE TABLE IF NOT EXISTS f2_reabertura(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  escala_id TEXT NOT NULL REFERENCES escala(id),
  quesito TEXT NOT NULL,
  ciclo INTEGER NOT NULL CHECK(ciclo >= 1),
  devolucao_acao_id TEXT NOT NULL UNIQUE REFERENCES f2_revisao_acao(id),
  fundamento TEXT NOT NULL CHECK(fundamento IN ('erro_formal_preenchimento','equivoco_verificado_em_video')),
  motivo TEXT NOT NULL CHECK(length(motivo) BETWEEN 1 AND 1000),
  versao_anterior INTEGER NOT NULL CHECK(versao_anterior >= 1),
  hash_anterior TEXT NOT NULL CHECK(length(hash_anterior) = 64),
  assinatura_anterior TEXT NOT NULL CHECK(length(assinatura_anterior) = 64),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  UNIQUE(escala_id, ciclo),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE INDEX IF NOT EXISTS f2_reabertura_ap ON f2_reabertura(apresentacao_id, quesito);
CREATE TRIGGER IF NOT EXISTS f2_reabertura_sem_update BEFORE UPDATE ON f2_reabertura BEGIN SELECT RAISE(ABORT,'reabertura imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_reabertura_sem_delete BEFORE DELETE ON f2_reabertura BEGIN SELECT RAISE(ABORT,'reabertura imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_reabertura_regras BEFORE INSERT ON f2_reabertura BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='coordenador') THEN RAISE(ABORT,'reabertura exige coordenação do evento') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM escala WHERE id=NEW.escala_id AND evento_id=NEW.evento_id AND quesito=NEW.quesito) THEN RAISE(ABORT,'escala fora do evento ou do quesito') END;
  SELECT CASE WHEN NEW.ciclo <> COALESCE((SELECT MAX(ciclo) FROM f2_reabertura WHERE escala_id=NEW.escala_id),0)+1 THEN RAISE(ABORT,'ciclo de reabertura fora de sequência') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM f2_reabertura r WHERE r.escala_id=NEW.escala_id AND NOT EXISTS(SELECT 1 FROM f2_ficha_versao v WHERE v.reabertura_id=r.id)) THEN RAISE(ABORT,'reabertura anterior ainda pendente de reassinatura') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM f2_revisao_acao a WHERE a.id=NEW.devolucao_acao_id AND a.acao='devolver' AND a.escala_id=NEW.escala_id) THEN RAISE(ABORT,'reabertura exige devolução registrada da ficha') END;
END;

CREATE TABLE IF NOT EXISTS f2_ficha_versao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  escala_id TEXT NOT NULL REFERENCES escala(id),
  quesito TEXT NOT NULL,
  reabertura_id TEXT NOT NULL UNIQUE REFERENCES f2_reabertura(id),
  versao INTEGER NOT NULL CHECK(versao >= 2),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL CHECK(length(hash) = 64),
  assinatura TEXT NOT NULL CHECK(length(assinatura) = 64),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  UNIQUE(escala_id, versao),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE INDEX IF NOT EXISTS f2_ficha_versao_ap ON f2_ficha_versao(apresentacao_id, quesito);
CREATE TRIGGER IF NOT EXISTS f2_ficha_versao_sem_update BEFORE UPDATE ON f2_ficha_versao BEGIN SELECT RAISE(ABORT,'versão de ficha imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_ficha_versao_sem_delete BEFORE DELETE ON f2_ficha_versao BEGIN SELECT RAISE(ABORT,'versão de ficha imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_ficha_versao_regras BEFORE INSERT ON f2_ficha_versao BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM f2_reabertura r JOIN escala s ON s.id=r.escala_id
    WHERE r.id=NEW.reabertura_id AND r.escala_id=NEW.escala_id AND r.evento_id=NEW.evento_id AND r.apresentacao_id=NEW.apresentacao_id AND r.quesito=NEW.quesito
      AND s.usuario_id=NEW.usuario_id AND NEW.versao=r.versao_anterior+1) THEN RAISE(ABORT,'versão fora da reabertura, de outro avaliador ou fora de sequência') END;
END;

-- v3: decisão da coordenação sobre o TPO SUGERIDO pelo cronômetro. Sem linha "confirmar" vigente nenhum ponto é descontado.
-- segundos, limite e valor sugerido ficam gravados como a pessoa os viu; o valor não pode ser outro senão o da regra
-- (1 ponto por minuto ou fração acima do limite, a mesma conta de descontoTempo() da fase 1).
CREATE TABLE IF NOT EXISTS f2_tpo_decisao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  apresentacao_id TEXT NOT NULL REFERENCES apresentacao_manifesto(id),
  encerramento_id TEXT NOT NULL REFERENCES f2_tablado(id),
  decisao TEXT NOT NULL CHECK(decisao IN ('confirmar','afastar')),
  segundos INTEGER NOT NULL CHECK(segundos >= 0),
  limite_minutos INTEGER NOT NULL CHECK(limite_minutos BETWEEN 5 AND 60),
  sugerido INTEGER NOT NULL CHECK(sugerido >= 1),
  justificativa TEXT CHECK(justificativa IS NULL OR length(justificativa) BETWEEN 1 AND 1000),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  CHECK(decisao = 'confirmar' OR justificativa IS NOT NULL),
  CHECK(segundos > limite_minutos * 60 AND sugerido = (segundos - limite_minutos * 60 + 59) / 60),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE INDEX IF NOT EXISTS f2_tpo_decisao_ap ON f2_tpo_decisao(apresentacao_id);
CREATE TRIGGER IF NOT EXISTS f2_tpo_decisao_sem_update BEFORE UPDATE ON f2_tpo_decisao BEGIN SELECT RAISE(ABORT,'decisão de TPO imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_tpo_decisao_sem_delete BEFORE DELETE ON f2_tpo_decisao BEGIN SELECT RAISE(ABORT,'decisão de TPO imutável'); END;
CREATE TRIGGER IF NOT EXISTS f2_tpo_decisao_regras BEFORE INSERT ON f2_tpo_decisao BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='coordenador') THEN RAISE(ABORT,'decisão de TPO exige coordenação do evento') END;
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM f2_tablado t WHERE t.id=NEW.encerramento_id AND t.acao='encerrar' AND t.apresentacao_id=NEW.apresentacao_id AND t.evento_id=NEW.evento_id
    AND NOT EXISTS(SELECT 1 FROM f2_tablado p WHERE p.apresentacao_id=t.apresentacao_id AND (p.ciclo > t.ciclo OR (p.ciclo = t.ciclo AND p.acao='cancelar')))) THEN RAISE(ABORT,'decisão de TPO exige o encerramento vigente da apresentação') END;
END;
`;

// Idempotente. Deve rodar depois de openDb() da fase 1 (que cria evento, usuario e apresentacao_manifesto).
// Não altera PRAGMA user_version da fase 1, para não competir com a numeração das migrações dela.
export function instalarFase2(db) {
  if (db?.backend === 'postgresql') {
    verificarSchemaFase2(db);
    VERIFICADOS.add(db);
    return adaptarBanco(db);
  }
  const base = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='apresentacao_manifesto'").get();
  if (!base) fail(500, 'Banco da fase 1 ausente ou anterior à v5 (apresentacao_manifesto)');
  // Esquema anterior (rodada 1) registrava 'encerrar_devolucao', que se confundia com confirmação do
  // avaliador. Não há dado real em SQLite de demonstração: recusa explicitamente em vez de migrar em silêncio.
  const antigo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='f2_revisao_acao'").get();
  if (antigo && !antigo.sql.includes('retirar_devolucao')) fail(500, 'Banco com esquema anterior da fase 2 (rodada 1); recrie o banco de demonstração', { code: 'W9_FASE2_ESQUEMA_ANTERIOR' });
  db.exec('BEGIN IMMEDIATE');
  try { db.exec(DDL); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  return db;
}
