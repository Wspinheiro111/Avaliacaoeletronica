-- Executar como proprietário do schema, somente para LOGIN dedicado de ingestão.
-- Criar autoridade explicitamente antes de iniciar worker. Sem grants a anon/authenticated/service_role.
BEGIN;
GRANT USAGE ON SCHEMA w9_sync TO :"sync_role";
GRANT SELECT ON w9_sync.autoridade,w9_sync.evento,w9_sync.quarentena TO :"sync_role";
GRANT UPDATE(seq,audit_id,hash,bloqueada) ON w9_sync.autoridade TO :"sync_role";
GRANT INSERT ON w9_sync.evento,w9_sync.quarentena TO :"sync_role";
GRANT USAGE ON SEQUENCE w9_sync.quarentena_id_seq TO :"sync_role";
COMMIT;
