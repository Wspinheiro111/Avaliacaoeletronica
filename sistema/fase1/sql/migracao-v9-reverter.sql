-- Reverte sql/migracao-v9-perfil-portaria.sql: volta o CHECK de perfil de w9_avaliacao.usuario ao da v8.
-- Só vale ANTES de qualquer conta de perfil 'portaria' existir (estado A). Recusa se houver conta de portaria: essas
-- contas NÃO são apagadas nem mudadas de perfil, porque o histórico e a auditoria as citam (estado B: correção progressiva
-- ou restauração integral do backup; docs/W9-FASE3-PERFIL-PORTARIA.md, "Reversão"). Recusa também se o CHECK atual não
-- for exatamente o da v9. Depois dela o schema volta a conferir com o manifesto v8 (código anterior à v9).
BEGIN;
SET LOCAL search_path TO pg_catalog;
-- Verificação e troca do CHECK na mesma transação, com a tabela travada contra escritas concorrentes (a criação de conta de
-- portaria não pode entrar entre a conferência e o ALTER). Pare as escritas do sistema antes de rodar.
SET LOCAL lock_timeout = '15s';
LOCK TABLE w9_avaliacao.usuario IN SHARE ROW EXCLUSIVE MODE;
DO $w9$
BEGIN
  IF (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'w9_avaliacao' AND c.relname = 'usuario' AND k.conname = 'usuario_perfil_check')
     IS DISTINCT FROM 'CHECK ((perfil = ANY (ARRAY[''avaliador''::text, ''coordenador''::text, ''revisor''::text, ''entidade''::text, ''telao''::text, ''portaria''::text])))' THEN
    RAISE EXCEPTION 'W9 fase 1: CHECK de perfil de usuario diferente da v9; revisão manual necessária';
  END IF;
  IF EXISTS (SELECT 1 FROM w9_avaliacao.usuario WHERE perfil = 'portaria') THEN
    RAISE EXCEPTION 'W9 fase 1: há contas de portaria; não as apague (histórico); veja a seção Reversão de docs/W9-FASE3-PERFIL-PORTARIA.md';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND relation = 'w9_avaliacao.usuario'::regclass AND NOT granted) THEN
    RAISE EXCEPTION 'W9 fase 1: há escrita pendente em w9_avaliacao.usuario; pare as escritas do sistema e repita';
  END IF;
END $w9$;
ALTER TABLE w9_avaliacao.usuario DROP CONSTRAINT usuario_perfil_check;
ALTER TABLE w9_avaliacao.usuario ADD CONSTRAINT usuario_perfil_check
  CHECK (perfil IN ('avaliador','coordenador','revisor','entidade','telao'));
COMMIT;
