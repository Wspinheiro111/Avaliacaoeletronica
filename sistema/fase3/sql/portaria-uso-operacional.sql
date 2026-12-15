-- Reauditoria do PR #20, P2-020-02: relatório de uso das contas de portaria, SÓ LEITURA (não grava nada).
-- Rodar antes de qualquer reversão (docs/W9-FASE3-PERFIL-PORTARIA.md, "Reversão"):
--   psql -X -v ON_ERROR_STOP=1 -qAt -F '|' -f sistema/fase3/sql/portaria-uso-operacional.sql
-- Uma linha por conta de portaria, com quantos registros a citam. Qualquer conta listada (mesmo com tudo zero: a criação
-- já está no histórico, em detalhe.usuario_id) significa ESTADO B: as contas não são apagadas e a v9 não é revertida.
-- Última linha: "resumo|contas|registros|estado".
BEGIN TRANSACTION READ ONLY;
SET LOCAL search_path TO pg_catalog;
WITH contas AS (
  SELECT id, evento_id, nome, login FROM w9_avaliacao.usuario WHERE perfil = 'portaria'
), uso AS (
  SELECT c.id, c.evento_id, c.nome, c.login,
    (SELECT count(*) FROM w9_fase3.f3_portaria_leitura x WHERE x.usuario_id = c.id) AS leituras,
    (SELECT count(*) FROM w9_fase3.f3_portaria_divergencia x WHERE x.criado_por = c.id) AS divergencias_registradas,
    (SELECT count(*) FROM w9_fase3.f3_portaria_divergencia x WHERE x.decidido_por = c.id) AS divergencias_decididas,
    (SELECT count(*) FROM w9_fase3.f3_portaria_liberacao x WHERE x.usuario_id = c.id) AS liberacoes,
    (SELECT count(*) FROM w9_fase3.f3_historico x WHERE x.usuario_id = c.id) AS historico_como_autor,
    (SELECT count(*) FROM w9_fase3.f3_historico x WHERE x.detalhe::jsonb ->> 'usuario_id' = c.id) AS historico_como_alvo,
    (SELECT count(*) FROM w9_avaliacao.auditoria x WHERE x.usuario_id = c.id) AS auditoria_fase1,
    (SELECT count(*) FROM w9_avaliacao.sessao x WHERE x.usuario_id = c.id) AS sessoes_abertas
  FROM contas c
)
SELECT 'conta', id, evento_id, nome, login, leituras, divergencias_registradas, divergencias_decididas, liberacoes,
       historico_como_autor, historico_como_alvo, auditoria_fase1, sessoes_abertas
  FROM uso
UNION ALL
SELECT 'resumo', (SELECT count(*) FROM contas)::text,
       (SELECT coalesce(sum(leituras + divergencias_registradas + divergencias_decididas + liberacoes + historico_como_autor
                            + historico_como_alvo + auditoria_fase1), 0) FROM uso)::text,
       CASE WHEN (SELECT count(*) FROM contas) = 0 THEN 'A: nenhuma conta de portaria; reversão estrutural permitida'
            ELSE 'B: há conta de portaria; NÃO apagar contas nem reverter a v9 (correção progressiva ou restauração integral)' END,
       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
ORDER BY 1, 2;
COMMIT;
