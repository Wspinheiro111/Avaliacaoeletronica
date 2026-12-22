-- Schema privado para réplica demonstrativa, PostgreSQL 16/17.
-- Aplicar somente em banco isolado e por papel de migração. Não expor à Data API.
BEGIN;
CREATE SCHEMA w9_sync;
REVOKE ALL ON SCHEMA w9_sync FROM PUBLIC;
CREATE TABLE w9_sync.autoridade(
 org TEXT NOT NULL, evento TEXT NOT NULL, epoca BIGINT NOT NULL CHECK(epoca>0),
 papel NAME NOT NULL UNIQUE, regulamento TEXT NOT NULL, versao_regulamento TEXT NOT NULL, ativa BOOLEAN NOT NULL DEFAULT TRUE,
 bloqueada BOOLEAN NOT NULL DEFAULT FALSE,
 seq BIGINT NOT NULL DEFAULT 0 CHECK(seq>=0), audit_id BIGINT NOT NULL DEFAULT 0 CHECK(audit_id>=0),
 hash TEXT NOT NULL DEFAULT repeat('0',64) CHECK(hash~'^[0-9a-f]{64}$'),
 PRIMARY KEY(org,evento),
 CHECK((seq=0 AND audit_id=0 AND hash=repeat('0',64)) OR (seq>0 AND audit_id>0 AND hash<>repeat('0',64)))
);
CREATE TABLE w9_sync.evento(
 org TEXT NOT NULL, evento TEXT NOT NULL, epoca BIGINT NOT NULL CHECK(epoca>0),
 seq BIGINT NOT NULL CHECK(seq>0), audit_id BIGINT NOT NULL CHECK(audit_id>0),
 hash TEXT NOT NULL CHECK(hash~'^[0-9a-f]{64}$'), anterior TEXT NOT NULL CHECK(anterior~'^[0-9a-f]{64}$'),
 tipo TEXT NOT NULL CHECK(tipo IN ('provisionar_demo','preparacao_grupo','fechar_manifesto','salvar','enviar','classificacao_demo','vincular_chave_local','revogar_chave_local','recuperar_chave_local','exigir_assinatura_local','f2_configurar_evento','f2_revisao_comentar','f2_revisao_manter','f2_revisao_devolver','f2_revisao_retirar_devolucao','f2_liberar_quesito','f2_tablado_iniciar','f2_tablado_encerrar','f2_tablado_cancelar','f2_tpo_decidir','f2_reabrir_ficha','f2_reassinar_ficha')),
 alvo TEXT NOT NULL, versao BIGINT,
 corpo TEXT NOT NULL CHECK(octet_length(corpo)<=8388608),
 recebido_em TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(org,evento,epoca,seq),
 UNIQUE(org,evento,epoca,audit_id),
 UNIQUE(org,evento,epoca,hash),
 FOREIGN KEY(org,evento) REFERENCES w9_sync.autoridade(org,evento),
 CHECK(hash=encode(sha256(convert_to(corpo,'UTF8')),'hex')),
 CHECK((tipo IN ('salvar','enviar') AND versao IS NOT NULL AND versao>0) OR (tipo NOT IN ('salvar','enviar') AND versao IS NULL)),
 CHECK(((corpo::jsonb->>'org')=org AND (corpo::jsonb->>'evento')=evento AND (corpo::jsonb->>'epoca')::bigint=epoca
 AND (corpo::jsonb->>'seq')::bigint=seq AND (corpo::jsonb->>'auditId')::bigint=audit_id AND (corpo::jsonb->>'anterior')=anterior
 AND (corpo::jsonb->>'tipo')=tipo AND (corpo::jsonb->>'alvo')=alvo AND ((corpo::jsonb->>'versao')::bigint IS NOT DISTINCT FROM versao)) IS TRUE)
);
CREATE UNIQUE INDEX nota_versao ON w9_sync.evento(org,evento,epoca,alvo,versao) WHERE tipo IN ('salvar','enviar');
CREATE UNIQUE INDEX nota_definitiva ON w9_sync.evento(org,evento,alvo) WHERE tipo='enviar';
CREATE TABLE w9_sync.quarentena(
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 org TEXT NOT NULL, evento TEXT NOT NULL, epoca BIGINT NOT NULL,
 seq BIGINT NOT NULL, hash TEXT NOT NULL CHECK(hash~'^[0-9a-f]{64}$'),
 codigo TEXT NOT NULL CHECK(codigo IN ('CONFLITO','LACUNA','VERSAO','AUTORIDADE')),
 em TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org,evento) REFERENCES w9_sync.autoridade(org,evento)
);
-- Nenhum papel do navegador recebe acesso. RLS também restringe papéis de ingestão.
ALTER TABLE w9_sync.autoridade ENABLE ROW LEVEL SECURITY;
ALTER TABLE w9_sync.evento ENABLE ROW LEVEL SECURITY;
ALTER TABLE w9_sync.quarentena ENABLE ROW LEVEL SECURITY;
CREATE POLICY autoridade_propria ON w9_sync.autoridade
 USING(papel=current_user) WITH CHECK(papel=current_user);
CREATE POLICY evento_proprio ON w9_sync.evento
 USING(EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=evento.org AND a.evento=evento.evento AND a.papel=current_user))
 WITH CHECK(EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=evento.org AND a.evento=evento.evento AND a.papel=current_user AND a.epoca=evento.epoca AND a.ativa AND NOT a.bloqueada));
CREATE POLICY quarentena_propria ON w9_sync.quarentena
 USING(EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=quarentena.org AND a.evento=quarentena.evento AND a.papel=current_user))
 WITH CHECK(EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=quarentena.org AND a.evento=quarentena.evento AND a.papel=current_user));
-- Defesa adicional: a credencial dedicada não pode pular cursor, desquarentenar,
-- alterar a ordem/versão, ou deixar evento sem cursor confirmado em um COMMIT.
-- As provas ECDSA e a validação semântica completa continuam no serviço confiável.
CREATE FUNCTION w9_sync.validar_ordem_evento() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,w9_sync AS $w9$
DECLARE a w9_sync.autoridade%ROWTYPE; p RECORD;
BEGIN
 SELECT * INTO a FROM w9_sync.autoridade
 WHERE org=NEW.org AND evento=NEW.evento AND papel=current_user FOR UPDATE;
 IF NOT FOUND OR NOT a.ativa OR a.bloqueada OR NEW.epoca<>a.epoca
 OR NEW.seq<>a.seq+1 OR NEW.audit_id<=a.audit_id OR NEW.anterior<>a.hash
 OR (NEW.corpo::jsonb->>'regulamento') IS DISTINCT FROM a.regulamento
 OR (NEW.corpo::jsonb->>'versaoRegulamento') IS DISTINCT FROM a.versao_regulamento
 OR (NEW.corpo::jsonb->>'esquema') IS DISTINCT FROM '1' THEN
  RAISE EXCEPTION 'W9: autoridade, ordem ou regulamento divergente' USING ERRCODE='23514';
 END IF;
 IF NEW.tipo IN ('salvar','enviar') THEN
  SELECT tipo,versao INTO p FROM w9_sync.evento WHERE org=NEW.org AND evento=NEW.evento
   AND alvo=NEW.alvo AND tipo IN ('salvar','enviar') ORDER BY epoca DESC,seq DESC LIMIT 1;
  IF (FOUND AND (p.tipo='enviar' OR NEW.versao IS DISTINCT FROM p.versao+1))
   OR (NOT FOUND AND NEW.versao IS DISTINCT FROM 1::bigint) THEN
    RAISE EXCEPTION 'W9: versão de avaliação divergente' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $w9$;
CREATE TRIGGER ordem_evento BEFORE INSERT ON w9_sync.evento
 FOR EACH ROW EXECUTE FUNCTION w9_sync.validar_ordem_evento();

CREATE FUNCTION w9_sync.validar_cursor_autoridade() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,w9_sync AS $w9$
BEGIN
 -- O proprietário da migração é o operador privilegiado de contingência;
 -- o LOGIN dedicado de ingestão não pode executar essa contingência.
 IF current_user<>OLD.papel THEN RETURN NEW; END IF;
 IF NEW.org IS DISTINCT FROM OLD.org OR NEW.evento IS DISTINCT FROM OLD.evento
  OR NEW.papel IS DISTINCT FROM OLD.papel OR NEW.epoca IS DISTINCT FROM OLD.epoca
  OR NEW.ativa IS DISTINCT FROM OLD.ativa OR NEW.regulamento IS DISTINCT FROM OLD.regulamento
  OR NEW.versao_regulamento IS DISTINCT FROM OLD.versao_regulamento
  OR (OLD.bloqueada AND NOT NEW.bloqueada) THEN
  RAISE EXCEPTION 'W9: mudança de autoridade proibida' USING ERRCODE='23514';
 END IF;
 IF (NEW.seq,NEW.audit_id,NEW.hash)=(OLD.seq,OLD.audit_id,OLD.hash) THEN RETURN NEW; END IF;
 IF NOT OLD.ativa OR OLD.bloqueada OR NEW.bloqueada OR NEW.seq<>OLD.seq+1 OR NEW.audit_id<=OLD.audit_id
 OR NOT EXISTS(SELECT 1 FROM w9_sync.evento e WHERE e.org=OLD.org AND e.evento=OLD.evento
 AND e.epoca=OLD.epoca AND e.seq=NEW.seq AND e.audit_id=NEW.audit_id AND e.hash=NEW.hash AND e.anterior=OLD.hash) THEN
  RAISE EXCEPTION 'W9: cursor sem evento confirmado' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $w9$;
CREATE TRIGGER cursor_autoridade BEFORE UPDATE ON w9_sync.autoridade
 FOR EACH ROW EXECUTE FUNCTION w9_sync.validar_cursor_autoridade();

CREATE FUNCTION w9_sync.verificar_evento_confirmado() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,w9_sync AS $w9$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=NEW.org AND a.evento=NEW.evento
  AND a.papel=current_user AND a.epoca=NEW.epoca AND a.seq>=NEW.seq
  AND (a.seq>NEW.seq OR (a.hash=NEW.hash AND a.audit_id=NEW.audit_id))) THEN
  RAISE EXCEPTION 'W9: evento sem confirmação transacional de cursor' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $w9$;
CREATE CONSTRAINT TRIGGER evento_confirmado AFTER INSERT ON w9_sync.evento
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION w9_sync.verificar_evento_confirmado();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_sync FROM PUBLIC;

REVOKE ALL ON ALL TABLES IN SCHEMA w9_sync FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_sync FROM PUBLIC;
-- Protege inclusive projetos Supabase com privilégios padrão antigos.
DO $w9$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON SCHEMA w9_sync FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA w9_sync FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA w9_sync FROM %I',r);
   EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA w9_sync FROM %I',r);
   EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_sync REVOKE ALL ON TABLES FROM %I',r);
   EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_sync REVOKE ALL ON SEQUENCES FROM %I',r);
   EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_sync REVOKE EXECUTE ON FUNCTIONS FROM %I',r);
  END IF;
 END LOOP;
END $w9$;
COMMIT;
