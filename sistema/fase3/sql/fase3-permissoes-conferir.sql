-- Confere (somente leitura) se o papel de runtime tem TODAS as permissões que sql/fase3-permissoes-runtime.sql concede.
-- Usado por deploy/importar-fase3.sh antes de gravar o marcador de conclusão. Imprime t ou f.
-- psql -X -qAt -v runtime_role=w9_runtime -f fase3-permissoes-conferir.sql
SELECT (
  has_schema_privilege(:'runtime_role', 'w9_fase3', 'USAGE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_tables t WHERE t.schemaname = 'w9_fase3'
      AND NOT (has_table_privilege(:'runtime_role', format('%I.%I', t.schemaname, t.tablename), 'SELECT')
           AND has_table_privilege(:'runtime_role', format('%I.%I', t.schemaname, t.tablename), 'INSERT')))
  AND (SELECT count(*) FROM pg_tables t WHERE t.schemaname = 'w9_fase3') > 0
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_inscricao', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_ordem', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_documento_situacao', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_substituicao', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_substituicao_config', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_portaria_divergencia', 'UPDATE')
  AND has_column_privilege(:'runtime_role', 'w9_fase3.f3_anexo', 'removido_em', 'UPDATE')
  AND has_column_privilege(:'runtime_role', 'w9_fase3.f3_anexo', 'removido_por', 'UPDATE')
  AND has_column_privilege(:'runtime_role', 'w9_fase3.f3_cracha', 'ativo', 'UPDATE')
  AND has_column_privilege(:'runtime_role', 'w9_fase3.f3_cracha', 'inativado_em', 'UPDATE')
  AND has_column_privilege(:'runtime_role', 'w9_fase3.f3_cracha', 'motivo_inativacao', 'UPDATE')
  AND has_table_privilege(:'runtime_role', 'w9_fase3.f3_ordem_posicao', 'DELETE')
  AND has_sequence_privilege(:'runtime_role', 'w9_fase3.f3_historico_seq_seq', 'USAGE')
  AND has_sequence_privilege(:'runtime_role', 'w9_fase3.f3_ordem_registro_seq_seq', 'USAGE')
  AND has_sequence_privilege(:'runtime_role', 'w9_fase3.f3_substituicao_seq_seq', 'USAGE')
  AND has_sequence_privilege(:'runtime_role', 'w9_fase3.f3_portaria_divergencia_seq_seq', 'USAGE')
  AND has_function_privilege(:'runtime_role', 'w9_fase3.f3_criar_conta_entidade(text, text, text, text, text)', 'EXECUTE')
  AND has_function_privilege(:'runtime_role', 'w9_fase3.f3_criar_conta_portaria(text, text, text, text, text)', 'EXECUTE') -- v2 (perfil portaria)
);
