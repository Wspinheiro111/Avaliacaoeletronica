// Tabelas aditivas da fase 2. Nenhuma tabela, gatilho ou coluna da fase 1 é alterada.
// Somente SQLite (backend de demonstração da fase 1). O runtime PostgreSQL da fase 1 confere
// um manifesto de schema (v8) e recusa DDL; a migração equivalente da fase 2 depende de
// alinhamento com a Frente A (ver docs/W9-FASE2-DESENVOLVIMENTO.md, dependência D1).
import { fail } from './erros.js';

export const CODIGO_MIGRACAO_PENDENTE = 'W9_FASE2_MIGRACAO_PG_PENDENTE';

export function exigirSqlite(db) {
  if (db?.backend === 'postgresql') {
    fail(503, 'Fase 2 ainda sem migração PostgreSQL homologada', { code: CODIGO_MIGRACAO_PENDENTE });
  }
}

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
`;

// Idempotente. Deve rodar depois de openDb() da fase 1 (que cria evento, usuario e apresentacao_manifesto).
// Não altera PRAGMA user_version da fase 1, para não competir com a numeração das migrações dela.
export function instalarFase2(db) {
  exigirSqlite(db);
  const base = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='apresentacao_manifesto'").get();
  if (!base) fail(500, 'Banco da fase 1 ausente ou anterior à v5 (apresentacao_manifesto)');
  // Esquema anterior (rodada 1) registrava 'encerrar_devolucao', que se confundia com confirmação do
  // avaliador. Não há dado real em SQLite de demonstração: recusa explicitamente em vez de migrar em silêncio.
  const antigo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='f2_revisao_acao'").get();
  if (antigo && !antigo.sql.includes('retirar_devolucao')) fail(500, 'Banco com esquema anterior da fase 2 (rodada 1); recrie o banco de demonstração', { code: 'W9_FASE2_ESQUEMA_ANTERIOR' });
  db.exec('BEGIN IMMEDIATE');
  try { db.exec(DDL); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}
