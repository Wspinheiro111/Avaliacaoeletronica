-- D6 (fase 1 + fase 2): amplia o CHECK de w9_sync.evento.tipo com as ações de auditoria da fase 2 (telas 08, 09 e 16).
-- PREPARADO, NÃO APLICADO: só rodar em banco isolado ou no projeto Supabase depois da auditoria final e da ordem expressa do Will.
-- Idempotente (rodar duas vezes dá o mesmo schema; testado em sistema/fase2/test/migracao-central.e2e.mjs). Não altera linhas, colunas,
-- índices, gatilhos nem políticas RLS.
-- REVERSÃO: só é possível ENQUANTO NÃO EXISTIR nenhum evento f2_* em w9_sync.evento. Depois da primeira ingestão de uma ação da fase 2,
-- voltar ao CHECK antigo é recusado pelo próprio PostgreSQL (linhas existentes violariam a restrição) e exigiria decisão explícita sobre
-- esses registros imutáveis. Por isso a migração só deve rodar após a auditoria final e a ordem expressa do Will.
-- Executar como proprietário do schema w9_sync. Uma instalação nova já nasce com a lista ampliada em sync-central.sql.
BEGIN;
DO $w9$
DECLARE c text;
BEGIN
  FOR c IN SELECT k.conname FROM pg_constraint k JOIN pg_class t ON t.oid = k.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
           WHERE n.nspname = 'w9_sync' AND t.relname = 'evento' AND k.contype = 'c' AND pg_get_constraintdef(k.oid) LIKE '%provisionar_demo%' LOOP
    EXECUTE format('ALTER TABLE w9_sync.evento DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE w9_sync.evento ADD CONSTRAINT evento_tipo_check CHECK(tipo IN (
    'provisionar_demo','preparacao_grupo','fechar_manifesto','salvar','enviar','classificacao_demo','vincular_chave_local','revogar_chave_local','recuperar_chave_local','exigir_assinatura_local',
    'f2_configurar_evento','f2_revisao_comentar','f2_revisao_manter','f2_revisao_devolver','f2_revisao_retirar_devolucao','f2_liberar_quesito','f2_tablado_iniciar','f2_tablado_encerrar','f2_tablado_cancelar','f2_tpo_decidir','f2_reabrir_ficha','f2_reassinar_ficha'));
END $w9$;
COMMIT;
