-- W9 fase 3 (etapas 3A a 3D: inscrição, ordem, documentos, substituição e portaria): tabelas em schema PRÓPRIO do PostgreSQL.
-- Mesmo desenho da fase 2 (w9_fase2): aplicar no banco isolado, pelo proprietário do schema w9_avaliacao, DEPOIS da fase 1
-- e da fase 2. Cobre SOMENTE PostgreSQL 16. É a base (v1); com sql/fase3-postgres-v2.sql confere com sql/schema-fase3-postgres-v2.json.
-- Não altera nenhum objeto de w9_avaliacao nem de w9_fase2: não há chave estrangeira entre schemas (ela acrescentaria
-- gatilhos referenciais às tabelas da fase 1 e mudaria o manifesto v8 dela). A integridade com evento e usuario é feita por
-- gatilho (f3_validar_referencias), que apenas LÊ a fase 1.
-- Diferenças em relação ao SQLite (src/esquema.js), todas absorvidas por src/esquema-pg.js:
--   * arquivos (coluna conteudo) ficam em TEXT base64; o banco confere tamanho e sha256 do conteúdo decodificado;
--   * as tabelas que o código ordena por rowid têm a coluna seq (identity), usada no lugar do rowid;
--   * a conta de login da entidade (perfil 'entidade' da fase 1) é criada pela função f3_criar_conta_entidade
--     (SECURITY DEFINER), porque o papel de runtime da fase 1 não tem INSERT em w9_avaliacao.usuario e o manifesto v8
--     da fase 1 não muda. A função só cria conta de perfil 'entidade', em evento existente.
-- Reversão: sql/fase3-postgres-reverter.sql (remove SOMENTE o schema w9_fase3; fases 1 e 2 intactas).
BEGIN;
CREATE SCHEMA w9_fase3;
REVOKE ALL ON SCHEMA w9_fase3 FROM PUBLIC;

CREATE TABLE w9_fase3.f3_config_inscricao(
  evento_id TEXT NOT NULL,
  versao INTEGER NOT NULL CHECK(versao >= 1),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  PRIMARY KEY(evento_id, versao),
  CHECK(hash = encode(sha256(convert_to(payload, 'UTF8')), 'hex'))
);

CREATE TABLE w9_fase3.f3_entidade(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  usuario_id TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  cidade TEXT NOT NULL,
  regiao TEXT NOT NULL,
  estado TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(evento_id, id),
  UNIQUE(evento_id, nome)
);

CREATE TABLE w9_fase3.f3_inscricao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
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
  FOREIGN KEY(evento_id, entidade_id) REFERENCES w9_fase3.f3_entidade(evento_id, id)
);
CREATE INDEX f3_inscricao_evento ON w9_fase3.f3_inscricao(evento_id, situacao);

CREATE TABLE w9_fase3.f3_anexo(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  tipo TEXT NOT NULL CHECK(tipo IN ('autorizacao_menor','comprovante_pagamento')),
  referencia TEXT,
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  conteudo TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  removido_em TEXT,
  removido_por TEXT,
  CHECK(tipo <> 'autorizacao_menor' OR referencia IS NOT NULL),
  CHECK(tamanho = octet_length(decode(conteudo, 'base64')) AND sha256 = encode(sha256(decode(conteudo, 'base64')), 'hex'))
);
CREATE INDEX f3_anexo_inscricao ON w9_fase3.f3_anexo(inscricao_id);

CREATE TABLE w9_fase3.f3_historico(
  evento_id TEXT NOT NULL,
  inscricao_id TEXT,
  usuario_id TEXT NOT NULL,
  perfil TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhe TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX f3_historico_inscricao ON w9_fase3.f3_historico(inscricao_id);

-- Etapa 3B: ordem de apresentação.
CREATE TABLE w9_fase3.f3_ordem(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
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
  CHECK(situacao='aberta' OR (publicado_em IS NOT NULL AND publicado IS NOT NULL AND hash_publicado IS NOT NULL))
);

CREATE TABLE w9_fase3.f3_ordem_posicao(
  ordem_id TEXT NOT NULL REFERENCES w9_fase3.f3_ordem(id),
  posicao INTEGER NOT NULL CHECK(posicao >= 1),
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  origem TEXT NOT NULL CHECK(origem IN ('sorteio','importada')),
  sorteio_n INTEGER,
  regra TEXT NOT NULL,
  alerta INTEGER NOT NULL DEFAULT 0 CHECK(alerta IN (0,1)),
  PRIMARY KEY(ordem_id, posicao),
  UNIQUE(ordem_id, inscricao_id)
);

CREATE TABLE w9_fase3.f3_ordem_registro(
  ordem_id TEXT NOT NULL REFERENCES w9_fase3.f3_ordem(id),
  evento_id TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhe TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX f3_ordem_registro_ordem ON w9_fase3.f3_ordem_registro(ordem_id);

-- Etapa 3C: documentos do grupo (cartão tradicionalista, um por dançarino).
CREATE TABLE w9_fase3.f3_documento(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  tipo TEXT NOT NULL,
  referencia TEXT NOT NULL,
  numero INTEGER NOT NULL CHECK(numero >= 1),
  numero_mtg TEXT NOT NULL,
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  conteudo TEXT NOT NULL,
  usuario_id TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(inscricao_id, tipo, referencia, numero),
  CHECK(tamanho = octet_length(decode(conteudo, 'base64')) AND sha256 = encode(sha256(decode(conteudo, 'base64')), 'hex'))
);
CREATE INDEX f3_documento_inscricao ON w9_fase3.f3_documento(inscricao_id, tipo, referencia);

CREATE TABLE w9_fase3.f3_documento_situacao(
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  tipo TEXT NOT NULL,
  referencia TEXT NOT NULL,
  evento_id TEXT NOT NULL,
  situacao TEXT NOT NULL CHECK(situacao IN ('em_analise','devolvido','aprovado')),
  documento_id TEXT REFERENCES w9_fase3.f3_documento(id),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  parecer TEXT,
  decidido_por TEXT,
  decidido_em TEXT,
  atualizado_em TEXT NOT NULL,
  PRIMARY KEY(inscricao_id, tipo, referencia),
  CHECK(documento_id IS NOT NULL),
  CHECK(situacao <> 'devolvido' OR parecer IS NOT NULL)
);
CREATE INDEX f3_docsit_evento ON w9_fase3.f3_documento_situacao(evento_id, situacao);

-- Etapa 3D: substituição de dançarino.
CREATE TABLE w9_fase3.f3_substituicao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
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
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  CHECK(situacao <> 'aprovada' OR (sequencia IS NOT NULL AND decidido_em IS NOT NULL))
);
CREATE UNIQUE INDEX f3_subst_sequencia ON w9_fase3.f3_substituicao(inscricao_id, sequencia) WHERE sequencia IS NOT NULL;
CREATE INDEX f3_subst_inscricao ON w9_fase3.f3_substituicao(inscricao_id, situacao);

CREATE TABLE w9_fase3.f3_substituicao_anexo(
  id TEXT PRIMARY KEY,
  substituicao_id TEXT NOT NULL REFERENCES w9_fase3.f3_substituicao(id),
  tipo TEXT NOT NULL CHECK(tipo IN ('comprovante','autorizacao_menor')),
  nome TEXT NOT NULL,
  mime TEXT NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
  tamanho INTEGER NOT NULL CHECK(tamanho > 0),
  sha256 TEXT NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  conteudo TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE(substituicao_id, tipo),
  CHECK(tamanho = octet_length(decode(conteudo, 'base64')) AND sha256 = encode(sha256(decode(conteudo, 'base64')), 'hex'))
);

CREATE TABLE w9_fase3.f3_substituicao_config(
  evento_id TEXT PRIMARY KEY,
  limite INTEGER CHECK(limite IS NULL OR limite BETWEEN 0 AND 80),
  versao INTEGER NOT NULL CHECK(versao >= 1),
  atualizado_por TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

-- Etapa 3D: portaria.
CREATE TABLE w9_fase3.f3_cracha(
  evento_id TEXT NOT NULL,
  numero INTEGER NOT NULL CHECK(numero >= 1),
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  pessoa_ref TEXT NOT NULL,
  nome TEXT NOT NULL,
  funcao TEXT NOT NULL CHECK(funcao IN ('peao','prenda','musico','patrao','instrutor')),
  ativo INTEGER NOT NULL CHECK(ativo IN (0,1)),
  criado_em TEXT NOT NULL,
  inativado_em TEXT,
  motivo_inativacao TEXT,
  PRIMARY KEY(evento_id, numero)
);
CREATE UNIQUE INDEX f3_cracha_ativo ON w9_fase3.f3_cracha(inscricao_id, pessoa_ref) WHERE ativo = 1;

CREATE TABLE w9_fase3.f3_portaria_leitura(
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  cracha_numero INTEGER NOT NULL,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  PRIMARY KEY(evento_id, cracha_numero),
  FOREIGN KEY(evento_id, cracha_numero) REFERENCES w9_fase3.f3_cracha(evento_id, numero)
);

CREATE TABLE w9_fase3.f3_portaria_divergencia(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  inscricao_id TEXT NOT NULL REFERENCES w9_fase3.f3_inscricao(id),
  nome TEXT NOT NULL,
  codigo TEXT,
  detalhe TEXT NOT NULL,
  situacao TEXT NOT NULL CHECK(situacao IN ('aberta','impedida','liberada')),
  justificativa TEXT,
  criado_por TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  decidido_por TEXT,
  decidido_em TEXT,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  CHECK(situacao <> 'liberada' OR justificativa IS NOT NULL)
);

CREATE TABLE w9_fase3.f3_portaria_liberacao(
  inscricao_id TEXT PRIMARY KEY REFERENCES w9_fase3.f3_inscricao(id),
  evento_id TEXT NOT NULL,
  resumo TEXT NOT NULL,
  observacao TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL
);

-- ------------------------------------------------------------------ funções dos gatilhos (só LEEM a fase 1)

-- Referência ao evento e, para cada coluna nomeada nos argumentos do gatilho, a um usuário do MESMO evento
-- (equivale às FOREIGN KEY(evento_id, coluna) REFERENCES usuario(evento_id, id) do SQLite).
CREATE FUNCTION w9_fase3.f3_validar_referencias() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
DECLARE
  j jsonb := to_jsonb(NEW);
  col text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.evento e WHERE e.id = j->>'evento_id') THEN
    RAISE EXCEPTION 'W9 fase 3: evento inexistente' USING ERRCODE = '23503';
  END IF;
  FOREACH col IN ARRAY COALESCE(TG_ARGV, '{}'::text[]) LOOP
    IF j->>col IS NOT NULL AND NOT EXISTS (SELECT 1 FROM w9_avaliacao.usuario u WHERE u.evento_id = j->>'evento_id' AND u.id = j->>col) THEN
      RAISE EXCEPTION 'W9 fase 3: usuário fora do evento (%)', col USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN NEW;
END $w9$;

-- Recusa incondicional (a condição, quando há, fica no WHEN do gatilho). Mensagem no primeiro argumento.
CREATE FUNCTION w9_fase3.f3_recusar() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  RAISE EXCEPTION 'W9 fase 3: %', COALESCE(TG_ARGV[0], 'operação recusada') USING ERRCODE = '23514';
END $w9$;

CREATE FUNCTION w9_fase3.f3_entidade_perfil() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.usuario u WHERE u.id = NEW.usuario_id AND u.evento_id = NEW.evento_id AND u.perfil = 'entidade') THEN
    RAISE EXCEPTION 'W9 fase 3: entidade exige conta de perfil entidade no mesmo evento' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $w9$;

-- Posições só mudam enquanto a ordem está aberta (inclusão, alteração e exclusão).
CREATE FUNCTION w9_fase3.f3_posicao_ordem_aberta() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
DECLARE
  alvo text := CASE WHEN TG_OP = 'INSERT' THEN NEW.ordem_id ELSE OLD.ordem_id END;
BEGIN
  IF (SELECT o.situacao FROM w9_fase3.f3_ordem o WHERE o.id = alvo) IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'W9 fase 3: ordem publicada é imutável' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $w9$;

CREATE FUNCTION w9_fase3.f3_docsit_documento() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NEW.documento_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM w9_fase3.f3_documento d WHERE d.id = NEW.documento_id
      AND d.inscricao_id = NEW.inscricao_id AND d.tipo = NEW.tipo AND d.referencia = NEW.referencia) THEN
    RAISE EXCEPTION 'W9 fase 3: documento de outra inscrição, tipo ou dançarino' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $w9$;

-- Conta de login da entidade (perfil 'entidade' da fase 1, já previsto no CHECK de usuario). Única escrita da fase 3 em
-- w9_avaliacao: SECURITY DEFINER para não conceder INSERT em usuario ao papel de runtime (manifesto v8 da fase 1 intacto).
CREATE FUNCTION w9_fase3.f3_criar_conta_entidade(p_id text, p_evento text, p_nome text, p_login text, p_hash text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $w9$
BEGIN
  IF p_id IS NULL OR p_evento IS NULL OR p_nome IS NULL OR p_login IS NULL OR p_hash IS NULL THEN
    RAISE EXCEPTION 'W9 fase 3: dados da conta incompletos' USING ERRCODE = '23502';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.evento e WHERE e.id = p_evento) THEN
    RAISE EXCEPTION 'W9 fase 3: evento inexistente' USING ERRCODE = '23503';
  END IF;
  INSERT INTO w9_avaliacao.usuario(id, evento_id, nome, login, hash, perfil, quesito)
    VALUES (p_id, p_evento, p_nome, p_login, p_hash, 'entidade', NULL);
  RETURN 1;
END $w9$;

-- ------------------------------------------------------------------ gatilhos (mesmas regras do SQLite)

CREATE TRIGGER f3_config_ref BEFORE INSERT ON w9_fase3.f3_config_inscricao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_config_sem_update BEFORE UPDATE ON w9_fase3.f3_config_inscricao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('configuração imutável: crie nova versão');
CREATE TRIGGER f3_config_sem_delete BEFORE DELETE ON w9_fase3.f3_config_inscricao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('configuração imutável');

CREATE TRIGGER f3_entidade_ref BEFORE INSERT ON w9_fase3.f3_entidade FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_entidade_perfil BEFORE INSERT ON w9_fase3.f3_entidade FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_entidade_perfil();
CREATE TRIGGER f3_entidade_sem_delete BEFORE DELETE ON w9_fase3.f3_entidade FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('entidade não é apagada');

CREATE TRIGGER f3_inscricao_ref BEFORE INSERT ON w9_fase3.f3_inscricao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias();
CREATE TRIGGER f3_inscricao_sem_delete BEFORE DELETE ON w9_fase3.f3_inscricao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('inscrição não é apagada');
CREATE TRIGGER f3_inscricao_versao BEFORE UPDATE ON w9_fase3.f3_inscricao FOR EACH ROW WHEN (NEW.versao <> OLD.versao + 1)
  EXECUTE FUNCTION w9_fase3.f3_recusar('versão da inscrição deve avançar de 1 em 1');
CREATE TRIGGER f3_inscricao_identidade BEFORE UPDATE OF id, evento_id, entidade_id, modalidade, categoria, criado_em ON w9_fase3.f3_inscricao
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('identidade da inscrição é imutável');
CREATE TRIGGER f3_inscricao_aprovada BEFORE UPDATE ON w9_fase3.f3_inscricao FOR EACH ROW WHEN (OLD.situacao = 'aprovada')
  EXECUTE FUNCTION w9_fase3.f3_recusar('inscrição aprovada é imutável');

CREATE TRIGGER f3_anexo_ref BEFORE INSERT ON w9_fase3.f3_anexo FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_anexo_sem_delete BEFORE DELETE ON w9_fase3.f3_anexo FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('anexo não é apagado: marque como removido');
CREATE TRIGGER f3_anexo_conteudo BEFORE UPDATE OF id, evento_id, inscricao_id, tipo, referencia, nome, mime, tamanho, sha256, conteudo, usuario_id, criado_em ON w9_fase3.f3_anexo
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('anexo é imutável');
CREATE TRIGGER f3_anexo_remocao BEFORE UPDATE OF removido_em, removido_por ON w9_fase3.f3_anexo FOR EACH ROW WHEN (OLD.removido_em IS NOT NULL)
  EXECUTE FUNCTION w9_fase3.f3_recusar('anexo já removido');

CREATE TRIGGER f3_historico_ref BEFORE INSERT ON w9_fase3.f3_historico FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_historico_imutavel BEFORE UPDATE OR DELETE ON w9_fase3.f3_historico FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('histórico só aceita inclusão');

CREATE TRIGGER f3_ordem_ref BEFORE INSERT ON w9_fase3.f3_ordem FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('criado_por');
CREATE TRIGGER f3_ordem_sem_delete BEFORE DELETE ON w9_fase3.f3_ordem FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('ordem não é apagada');
CREATE TRIGGER f3_ordem_publicada BEFORE UPDATE ON w9_fase3.f3_ordem FOR EACH ROW WHEN (OLD.situacao = 'publicada')
  EXECUTE FUNCTION w9_fase3.f3_recusar('ordem publicada é imutável');
CREATE TRIGGER f3_ordem_versao BEFORE UPDATE ON w9_fase3.f3_ordem FOR EACH ROW WHEN (NEW.versao <> OLD.versao + 1)
  EXECUTE FUNCTION w9_fase3.f3_recusar('versão da ordem deve avançar de 1 em 1');
CREATE TRIGGER f3_ordem_identidade BEFORE UPDATE OF id, evento_id, modalidade, categoria, criado_em, criado_por ON w9_fase3.f3_ordem
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('identidade da ordem é imutável');

CREATE TRIGGER f3_posicao_aberta BEFORE INSERT OR UPDATE OR DELETE ON w9_fase3.f3_ordem_posicao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_posicao_ordem_aberta();

CREATE TRIGGER f3_ordem_registro_ref BEFORE INSERT ON w9_fase3.f3_ordem_registro FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_ordem_registro_imutavel BEFORE UPDATE OR DELETE ON w9_fase3.f3_ordem_registro FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('registro só aceita inclusão');

CREATE TRIGGER f3_documento_ref BEFORE INSERT ON w9_fase3.f3_documento FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_documento_sem_update BEFORE UPDATE ON w9_fase3.f3_documento FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('documento enviado é imutável');
CREATE TRIGGER f3_documento_sem_delete BEFORE DELETE ON w9_fase3.f3_documento FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('documento enviado não é apagado');

CREATE TRIGGER f3_docsit_ref BEFORE INSERT ON w9_fase3.f3_documento_situacao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias();
CREATE TRIGGER f3_docsit_sem_delete BEFORE DELETE ON w9_fase3.f3_documento_situacao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('situação de documento não é apagada');
CREATE TRIGGER f3_docsit_versao BEFORE UPDATE ON w9_fase3.f3_documento_situacao FOR EACH ROW WHEN (NEW.versao <> OLD.versao + 1)
  EXECUTE FUNCTION w9_fase3.f3_recusar('versão do documento deve avançar de 1 em 1');
CREATE TRIGGER f3_docsit_identidade BEFORE UPDATE OF inscricao_id, tipo, referencia, evento_id ON w9_fase3.f3_documento_situacao
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('identidade do documento é imutável');
CREATE TRIGGER f3_docsit_aprovado BEFORE UPDATE ON w9_fase3.f3_documento_situacao FOR EACH ROW WHEN (OLD.situacao = 'aprovado')
  EXECUTE FUNCTION w9_fase3.f3_recusar('documento aprovado é imutável');
CREATE TRIGGER f3_docsit_documento BEFORE INSERT OR UPDATE OF documento_id ON w9_fase3.f3_documento_situacao
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_docsit_documento();

CREATE TRIGGER f3_subst_ref BEFORE INSERT ON w9_fase3.f3_substituicao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('criado_por');
CREATE TRIGGER f3_subst_sem_delete BEFORE DELETE ON w9_fase3.f3_substituicao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('pedido de substituição não é apagado');
CREATE TRIGGER f3_subst_decidida BEFORE UPDATE ON w9_fase3.f3_substituicao FOR EACH ROW WHEN (OLD.situacao IN ('aprovada','cancelada'))
  EXECUTE FUNCTION w9_fase3.f3_recusar('pedido de substituição decidido é imutável');
CREATE TRIGGER f3_subst_versao BEFORE UPDATE ON w9_fase3.f3_substituicao FOR EACH ROW WHEN (NEW.versao <> OLD.versao + 1)
  EXECUTE FUNCTION w9_fase3.f3_recusar('versão do pedido deve avançar de 1 em 1');
CREATE TRIGGER f3_subst_identidade BEFORE UPDATE OF id, evento_id, inscricao_id, sai_ref, sai, entra, entra_ref, motivo, criado_por, criado_em, fora_do_prazo ON w9_fase3.f3_substituicao
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('conteúdo do pedido é imutável');

CREATE TRIGGER f3_subst_anexo_sem_update BEFORE UPDATE ON w9_fase3.f3_substituicao_anexo FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('anexo do pedido é imutável');
CREATE TRIGGER f3_subst_anexo_sem_delete BEFORE DELETE ON w9_fase3.f3_substituicao_anexo FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('anexo do pedido não é apagado');

CREATE TRIGGER f3_subst_config_ref BEFORE INSERT ON w9_fase3.f3_substituicao_config FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias();
CREATE TRIGGER f3_subst_config_versao BEFORE UPDATE ON w9_fase3.f3_substituicao_config FOR EACH ROW WHEN (NEW.versao <> OLD.versao + 1)
  EXECUTE FUNCTION w9_fase3.f3_recusar('versão deve avançar de 1 em 1');
CREATE TRIGGER f3_subst_config_sem_delete BEFORE DELETE ON w9_fase3.f3_substituicao_config FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('configuração não é apagada');

CREATE TRIGGER f3_cracha_ref BEFORE INSERT ON w9_fase3.f3_cracha FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias();
CREATE TRIGGER f3_cracha_sem_delete BEFORE DELETE ON w9_fase3.f3_cracha FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('crachá não é apagado');
CREATE TRIGGER f3_cracha_identidade BEFORE UPDATE OF evento_id, numero, inscricao_id, pessoa_ref, nome, funcao, criado_em ON w9_fase3.f3_cracha
  FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('crachá é imutável: inative e emita outro');
CREATE TRIGGER f3_cracha_inativo BEFORE UPDATE ON w9_fase3.f3_cracha FOR EACH ROW WHEN (OLD.ativo = 0)
  EXECUTE FUNCTION w9_fase3.f3_recusar('crachá inativo não volta');

CREATE TRIGGER f3_leitura_ref BEFORE INSERT ON w9_fase3.f3_portaria_leitura FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_leitura_imutavel BEFORE UPDATE OR DELETE ON w9_fase3.f3_portaria_leitura FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('leitura só aceita inclusão');

CREATE TRIGGER f3_div_ref BEFORE INSERT ON w9_fase3.f3_portaria_divergencia FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('criado_por');
CREATE TRIGGER f3_div_sem_delete BEFORE DELETE ON w9_fase3.f3_portaria_divergencia FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('divergência não é apagada');
CREATE TRIGGER f3_div_decidida BEFORE UPDATE ON w9_fase3.f3_portaria_divergencia FOR EACH ROW WHEN (OLD.situacao <> 'aberta')
  EXECUTE FUNCTION w9_fase3.f3_recusar('divergência decidida é imutável');

CREATE TRIGGER f3_liberacao_ref BEFORE INSERT ON w9_fase3.f3_portaria_liberacao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_validar_referencias('usuario_id');
CREATE TRIGGER f3_liberacao_imutavel BEFORE UPDATE OR DELETE ON w9_fase3.f3_portaria_liberacao FOR EACH ROW EXECUTE FUNCTION w9_fase3.f3_recusar('liberação é imutável');

-- TRUNCATE nunca: em nenhuma tabela da fase 3.
DO $w9$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'w9_fase3' AND c.relkind = 'r' LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON w9_fase3.%I FOR EACH STATEMENT EXECUTE FUNCTION w9_fase3.f3_recusar(%L)',
      t || '_sem_truncate', t, 'TRUNCATE recusado');
  END LOOP;
END $w9$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase3 FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase3 FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase3 FROM PUBLIC;
-- Projetos Supabase com privilégios padrão antigos: nenhum papel da Data API enxerga este schema.
DO $w9$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA w9_fase3 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase3 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase3 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase3 FROM %I', r);
    END IF;
  END LOOP;
END $w9$;
COMMIT;
