-- W9 fase 2 (telas 08, 09 e 16): tabelas em schema PRÓPRIO do PostgreSQL (dependência D1).
-- Versão 3 (v2: f2_reabertura e f2_ficha_versao, D3; v3: f2_tpo_decisao): o runtime da fase 2 e o manifesto sql/schema-fase2-postgres-v3.json cobrem SOMENTE PostgreSQL 16, como o runtime da fase 1.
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

-- D3 (reabertura de ficha devolvida): histórico imutável da reabertura e das versões reassinadas.
-- A ficha original da fase 1 (planilha, registro_enviado) NÃO é alterada nem apagada: a reabertura apenas a torna
-- não-vigente para o cálculo; a nova versão assinada fica em f2_ficha_versao e a anterior permanece verificável.
CREATE TABLE w9_fase2.f2_reabertura(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  escala_id TEXT NOT NULL,
  quesito TEXT NOT NULL,
  ciclo INTEGER NOT NULL CHECK(ciclo >= 1),
  devolucao_acao_id TEXT NOT NULL UNIQUE,
  fundamento TEXT NOT NULL CHECK(fundamento IN ('erro_formal_preenchimento','equivoco_verificado_em_video')),
  motivo TEXT NOT NULL CHECK(length(motivo) BETWEEN 1 AND 1000),
  versao_anterior INTEGER NOT NULL CHECK(versao_anterior >= 1),
  hash_anterior TEXT NOT NULL CHECK(hash_anterior ~ '^[0-9a-f]{64}$'),
  assinatura_anterior TEXT NOT NULL CHECK(assinatura_anterior ~ '^[0-9a-f]{64}$'),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  UNIQUE(escala_id, ciclo)
);
CREATE INDEX f2_reabertura_ap ON w9_fase2.f2_reabertura(apresentacao_id, quesito);

CREATE TABLE w9_fase2.f2_ficha_versao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  escala_id TEXT NOT NULL,
  quesito TEXT NOT NULL,
  reabertura_id TEXT NOT NULL UNIQUE,
  versao INTEGER NOT NULL CHECK(versao >= 2),
  payload TEXT NOT NULL,
  hash TEXT NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
  assinatura TEXT NOT NULL CHECK(assinatura ~ '^[0-9a-f]{64}$'),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  UNIQUE(escala_id, versao),
  CHECK(hash = encode(sha256(convert_to(payload, 'UTF8')), 'hex'))
);
CREATE INDEX f2_ficha_versao_ap ON w9_fase2.f2_ficha_versao(apresentacao_id, quesito);

-- v3: decisão da coordenação sobre o TPO SUGERIDO pelo cronômetro ("o sistema nunca deve retirar pontos, apenas sugerir").
-- Sem linha 'confirmar' vigente nenhum ponto é descontado. segundos, limite e valor sugerido ficam gravados como a pessoa os
-- viu; o valor não pode ser outro senão o da regra (1 ponto por minuto ou fração acima do limite, como descontoTempo() da fase 1).
CREATE TABLE w9_fase2.f2_tpo_decisao(
  id TEXT PRIMARY KEY,
  evento_id TEXT NOT NULL,
  apresentacao_id TEXT NOT NULL,
  encerramento_id TEXT NOT NULL,
  decisao TEXT NOT NULL CHECK(decisao IN ('confirmar','afastar')),
  segundos INTEGER NOT NULL CHECK(segundos >= 0),
  limite_minutos INTEGER NOT NULL CHECK(limite_minutos BETWEEN 5 AND 60),
  sugerido INTEGER NOT NULL CHECK(sugerido >= 1),
  justificativa TEXT CHECK(justificativa IS NULL OR length(justificativa) BETWEEN 1 AND 1000),
  usuario_id TEXT NOT NULL,
  em TEXT NOT NULL,
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  CHECK(decisao = 'confirmar' OR justificativa IS NOT NULL),
  CHECK(segundos > limite_minutos * 60 AND sugerido = (segundos - limite_minutos * 60 + 59) / 60)
);
CREATE INDEX f2_tpo_decisao_ap ON w9_fase2.f2_tpo_decisao(apresentacao_id);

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

-- D3: regras de integridade da reabertura (só LÊ as tabelas da fase 1 e da fase 2).
CREATE FUNCTION w9_fase2.f2_validar_reabertura() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.usuario u WHERE u.id = NEW.usuario_id AND u.evento_id = NEW.evento_id AND u.perfil = 'coordenador') THEN
    RAISE EXCEPTION 'W9 fase 2: reabertura exige coordenação do evento' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.escala s WHERE s.id = NEW.escala_id AND s.evento_id = NEW.evento_id AND s.quesito = NEW.quesito) THEN
    RAISE EXCEPTION 'W9 fase 2: escala fora do evento ou do quesito' USING ERRCODE = '23503';
  END IF;
  IF NEW.ciclo <> COALESCE((SELECT max(r.ciclo) FROM w9_fase2.f2_reabertura r WHERE r.escala_id = NEW.escala_id), 0) + 1 THEN
    RAISE EXCEPTION 'W9 fase 2: ciclo de reabertura fora de sequência' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM w9_fase2.f2_reabertura r WHERE r.escala_id = NEW.escala_id AND NOT EXISTS (SELECT 1 FROM w9_fase2.f2_ficha_versao v WHERE v.reabertura_id = r.id)) THEN
    RAISE EXCEPTION 'W9 fase 2: reabertura anterior ainda pendente de reassinatura' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_fase2.f2_revisao_acao a WHERE a.id = NEW.devolucao_acao_id AND a.acao = 'devolver' AND a.escala_id = NEW.escala_id) THEN
    RAISE EXCEPTION 'W9 fase 2: reabertura exige devolução registrada da ficha' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $w9$;

-- D3: a versão reassinada pertence à reabertura, é do avaliador designado e é exatamente a versão seguinte.
CREATE FUNCTION w9_fase2.f2_validar_ficha_versao() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_fase2.f2_reabertura r JOIN w9_avaliacao.escala s ON s.id = r.escala_id
                  WHERE r.id = NEW.reabertura_id AND r.escala_id = NEW.escala_id AND r.evento_id = NEW.evento_id
                    AND r.apresentacao_id = NEW.apresentacao_id AND r.quesito = NEW.quesito
                    AND s.usuario_id = NEW.usuario_id AND NEW.versao = r.versao_anterior + 1) THEN
    RAISE EXCEPTION 'W9 fase 2: versão fora da reabertura, de outro avaliador ou fora de sequência' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $w9$;

-- v3: quem decide é a coordenação do evento, e só sobre o encerramento vigente (último ciclo, não cancelado) da apresentação.
CREATE FUNCTION w9_fase2.f2_validar_tpo_decisao() RETURNS trigger
  LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.usuario u WHERE u.id = NEW.usuario_id AND u.evento_id = NEW.evento_id AND u.perfil = 'coordenador') THEN
    RAISE EXCEPTION 'W9 fase 2: decisão de TPO exige coordenação do evento' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_fase2.f2_tablado t WHERE t.id = NEW.encerramento_id AND t.acao = 'encerrar'
                    AND t.apresentacao_id = NEW.apresentacao_id AND t.evento_id = NEW.evento_id
                    AND NOT EXISTS (SELECT 1 FROM w9_fase2.f2_tablado p WHERE p.apresentacao_id = t.apresentacao_id
                                      AND (p.ciclo > t.ciclo OR (p.ciclo = t.ciclo AND p.acao = 'cancelar')))) THEN
    RAISE EXCEPTION 'W9 fase 2: decisão de TPO exige o encerramento vigente da apresentação' USING ERRCODE = '23503';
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

CREATE TRIGGER f2_reabertura_ref BEFORE INSERT ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_reabertura_regras BEFORE INSERT ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_reabertura();
CREATE TRIGGER f2_ficha_versao_ref BEFORE INSERT ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_ficha_versao_regras BEFORE INSERT ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_ficha_versao();
CREATE TRIGGER f2_reabertura_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_ficha_versao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_reabertura_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_reabertura FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_ficha_versao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_ficha_versao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();

CREATE TRIGGER f2_tpo_decisao_ref BEFORE INSERT ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_tpo_decisao_regras BEFORE INSERT ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_tpo_decisao();
CREATE TRIGGER f2_tpo_decisao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_tpo_decisao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_tpo_decisao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();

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
