-- W9 fase 2, migração do schema w9_fase2 da versão 2 para a versão 3 (decisão da coordenação sobre o TPO sugerido).
-- Somente ACRESCENTA objetos (1 tabela, 1 função, 4 gatilhos, 1 índice). Não altera nem apaga linha, coluna ou objeto existente.
-- Executar como proprietário do schema, com backup feito antes, depois da v2 e ANTES de subir o runtime v3 (que recusa o banco
-- v2 pelo manifesto). Depois, reaplicar fase2-permissoes-runtime.sql (idempotente: só concede). deploy/importar.sh faz os três passos.
-- NÃO é idempotente (CREATE TABLE sem IF NOT EXISTS, de propósito: uma segunda execução falha e não mascara divergência).
-- Reversão: sql/fase2-postgres-v3-reverter.sql, somente enquanto não houver decisão registrada.
BEGIN;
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

CREATE TRIGGER f2_tpo_decisao_ref BEFORE INSERT ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_referencias();
CREATE TRIGGER f2_tpo_decisao_regras BEFORE INSERT ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_validar_tpo_decisao();
CREATE TRIGGER f2_tpo_decisao_imutavel BEFORE UPDATE OR DELETE ON w9_fase2.f2_tpo_decisao FOR EACH ROW EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
CREATE TRIGGER f2_tpo_decisao_sem_truncate BEFORE TRUNCATE ON w9_fase2.f2_tpo_decisao FOR EACH STATEMENT EXECUTE FUNCTION w9_fase2.f2_registro_imutavel();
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
