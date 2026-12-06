-- W9 fase 2 (telas 08, 09 e 16): tabelas em schema PRÓPRIO do PostgreSQL (dependência D1).
-- Versão: o runtime da fase 2 e o manifesto sql/schema-fase2-postgres-v1.json cobrem SOMENTE PostgreSQL 16, como o runtime da fase 1.
-- O PostgreSQL 17 do Supabase central só hospeda a réplica w9_sync e não executa este schema nem exige este manifesto.
-- Aplicar somente em banco isolado, pelo proprietário/papel de migração, DEPOIS do schema w9_avaliacao da fase 1.
-- Não expor à Data API. Não altera nenhum objeto de w9_avaliacao: por isso não há chave estrangeira entre
-- schemas (ela acrescentaria gatilhos referenciais às tabelas da fase 1 e mudaria o manifesto v8 dela).
-- A integridade referencial é feita por gatilho (f2_validar_referencias), que apenas LÊ as tabelas da fase 1.
-- O runtime recebe SOMENTE SELECT e INSERT (fase2-permissoes-runtime.sql); UPDATE, DELETE e TRUNCATE são
-- recusados por gatilho e também não são concedidos (defesa em profundidade).
BEGIN;
CREATE SCHEMA w9_fase2;
REVOKE ALL ON SCHEMA w9_fase2 FROM PUBLIC;

CREATE TABLE w9_fase2.f2_config_evento(
  evento_id TEXT NOT NULL,
  versao INTEGER NOT NULL CHECK(versao >= 1),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
  usuario_id TEXT NOT NULL,
  origem_evento_id TEXT,
  criado_em TEXT NOT NULL,
  PRIMARY KEY(evento_id, versao),
  CHECK(hash = encode(sha256(convert_to(payload, 'UTF8')), 'hex'))
);

CREATE TABLE w9_fase2.f2_revisao_acao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  quesito TEXT NOT NULL,
  escala_id TEXT,
  pendencia_id TEXT,
  acao TEXT NOT NULL CHECK(acao IN ('comentar','manter','devolver','retirar_devolucao')),
  texto TEXT NOT NULL CHECK(length(texto) BETWEEN 1 AND 2000),
  ficha_hash TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX f2_revisao_acao_ap ON w9_fase2.f2_revisao_acao(apresentacao_id, quesito);

CREATE TABLE w9_fase2.f2_liberacao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  quesito TEXT NOT NULL,
  modo TEXT NOT NULL CHECK(modo IN ('revisor')),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  UNIQUE(apresentacao_id, quesito)
);

CREATE TABLE w9_fase2.f2_tablado(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  ciclo INTEGER NOT NULL CHECK(ciclo >= 1),
  acao TEXT NOT NULL CHECK(acao IN ('iniciar','encerrar','cancelar')),
  justificativa TEXT,
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  UNIQUE(apresentacao_id, ciclo, acao)
);

-- Referências: evento, usuário do evento e, quando houver, apresentação do mesmo evento.
CREATE FUNCTION w9_fase2.f2_validar_referencias() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.evento e WHERE e.id = NEW.evento_id) THEN
    RAISE EXCEPTION 'W9 fase 2: evento inexistente' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.usuario u WHERE u.evento_id = NEW.evento_id AND u.id = NEW.usuario_id) THEN
    RAISE EXCEPTION 'W9 fase 2: usuário fora do evento' USING ERRCODE = '23503';
  END IF;
  -- IF aninhado de propósito: o PL/pgSQL não garante curto-circuito, e f2_config_evento não tem apresentacao_id.
  IF TG_TABLE_NAME <> 'f2_config_evento' THEN
    IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.apresentacao_manifesto m WHERE m.id = NEW.apresentacao_id AND m.evento_id = NEW.evento_id) THEN
      RAISE EXCEPTION 'W9 fase 2: apresentação fora do evento' USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END $w9$;

CREATE FUNCTION w9_fase2.f2_registro_imutavel() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  RAISE EXCEPTION 'W9 fase 2: registro imutável (%.%)', TG_TABLE_SCHEMA, TG_TABLE_NAME USING ERRCODE = '23514';
END $w9$;

CREATE TRIGGER f2_config_ref BEFORE INSERT ON w9_fase2.f2_config_evento FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_revisao_ref BEFORE INSERT ON w9_fase2.f2_revisao_acao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_liberacao_ref BEFORE INSERT ON w9_fase2.f2_liberacao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_tablado_ref BEFORE INSERT ON w9_fase2.f2_tablado FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();

CREATE TRIGGER f2_config_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_config_evento FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_revisao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_revisao_acao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_liberacao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_liberacao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_tablado_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_tablado FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_config_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_config_evento FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_revisao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_revisao_acao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_liberacao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_liberacao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_tablado_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_tablado FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase2 FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase2 FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase2 FROM PUBLIC;
-- Projetos Supabase com privilégios padrão antigos: nenhum papel da Data API enxerga este schema.
DO $w9$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_fase2 REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_fase2 REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_fase2 REVOKE EXECUTE ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $w9$;
COMMIT;
