-- Reverte sql/fase3-postgres.sql: remove SOMENTE o schema w9_fase3 e o que está dentro dele (tabelas, gatilhos, funções,
-- sequências e permissões). w9_avaliacao (fase 1) e w9_fase2 não são tocados. As contas de perfil 'entidade' criadas pela
-- fase 3 em w9_avaliacao.usuario permanecem (são linhas da fase 1; a fase 1 não as usa para nada além do login).
-- ATENÇÃO: apaga os dados da fase 3. Faça antes o backup (pg_dump -n w9_fase3).
BEGIN;
DROP SCHEMA w9_fase3 CASCADE;
COMMIT;
