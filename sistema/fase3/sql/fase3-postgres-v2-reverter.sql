-- Reverte sql/fase3-postgres-v2.sql: remove SOMENTE a função f3_criar_conta_portaria (o schema volta ao manifesto v1).
-- As contas de portaria já criadas em w9_avaliacao.usuario continuam (são linhas da fase 1); para voltar também a fase 1
-- à v8, apague essas contas (com backup) e rode sistema/fase1/sql/migracao-v9-reverter.sql.
BEGIN;
DROP FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text);
COMMIT;
