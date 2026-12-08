-- Executar como proprietário do schema, com -v runtime_role=<papel existente>.
-- Use um papel LOGIN dedicado, sem associação ao proprietário ou a superusuários.
-- Este script é destinado ao banco exclusivo do W9.
SELECT current_database() AS w9_database \gset
BEGIN;
REVOKE TEMPORARY ON DATABASE :"w9_database" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"w9_database" TO :"runtime_role";
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA w9_avaliacao FROM PUBLIC;
GRANT USAGE ON SCHEMA w9_avaliacao TO :"runtime_role";
GRANT SELECT ON ALL TABLES IN SCHEMA w9_avaliacao TO :"runtime_role";
GRANT INSERT ON
    w9_avaliacao.apresentacao_manifesto, w9_avaliacao.auditoria,
    w9_avaliacao.chave_avaliador, w9_avaliacao.ciclo_chave_avaliador,
    w9_avaliacao.classificacao_demo, w9_avaliacao.escala, w9_avaliacao.grupo,
    w9_avaliacao.planilha, w9_avaliacao.registro_enviado, w9_avaliacao.sessao,
    w9_avaliacao.tentativa_login
TO :"runtime_role";
GRANT UPDATE (dados, nota, versao, status, assinatura, assinado_em)
    ON w9_avaliacao.planilha TO :"runtime_role";
GRANT UPDATE (hash) ON w9_avaliacao.usuario TO :"runtime_role";
GRANT UPDATE ON w9_avaliacao.tentativa_login TO :"runtime_role";
GRANT DELETE ON w9_avaliacao.sessao, w9_avaliacao.tentativa_login TO :"runtime_role";
GRANT USAGE ON SEQUENCE w9_avaliacao.auditoria_id_seq,
    w9_avaliacao.ciclo_chave_avaliador_id_seq TO :"runtime_role";
COMMIT;
