-- Reverte sql/fase3-postgres-v2.sql: remove SOMENTE a função f3_criar_conta_portaria (o schema volta ao manifesto v1).
-- Só vale no ESTADO A (nenhuma conta de perfil 'portaria' existe em w9_avaliacao.usuario). No estado B (existe conta, usada ou
-- não) a reversão é RECUSADA antes de remover a função: contas de portaria não são apagadas nem mudam de perfil, porque o
-- histórico e a auditoria as citam. Para esse caso: docs/W9-FASE3-PERFIL-PORTARIA.md, seção "Reversão"
-- (correção progressiva ou restauração integral controlada); relatório: sql/portaria-uso-operacional.sql.
-- Concorrência: a verificação e o DROP ocorrem na MESMA transação, depois de LOCK TABLE ... SHARE ROW EXCLUSIVE em
-- w9_avaliacao.usuario, que espera as escritas em andamento e bloqueia novas. Se houver escrita pendente na fila desse lock
-- (por exemplo, uma criação de conta esperando), a reversão também é recusada. Mesmo assim, a reversão conjunta das fases
-- exige PARAR as escritas do sistema (o servidor) antes de rodar; o lock protege a verificação, não substitui a parada.
BEGIN;
SET LOCAL search_path TO pg_catalog;
SET LOCAL lock_timeout = '15s';
LOCK TABLE w9_avaliacao.usuario IN SHARE ROW EXCLUSIVE MODE;
DO $w9$
BEGIN
  IF EXISTS (SELECT 1 FROM w9_avaliacao.usuario WHERE perfil = 'portaria') THEN
    RAISE EXCEPTION 'W9 fase 3 v2: há contas de portaria; não as apague nem reverta a v2 (histórico); veja a seção Reversão de docs/W9-FASE3-PERFIL-PORTARIA.md';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND relation = 'w9_avaliacao.usuario'::regclass AND NOT granted) THEN
    RAISE EXCEPTION 'W9 fase 3 v2: há escrita pendente em w9_avaliacao.usuario; pare as escritas do sistema e repita';
  END IF;
END $w9$;
DROP FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text);
COMMIT;
