// Tabelas aditivas da fase 3 (etapa 3A: inscrição das entidades e gestão das inscrições).
// Nenhuma tabela, gatilho ou coluna da fase 1 ou da fase 2 é alterada: a fase 3 só LÊ evento, usuario e sessao
// e só INSERE contas de perfil 'entidade' (perfil já previsto no CHECK de usuario da fase 1).
// SQLite somente. Levar estas tabelas para o PostgreSQL (schema próprio, manifesto, permissões) depende de alinhamento:
// em PostgreSQL a montagem é recusada com W9_FASE3_PG_PENDENTE, sem tocar no banco.
import { fail } from './erros.js';

export const CODIGO_PG_PENDENTE = 'W9_FASE3_PG_PENDENTE';
export const TABELAS = ['f3_config_inscricao', 'f3_entidade', 'f3_inscricao', 'f3_anexo', 'f3_historico'];

const DDL = `
CREATE TABLE IF NOT EXISTS f3_config_inscricao(
  evento_id TEXT NOT NULL REFERENCES evento(id),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  PRIMARY KEY(evento_id, versao),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_config_sem_update BEFORE UPDATE ON f3_config_inscricao BEGIN SELECT RAISE(ABORT,'configuração imutável: crie nova versão'); END;
CREATE TRIGGER IF NOT EXISTS f3_config_sem_delete BEFORE DELETE ON f3_config_inscricao BEGIN SELECT RAISE(ABORT,'configuração imutável'); END;

CREATE TABLE IF NOT EXISTS f3_entidade(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  usuario_id TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  cidade TEXT NOT NULL,
  regiao TEXT NOT NULL,
  estado TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(evento_id, id),
  UNIQUE(evento_id, nome),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_entidade_perfil BEFORE INSERT ON f3_entidade
  WHEN NOT EXISTS(SELECT 1 FROM usuario WHERE id=NEW.usuario_id AND evento_id=NEW.evento_id AND perfil='entidade')
  BEGIN SELECT RAISE(ABORT,'entidade exige conta de perfil entidade no mesmo evento'); END;
CREATE TRIGGER IF NOT EXISTS f3_entidade_sem_delete BEFORE DELETE ON f3_entidade BEGIN SELECT RAISE(ABORT,'entidade não é apagada'); END;

CREATE TABLE IF NOT EXISTS f3_inscricao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  entidade_id TEXT NOT NULL,
  modalidade TEXT NOT NULL,
  categoria TEXT NOT NULL,
  situacao TEXT NOT NULL CHECK(situacao IN ('rascunho','em_analise','pendencia','aprovada')),
  pagamento TEXT NOT NULL DEFAULT 'pendente' CHECK(pagamento IN ('pendente','comprovante_enviado','confirmado','isento')),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  dados TEXT NOT NULL,
  mensagem TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  enviado_em TEXT,
  aprovado_em TEXT,
  UNIQUE(evento_id, entidade_id, modalidade, categoria),
  FOREIGN KEY(evento_id, entidade_id) REFERENCES f3_entidade(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_inscricao_sem_delete BEFORE DELETE ON f3_inscricao BEGIN SELECT RAISE(ABORT,'inscrição não é apagada'); END;
CREATE TRIGGER IF NOT EXISTS f3_inscricao_versao BEFORE UPDATE ON f3_inscricao WHEN NEW.versao <> OLD.versao + 1
  BEGIN SELECT RAISE(ABORT,'versão da inscrição deve avançar de 1 em 1'); END;
CREATE TRIGGER IF NOT EXISTS f3_inscricao_identidade BEFORE UPDATE OF id, evento_id, entidade_id, modalidade, categoria, criado_em ON f3_inscricao
  BEGIN SELECT RAISE(ABORT,'identidade da inscrição é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_inscricao_aprovada BEFORE UPDATE ON f3_inscricao WHEN OLD.situacao='aprovada'
  BEGIN SELECT RAISE(ABORT,'inscrição aprovada é imutável'); END;

CREATE TABLE IF NOT EXISTS f3_anexo(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  tipo TEXT NOT NULL CHECK(tipo IN ('autorizacao_menor','comprovante_pagamento')),
  referencia TEXT,
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL,
  conteudo BLOB NOT NULL,
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  removido_em TEXT,
  removido_por TEXT,
  CHECK(tipo <> 'autorizacao_menor' OR referencia IS NOT NULL),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_anexo_sem_delete BEFORE DELETE ON f3_anexo BEGIN SELECT RAISE(ABORT,'anexo não é apagado: marque como removido'); END;
CREATE TRIGGER IF NOT EXISTS f3_anexo_conteudo BEFORE UPDATE OF id, evento_id, inscricao_id, tipo, referencia, nome, mime, tamanho, sha256, conteudo, usuario_id, criado_em ON f3_anexo
  BEGIN SELECT RAISE(ABORT,'anexo é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_anexo_remocao BEFORE UPDATE OF removido_em, removido_por ON f3_anexo WHEN OLD.removido_em IS NOT NULL
  BEGIN SELECT RAISE(ABORT,'anexo já removido'); END;

CREATE TABLE IF NOT EXISTS f3_historico(
  evento_id TEXT NOT NULL REFERENCES evento(id),
  inscricao_id TEXT,
  usuario_id TEXT NOT NULL,
  perfil TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhe TEXT NOT NULL,
  em TEXT NOT NULL,
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_historico_sem_update BEFORE UPDATE ON f3_historico BEGIN SELECT RAISE(ABORT,'histórico só aceita inclusão'); END;
CREATE TRIGGER IF NOT EXISTS f3_historico_sem_delete BEFORE DELETE ON f3_historico BEGIN SELECT RAISE(ABORT,'histórico só aceita inclusão'); END;
CREATE INDEX IF NOT EXISTS f3_inscricao_evento ON f3_inscricao(evento_id, situacao);
CREATE INDEX IF NOT EXISTS f3_anexo_inscricao ON f3_anexo(inscricao_id);
CREATE INDEX IF NOT EXISTS f3_historico_inscricao ON f3_historico(inscricao_id);
`;

export function instalarFase3(db) {
  if (db?.backend === 'postgresql') {
    fail(500, 'Fase 3 (etapa 3A) ainda sem schema PostgreSQL: a migração depende de alinhamento com o Will', { code: CODIGO_PG_PENDENTE });
  }
  db.exec(DDL);
  return db;
}
