-- Fase 1, migração v9 no PostgreSQL (13/12/2026, autorizada pelo Will): perfil 'portaria' em w9_avaliacao.usuario,
-- para a portaria da fase 3 (tela 21). É o mesmo passo da migração v9 do SQLite (src/fase1-db.js): só amplia a lista
-- do CHECK de perfil. Nenhuma linha, coluna, índice, gatilho ou permissão muda. Depois dela o schema confere com
-- sql/schema-postgres-v9.json (só o hash de restrições muda em relação à v8).
-- Executar como proprietário do schema, com backup antes (pg_dump). Recusa se o CHECK atual não for exatamente o da v8.
-- Reversão: sql/migracao-v9-reverter.sql.
BEGIN;
SET LOCAL search_path TO pg_catalog;
DO $w9$
BEGIN
  IF (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'w9_avaliacao' AND c.relname = 'usuario' AND k.conname = 'usuario_perfil_check')
     IS DISTINCT FROM 'CHECK ((perfil = ANY (ARRAY[''avaliador''::text, ''coordenador''::text, ''revisor''::text, ''entidade''::text, ''telao''::text])))' THEN
    RAISE EXCEPTION 'W9 fase 1: CHECK de perfil de usuario diferente da v8; revisão manual necessária';
  END IF;
END $w9$;
ALTER TABLE w9_avaliacao.usuario DROP CONSTRAINT usuario_perfil_check;
ALTER TABLE w9_avaliacao.usuario ADD CONSTRAINT usuario_perfil_check
  CHECK (perfil IN ('avaliador','coordenador','revisor','entidade','telao','portaria'));
COMMIT;
