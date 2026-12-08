-- W9 fase 2, migração do schema w9_fase2 da versão 1 para a versão 2 (D3: reabertura de ficha devolvida).
-- Somente ACRESCENTA objetos (2 tabelas, 2 funções, 8 gatilhos, 2 índices). Não altera nem apaga linha, coluna ou objeto existente.
-- Executar como proprietário do schema, em banco isolado, depois de fase2-postgres.sql v1 e ANTES de subir o runtime v2
-- (o runtime v2 recusa o banco v1 pelo manifesto). Depois, reaplicar fase2-permissoes-runtime.sql (idempotente: só concede).
-- NÃO é idempotente (CREATE TABLE sem IF NOT EXISTS, de propósito: uma segunda execução falha e não mascara divergência).
-- Reversão: DROP das duas tabelas é possível somente enquanto estiverem vazias; depois da primeira reabertura são registros imutáveis.
BEGIN;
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

CREATE TRIGGER f2_reabertura_ref BEFORE INSERT ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_reabertura_regras BEFORE INSERT ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_reabertura();
CREATE TRIGGER f2_ficha_versao_ref BEFORE INSERT ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_ficha_versao_regras BEFORE INSERT ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_ficha_versao();
CREATE TRIGGER f2_reabertura_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_reabertura FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_ficha_versao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_ficha_versao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_reabertura_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_reabertura FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_ficha_versao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_ficha_versao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase2 FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase2 FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase2 FROM PUBLIC;
DO $w9$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_fase2 FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_fase2 FROM %I', r);
    END IF;
  END LOOP;
END $w9$;
COMMIT;
