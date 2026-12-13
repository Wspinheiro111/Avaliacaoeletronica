-- Reverte sql/migracao-v9-perfil-portaria.sql: volta o CHECK de perfil de w9_avaliacao.usuario ao da v8.
-- Recusa se houver conta de perfil 'portaria' (apague ou mude essas contas antes, com backup) ou se o CHECK atual
-- não for exatamente o da v9. Depois dela o schema volta a conferir com o manifesto v8 (código anterior à v9).
BEGIN;
SET LOCAL search_path TO pg_catalog;
DO $w9$
BEGIN
  IF (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'w9_avaliacao' AND c.relname = 'usuario' AND k.conname = 'usuario_perfil_check')
     IS DISTINCT FROM 'CHECK ((perfil = ANY (ARRAY[''avaliador''::text, ''coordenador''::text, ''revisor''::text, ''entidade''::text, ''telao''::text, ''portaria''::text])))' THEN
    RAISE EXCEPTION 'W9 fase 1: CHECK de perfil de usuario diferente da v9; revisão manual necessária';
  END IF;
  IF EXISTS (SELECT 1 FROM w9_avaliacao.usuario WHERE perfil = 'portaria') THEN
    RAISE EXCEPTION 'W9 fase 1: há contas de portaria; a reversão as invalidaria';
  END IF;
END $w9$;
ALTER TABLE w9_avaliacao.usuario DROP CONSTRAINT usuario_perfil_check;
ALTER TABLE w9_avaliacao.usuario ADD CONSTRAINT usuario_perfil_check
  CHECK (perfil IN ('avaliador','coordenador','revisor','entidade','telao'));
COMMIT;
