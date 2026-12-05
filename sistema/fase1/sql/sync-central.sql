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
 tipo TEXT NOT NULL CHECK(tipo IN ('provisionar_demo','preparacao_grupo','fechar_manifesto','salvar','enviar','classificacao_demo','vincular_chave_local','revogar_chave_local','recuperar_chave_local','exigir_assinatura_local')),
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
   EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_sync REVOKE ALL ON TABLES FROM %I',r);
   EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA w9_sync REVOKE ALL ON SEQUENCES FROM %I',r);
  END IF;
 END LOOP;
END $w9$;
COMMIT;
