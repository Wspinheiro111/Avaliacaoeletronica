-- Reverte sql/fase2-postgres-migracao-v2-v3.sql: remove SOMENTE f2_tpo_decisao e f2_validar_tpo_decisao (o schema volta ao manifesto v2).
-- Só vale enquanto NENHUMA decisão de TPO foi registrada. Com decisão registrada a reversão é RECUSADA antes de remover qualquer
-- objeto: a decisão é histórico de pontuação. Nesse caso: correção progressiva ou restauração integral do backup feito antes da migração.
-- Pare o servidor antes de rodar. A verificação e o DROP ocorrem na MESMA transação, depois de LOCK TABLE ... ACCESS EXCLUSIVE.
BEGIN;
SET LOCAL search_path TO pg_catalog;
SET LOCAL lock_timeout = '15s';
LOCK TABLE w9_fase2.f2_tpo_decisao IN ACCESS EXCLUSIVE MODE;
DO $w9$
BEGIN
  IF EXISTS (SELECT 1 FROM w9_fase2.f2_tpo_decisao) THEN
    RAISE EXCEPTION 'W9 fase 2 v3: há decisões de TPO registradas; não apague histórico de pontuação (veja o cabeçalho deste arquivo)';
  END IF;
END $w9$;
DROP TABLE w9_fase2.f2_tpo_decisao;
DROP FUNCTION w9_fase2.f2_validar_tpo_decisao();
COMMIT;
