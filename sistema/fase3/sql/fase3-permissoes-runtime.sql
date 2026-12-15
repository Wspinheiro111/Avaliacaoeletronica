-- Executar como proprietário do schema, com -v runtime_role=<papel existente>, depois de fase3-postgres.sql, fase3-postgres-v2.sql e das permissões
-- da fase 1 (o papel precisa de SELECT em w9_avaliacao para os gatilhos). Nada em w9_avaliacao nem em w9_fase2 muda.
-- O papel de runtime recebe SELECT e INSERT; UPDATE só onde a fase 3 atualiza estado (as regras de imutabilidade continuam
-- nos gatilhos); DELETE só nas posições de uma ordem ainda aberta. Nunca TRUNCATE nem DDL.
BEGIN;
GRANT USAGE ON SCHEMA w9_fase3 TO :"runtime_role";
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA w9_fase3 TO :"runtime_role";
GRANT UPDATE ON w9_fase3.f3_inscricao, w9_fase3.f3_ordem, w9_fase3.f3_documento_situacao, w9_fase3.f3_substituicao,
    w9_fase3.f3_substituicao_config, w9_fase3.f3_portaria_divergencia TO :"runtime_role";
GRANT UPDATE (removido_em, removido_por) ON w9_fase3.f3_anexo TO :"runtime_role";
GRANT UPDATE (ativo, inativado_em, motivo_inativacao) ON w9_fase3.f3_cracha TO :"runtime_role";
GRANT DELETE ON w9_fase3.f3_ordem_posicao TO :"runtime_role";
GRANT USAGE ON SEQUENCE w9_fase3.f3_historico_seq_seq, w9_fase3.f3_ordem_registro_seq_seq,
    w9_fase3.f3_substituicao_seq_seq, w9_fase3.f3_portaria_divergencia_seq_seq TO :"runtime_role";
GRANT EXECUTE ON FUNCTION w9_fase3.f3_criar_conta_entidade(text, text, text, text, text) TO :"runtime_role";
GRANT EXECUTE ON FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text) TO :"runtime_role"; -- v2
COMMIT;
