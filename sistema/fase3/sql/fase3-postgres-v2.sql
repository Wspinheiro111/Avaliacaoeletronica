-- W9 fase 3, v2 do schema w9_fase3 (13/12/2026, autorizada pelo Will): conta de login da PORTARIA (tela 21).
-- Aplicar DEPOIS de sql/fase3-postgres.sql e da migração v9 da fase 1 (sistema/fase1/sql/migracao-v9-perfil-portaria.sql,
-- que acrescenta o perfil 'portaria' ao CHECK de w9_avaliacao.usuario). Depois dela vêm as permissões
-- (sql/fase3-permissoes-runtime.sql) e o schema confere com sql/schema-fase3-postgres-v2.json.
-- Só cria a função f3_criar_conta_portaria, irmã de f3_criar_conta_entidade: SECURITY DEFINER para não conceder INSERT em
-- w9_avaliacao.usuario ao papel de runtime; só cria conta de perfil 'portaria', sem quesito, em evento existente.
-- Nenhuma tabela, gatilho ou dado muda. Reversão: sql/fase3-postgres-v2-reverter.sql.
BEGIN;
DO $w9$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'w9_fase3') THEN
    RAISE EXCEPTION 'W9 fase 3 v2: aplique antes sql/fase3-postgres.sql';
  END IF;
  IF (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'w9_avaliacao' AND c.relname = 'usuario' AND k.conname = 'usuario_perfil_check') NOT LIKE '%''portaria''::text%' THEN
    RAISE EXCEPTION 'W9 fase 3 v2: aplique antes a migração v9 da fase 1 (perfil portaria)';
  END IF;
END $w9$;

CREATE FUNCTION w9_fase3.f3_criar_conta_portaria(p_id text, p_evento text, p_nome text, p_login text, p_hash text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $w9$
BEGIN
  IF p_id IS NULL OR p_evento IS NULL OR p_nome IS NULL OR p_login IS NULL OR p_hash IS NULL THEN
    RAISE EXCEPTION 'W9 fase 3: dados da conta incompletos' USING ERRCODE = '23502';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM w9_avaliacao.evento e WHERE e.id = p_evento) THEN
    RAISE EXCEPTION 'W9 fase 3: evento inexistente' USING ERRCODE = '23503';
  END IF;
  INSERT INTO w9_avaliacao.usuario(id, evento_id, nome, login, hash, perfil, quesito)
    VALUES (p_id, p_evento, p_nome, p_login, p_hash, 'portaria', NULL);
  RETURN 1;
END $w9$;
REVOKE ALL ON FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text) FROM PUBLIC;
DO $w9$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text) FROM %I', r);
    END IF;
  END LOOP;
END $w9$;
COMMIT;
