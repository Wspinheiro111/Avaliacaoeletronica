-- Executar como proprietário do schema, com -v runtime_role=<papel existente>, depois de fase2-postgres.sql
-- e de sql/permissoes-runtime.sql da fase 1 (o papel precisa de SELECT em w9_avaliacao para os gatilhos).
-- O papel de runtime NUNCA recebe UPDATE, DELETE, TRUNCATE nem DDL no schema da fase 2.
BEGIN;
GRANT USAGE ON SCHEMA w9_fase2 TO :"runtime_role";
GRANT SELECT, INSERT ON
    w9_fase2.f2_config_evento, w9_fase2.f2_revisao_acao,
    w9_fase2.f2_liberacao, w9_fase2.f2_tablado,
    w9_fase2.f2_reabertura, w9_fase2.f2_ficha_versao, w9_fase2.f2_tpo_decisao
TO :"runtime_role";
GRANT USAGE ON SEQUENCE w9_fase2.f2_revisao_acao_seq_seq, w9_fase2.f2_tablado_seq_seq,
    w9_fase2.f2_reabertura_seq_seq, w9_fase2.f2_ficha_versao_seq_seq, w9_fase2.f2_tpo_decisao_seq_seq TO :"runtime_role";
COMMIT;
