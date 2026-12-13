// Tabelas aditivas da fase 3 (etapa 3A: inscrição das entidades e gestão das inscrições; etapa 3B: ordem de apresentação;
// etapa 3C: documentos do grupo; etapa 3D: substituição de dançarino e portaria).
// Nenhuma tabela, gatilho ou coluna da fase 1 ou da fase 2 é alterada: a fase 3 só LÊ evento, usuario e sessao
// e só INSERE contas de perfil 'entidade' (perfil já previsto no CHECK de usuario da fase 1).
// SQLite: DDL abaixo, aplicado em instalarFase3. PostgreSQL: schema próprio w9_fase3 (sql/fase3-postgres.sql), aplicado
// pelo proprietário; o runtime só executa DML e instalarFase3 MEDE o schema contra o manifesto e devolve o banco adaptado.
import { verificarSchemaFase3, adaptadorPg } from './esquema-pg.js';

// Mantido por compatibilidade: já não é emitido (tabelas da fase 3 no PostgreSQL, alinhado com o Will em 13/12).
export const CODIGO_PG_PENDENTE = 'W9_FASE3_PG_PENDENTE';
export const TABELAS = ['f3_config_inscricao', 'f3_entidade', 'f3_inscricao', 'f3_anexo', 'f3_historico', 'f3_ordem', 'f3_ordem_posicao', 'f3_ordem_registro', 'f3_documento', 'f3_documento_situacao',
  'f3_substituicao', 'f3_substituicao_anexo', 'f3_substituicao_config', 'f3_cracha', 'f3_portaria_leitura', 'f3_portaria_divergencia', 'f3_portaria_liberacao'];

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

-- Etapa 3B: ordem de apresentação (tela 19). Uma ordem por modalidade e categoria do evento.
-- modo 'sorteio' (rodeios: o sistema sorteia com semente comprometida) ou 'importada' (ENART: ordem oficial do MTG).
-- Publicada, a ordem e as posições ficam travadas. O registro da cerimônia só aceita inclusão.
CREATE TABLE IF NOT EXISTS f3_ordem(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  modalidade TEXT NOT NULL,
  categoria TEXT NOT NULL,
  modo TEXT NOT NULL CHECK(modo IN ('sorteio','importada')),
  situacao TEXT NOT NULL CHECK(situacao IN ('aberta','publicada')),
  semente TEXT,
  compromisso TEXT,
  participantes TEXT NOT NULL,
  regras TEXT NOT NULL,
  inicio TEXT NOT NULL,
  tempo_min INTEGER NOT NULL CHECK(tempo_min BETWEEN 1 AND 180),
  troca_min INTEGER NOT NULL CHECK(troca_min BETWEEN 0 AND 120),
  presentes TEXT NOT NULL,
  versao INTEGER NOT NULL CHECK(versao >= 1),
  criado_em TEXT NOT NULL,
  criado_por TEXT NOT NULL,
  publicado_em TEXT,
  publicado_por TEXT,
  publicado TEXT,
  hash_publicado TEXT,
  UNIQUE(evento_id, modalidade, categoria),
  CHECK((modo='sorteio' AND semente IS NOT NULL AND compromisso IS NOT NULL) OR (modo='importada' AND semente IS NULL AND compromisso IS NULL)),
  CHECK(situacao='aberta' OR (publicado_em IS NOT NULL AND publicado IS NOT NULL AND hash_publicado IS NOT NULL)),
  FOREIGN KEY(evento_id, criado_por) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_ordem_sem_delete BEFORE DELETE ON f3_ordem BEGIN SELECT RAISE(ABORT,'ordem não é apagada'); END;
CREATE TRIGGER IF NOT EXISTS f3_ordem_publicada BEFORE UPDATE ON f3_ordem WHEN OLD.situacao='publicada'
  BEGIN SELECT RAISE(ABORT,'ordem publicada é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_ordem_versao BEFORE UPDATE ON f3_ordem WHEN NEW.versao <> OLD.versao + 1
  BEGIN SELECT RAISE(ABORT,'versão da ordem deve avançar de 1 em 1'); END;
CREATE TRIGGER IF NOT EXISTS f3_ordem_identidade BEFORE UPDATE OF id, evento_id, modalidade, categoria, criado_em, criado_por ON f3_ordem
  BEGIN SELECT RAISE(ABORT,'identidade da ordem é imutável'); END;

CREATE TABLE IF NOT EXISTS f3_ordem_posicao(
  ordem_id TEXT NOT NULL REFERENCES f3_ordem(id),
  posicao INTEGER NOT NULL CHECK(posicao >= 1),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  origem TEXT NOT NULL CHECK(origem IN ('sorteio','importada')),
  sorteio_n INTEGER,
  regra TEXT NOT NULL,
  alerta INTEGER NOT NULL DEFAULT 0 CHECK(alerta IN (0,1)),
  PRIMARY KEY(ordem_id, posicao),
  UNIQUE(ordem_id, inscricao_id)
);
CREATE TRIGGER IF NOT EXISTS f3_posicao_ins BEFORE INSERT ON f3_ordem_posicao
  WHEN (SELECT situacao FROM f3_ordem WHERE id=NEW.ordem_id) IS NOT 'aberta'
  BEGIN SELECT RAISE(ABORT,'ordem publicada é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_posicao_upd BEFORE UPDATE ON f3_ordem_posicao
  WHEN (SELECT situacao FROM f3_ordem WHERE id=OLD.ordem_id) IS NOT 'aberta'
  BEGIN SELECT RAISE(ABORT,'ordem publicada é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_posicao_del BEFORE DELETE ON f3_ordem_posicao
  WHEN (SELECT situacao FROM f3_ordem WHERE id=OLD.ordem_id) IS NOT 'aberta'
  BEGIN SELECT RAISE(ABORT,'ordem publicada é imutável'); END;

CREATE TABLE IF NOT EXISTS f3_ordem_registro(
  ordem_id TEXT NOT NULL REFERENCES f3_ordem(id),
  evento_id TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhe TEXT NOT NULL,
  em TEXT NOT NULL,
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_ordem_registro_sem_update BEFORE UPDATE ON f3_ordem_registro BEGIN SELECT RAISE(ABORT,'registro só aceita inclusão'); END;
CREATE TRIGGER IF NOT EXISTS f3_ordem_registro_sem_delete BEFORE DELETE ON f3_ordem_registro BEGIN SELECT RAISE(ABORT,'registro só aceita inclusão'); END;
CREATE INDEX IF NOT EXISTS f3_ordem_registro_ordem ON f3_ordem_registro(ordem_id);

-- Etapa 3C: documentos do grupo (tela 23). Por ora só o cartão tradicionalista, um por dançarino (referencia = documento
-- normalizado do dançarino na inscrição) com o número dele no MTG. Cada envio é uma versão imutável (conteúdo e sha256
-- guardados, nada é apagado). f3_documento_situacao guarda o estado atual de cada cartão; aprovado fica travado.
CREATE TABLE IF NOT EXISTS f3_documento(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  tipo TEXT NOT NULL,
  referencia TEXT NOT NULL,
  numero INTEGER NOT NULL CHECK(numero >= 1),
  numero_mtg TEXT NOT NULL,
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL,
  conteudo BLOB NOT NULL,
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(inscricao_id, tipo, referencia, numero),
  FOREIGN KEY(evento_id, usuario_id) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_documento_sem_update BEFORE UPDATE ON f3_documento BEGIN SELECT RAISE(ABORT,'documento enviado é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_documento_sem_delete BEFORE DELETE ON f3_documento BEGIN SELECT RAISE(ABORT,'documento enviado não é apagado'); END;

CREATE TABLE IF NOT EXISTS f3_documento_situacao(
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  tipo TEXT NOT NULL,
  referencia TEXT NOT NULL,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  situacao TEXT NOT NULL CHECK(situacao IN ('em_analise','devolvido','aprovado')),
  documento_id TEXT REFERENCES f3_documento(id),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  parecer TEXT,
  decidido_por TEXT,
  decidido_em TEXT,
  atualizado_em TEXT NOT NULL,
  PRIMARY KEY(inscricao_id, tipo, referencia),
  CHECK(documento_id IS NOT NULL),
  CHECK(situacao <> 'devolvido' OR parecer IS NOT NULL)
);
CREATE TRIGGER IF NOT EXISTS f3_docsit_sem_delete BEFORE DELETE ON f3_documento_situacao BEGIN SELECT RAISE(ABORT,'situação de documento não é apagada'); END;
CREATE TRIGGER IF NOT EXISTS f3_docsit_versao BEFORE UPDATE ON f3_documento_situacao WHEN NEW.versao <> OLD.versao + 1
  BEGIN SELECT RAISE(ABORT,'versão do documento deve avançar de 1 em 1'); END;
CREATE TRIGGER IF NOT EXISTS f3_docsit_identidade BEFORE UPDATE OF inscricao_id, tipo, referencia, evento_id ON f3_documento_situacao
  BEGIN SELECT RAISE(ABORT,'identidade do documento é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_docsit_aprovado BEFORE UPDATE ON f3_documento_situacao WHEN OLD.situacao='aprovado'
  BEGIN SELECT RAISE(ABORT,'documento aprovado é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_docsit_documento BEFORE UPDATE OF documento_id ON f3_documento_situacao
  WHEN NEW.documento_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM f3_documento WHERE id=NEW.documento_id AND inscricao_id=NEW.inscricao_id AND tipo=NEW.tipo AND referencia=NEW.referencia)
  BEGIN SELECT RAISE(ABORT,'documento de outra inscrição, tipo ou dançarino'); END;
CREATE TRIGGER IF NOT EXISTS f3_docsit_documento_ins BEFORE INSERT ON f3_documento_situacao
  WHEN NEW.documento_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM f3_documento WHERE id=NEW.documento_id AND inscricao_id=NEW.inscricao_id AND tipo=NEW.tipo AND referencia=NEW.referencia)
  BEGIN SELECT RAISE(ABORT,'documento de outra inscrição, tipo ou dançarino'); END;
CREATE INDEX IF NOT EXISTS f3_documento_inscricao ON f3_documento(inscricao_id, tipo, referencia);
CREATE INDEX IF NOT EXISTS f3_docsit_evento ON f3_documento_situacao(evento_id, situacao);

-- Etapa 3D: substituição de dançarino (tela 22). A inscrição aprovada continua imutável: a lista vigente do grupo é a da
-- inscrição com as substituições APROVADAS aplicadas em ordem. Pedido decidido (aprovado ou cancelado) é imutável.
CREATE TABLE IF NOT EXISTS f3_substituicao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  sai_ref TEXT NOT NULL,
  sai TEXT NOT NULL,
  entra TEXT NOT NULL,
  entra_ref TEXT NOT NULL,
  motivo TEXT NOT NULL,
  situacao TEXT NOT NULL CHECK(situacao IN ('em_analise','ajuste','aprovada','cancelada')),
  fora_do_prazo INTEGER NOT NULL CHECK(fora_do_prazo IN (0,1)),
  mensagem TEXT,
  versao INTEGER NOT NULL CHECK(versao >= 1),
  sequencia INTEGER,
  criado_por TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  decidido_por TEXT,
  decidido_em TEXT,
  CHECK(situacao <> 'aprovada' OR (sequencia IS NOT NULL AND decidido_em IS NOT NULL)),
  FOREIGN KEY(evento_id, criado_por) REFERENCES usuario(evento_id, id)
);
CREATE TRIGGER IF NOT EXISTS f3_subst_sem_delete BEFORE DELETE ON f3_substituicao BEGIN SELECT RAISE(ABORT,'pedido de substituição não é apagado'); END;
CREATE TRIGGER IF NOT EXISTS f3_subst_decidida BEFORE UPDATE ON f3_substituicao WHEN OLD.situacao IN ('aprovada','cancelada')
  BEGIN SELECT RAISE(ABORT,'pedido de substituição decidido é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_subst_versao BEFORE UPDATE ON f3_substituicao WHEN NEW.versao <> OLD.versao + 1
  BEGIN SELECT RAISE(ABORT,'versão do pedido deve avançar de 1 em 1'); END;
CREATE TRIGGER IF NOT EXISTS f3_subst_identidade BEFORE UPDATE OF id, evento_id, inscricao_id, sai_ref, sai, entra, entra_ref, motivo, criado_por, criado_em, fora_do_prazo ON f3_substituicao
  BEGIN SELECT RAISE(ABORT,'conteúdo do pedido é imutável'); END;
CREATE UNIQUE INDEX IF NOT EXISTS f3_subst_sequencia ON f3_substituicao(inscricao_id, sequencia) WHERE sequencia IS NOT NULL;
CREATE INDEX IF NOT EXISTS f3_subst_inscricao ON f3_substituicao(inscricao_id, situacao);

CREATE TABLE IF NOT EXISTS f3_substituicao_anexo(
  id TEXT PRIMARY KEY,
  substituicao_id TEXT NOT NULL REFERENCES f3_substituicao(id),
  tipo TEXT NOT NULL CHECK(tipo IN ('comprovante','autorizacao_menor')),
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL,
  conteudo BLOB NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(substituicao_id, tipo)
);
CREATE TRIGGER IF NOT EXISTS f3_subst_anexo_sem_update BEFORE UPDATE ON f3_substituicao_anexo BEGIN SELECT RAISE(ABORT,'anexo do pedido é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_subst_anexo_sem_delete BEFORE DELETE ON f3_substituicao_anexo BEGIN SELECT RAISE(ABORT,'anexo do pedido não é apagado'); END;

CREATE TABLE IF NOT EXISTS f3_substituicao_config(
  evento_id TEXT PRIMARY KEY REFERENCES evento(id),
  limite INTEGER CHECK(limite IS NULL OR limite BETWEEN 0 AND 80),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  atualizado_por TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS f3_subst_config_versao BEFORE UPDATE ON f3_substituicao_config WHEN NEW.versao <> OLD.versao + 1
  BEGIN SELECT RAISE(ABORT,'versão deve avançar de 1 em 1'); END;

-- Etapa 3D: portaria (tela 21). Crachá numerado por pessoa da lista vigente; crachá de quem saiu fica inativo (não é apagado).
-- Leituras, divergências e liberações ficam registradas; decisão de divergência e liberação do grupo são imutáveis.
CREATE TABLE IF NOT EXISTS f3_cracha(
  evento_id TEXT NOT NULL REFERENCES evento(id),
  numero INTEGER NOT NULL CHECK(numero >= 1),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  pessoa_ref TEXT NOT NULL,
  nome TEXT NOT NULL,
  funcao TEXT NOT NULL CHECK(funcao IN ('peao','prenda','musico','patrao','instrutor')),
  ativo INTEGER NOT NULL CHECK(ativo IN (0,1)),
  criado_em TEXT NOT NULL,
  inativado_em TEXT,
  motivo_inativacao TEXT,
  PRIMARY KEY(evento_id, numero)
);
CREATE TRIGGER IF NOT EXISTS f3_cracha_sem_delete BEFORE DELETE ON f3_cracha BEGIN SELECT RAISE(ABORT,'crachá não é apagado'); END;
CREATE TRIGGER IF NOT EXISTS f3_cracha_identidade BEFORE UPDATE OF evento_id, numero, inscricao_id, pessoa_ref, nome, funcao, criado_em ON f3_cracha
  BEGIN SELECT RAISE(ABORT,'crachá é imutável: inative e emita outro'); END;
CREATE TRIGGER IF NOT EXISTS f3_cracha_inativo BEFORE UPDATE ON f3_cracha WHEN OLD.ativo = 0
  BEGIN SELECT RAISE(ABORT,'crachá inativo não volta'); END;
CREATE UNIQUE INDEX IF NOT EXISTS f3_cracha_ativo ON f3_cracha(inscricao_id, pessoa_ref) WHERE ativo = 1;

CREATE TABLE IF NOT EXISTS f3_portaria_leitura(
  evento_id TEXT NOT NULL REFERENCES evento(id),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  cracha_numero INTEGER NOT NULL,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  PRIMARY KEY(evento_id, cracha_numero),
  FOREIGN KEY(evento_id, cracha_numero) REFERENCES f3_cracha(evento_id, numero)
);
CREATE TRIGGER IF NOT EXISTS f3_leitura_sem_update BEFORE UPDATE ON f3_portaria_leitura BEGIN SELECT RAISE(ABORT,'leitura só aceita inclusão'); END;
CREATE TRIGGER IF NOT EXISTS f3_leitura_sem_delete BEFORE DELETE ON f3_portaria_leitura BEGIN SELECT RAISE(ABORT,'leitura só aceita inclusão'); END;

CREATE TABLE IF NOT EXISTS f3_portaria_divergencia(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL REFERENCES evento(id),
  inscricao_id TEXT NOT NULL REFERENCES f3_inscricao(id),
  nome TEXT NOT NULL,
  codigo TEXT,
  detalhe TEXT NOT NULL,
  situacao TEXT NOT NULL CHECK(situacao IN ('aberta','impedida','liberada')),
  justificativa TEXT,
  criado_por TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  decidido_por TEXT,
  decidido_em TEXT,
  CHECK(situacao <> 'liberada' OR justificativa IS NOT NULL)
);
CREATE TRIGGER IF NOT EXISTS f3_div_sem_delete BEFORE DELETE ON f3_portaria_divergencia BEGIN SELECT RAISE(ABORT,'divergência não é apagada'); END;
CREATE TRIGGER IF NOT EXISTS f3_div_decidida BEFORE UPDATE ON f3_portaria_divergencia WHEN OLD.situacao <> 'aberta'
  BEGIN SELECT RAISE(ABORT,'divergência decidida é imutável'); END;

CREATE TABLE IF NOT EXISTS f3_portaria_liberacao(
  inscricao_id TEXT PRIMARY KEY REFERENCES f3_inscricao(id),
  evento_id TEXT NOT NULL REFERENCES evento(id),
  resumo TEXT NOT NULL,
  observacao TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS f3_liberacao_sem_update BEFORE UPDATE ON f3_portaria_liberacao BEGIN SELECT RAISE(ABORT,'liberação é imutável'); END;
CREATE TRIGGER IF NOT EXISTS f3_liberacao_sem_delete BEFORE DELETE ON f3_portaria_liberacao BEGIN SELECT RAISE(ABORT,'liberação é imutável'); END;
`;

const RAIZ = Symbol('w9.fase3.raiz');

// Devolve o banco que a fase 3 deve usar: o próprio SQLite (tabelas criadas aqui) ou, em PostgreSQL, o banco da fase 1
// envolto no adaptador (depois de medir o schema w9_fase3 contra o manifesto). Idempotente.
export function instalarFase3(db) {
  if (db?.backend !== 'postgresql') { db.exec(DDL); return db; }
  if (db[RAIZ]) return db;
  verificarSchemaFase3(db);
  const pg = adaptadorPg(TABELAS);
  return new Proxy(db, {
    get(alvo, prop) {
      if (prop === RAIZ) return alvo;
      if (prop === 'prepare') return sql => pg.preparar(alvo, sql);
      const v = alvo[prop];
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
}

// Conta de login da entidade (perfil 'entidade' da fase 1). No PostgreSQL o papel de runtime não tem INSERT em
// w9_avaliacao.usuario: a conta é criada pela função w9_fase3.f3_criar_conta_entidade (só perfil 'entidade').
export function criarContaEntidade(db, { id, eventoId, nome, login, hash }) {
  if (db.backend === 'postgresql') db.prepare('SELECT f3_criar_conta_entidade(?,?,?,?,?) AS ok').get(id, eventoId, nome, login, hash);
  else db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run(id, eventoId, nome, login, hash, 'entidade', null);
}

// Conta de login da portaria (perfil 'portaria', fase 1 v9). No PostgreSQL, pela função w9_fase3.f3_criar_conta_portaria
// (schema v2), que só cria conta desse perfil, pelo mesmo motivo da conta da entidade.
export function criarContaPortaria(db, { id, eventoId, nome, login, hash }) {
  if (db.backend === 'postgresql') db.prepare('SELECT f3_criar_conta_portaria(?,?,?,?,?) AS ok').get(id, eventoId, nome, login, hash);
  else db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run(id, eventoId, nome, login, hash, 'portaria', null);
}
