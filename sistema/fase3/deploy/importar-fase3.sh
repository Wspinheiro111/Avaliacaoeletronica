#!/bin/sh
# Leva as tabelas da fase 3 ao PostgreSQL da demonstração (schema w9_fase3), DEPOIS de importar.sh da fase 2.
# Recuperável e idempotente (auditoria geral P2-GERAL-04): pode ser interrompido em qualquer etapa e executado de novo.
# 1) Schema ausente: backup completo do banco ANTES de qualquer mudança (pg_dump formato custom, 0600, volume privado
#    `dados`) e sql/fase3-postgres.sql (uma transação: ou o schema inteiro existe, ou nada existe).
# 2) Permissões do runtime: conferidas por sql/fase3-permissoes-conferir.sql; faltando qualquer uma, reaplica
#    sql/fase3-permissoes-runtime.sql (uma transação, GRANTs idempotentes) e confere de novo.
# 3) Só com schema presente e permissões conferidas grava o marcador de conclusão ($W9_DADOS/schema-fase3-v1).
#    Schema existente não é recriado nem alterado: o runtime mede o manifesto ao subir e recusa divergência.
# Reversão: sql/fase3-postgres-reverter.sql (remove só w9_fase3) ou pg_restore do backup. Não imprime senhas.
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/importado" ] || { echo 'Banco ainda não importado (fase 1 + fase 2)' >&2; exit 1; }
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
SQL="$S/sistema/fase3/sql"
conferir() { P -At -v runtime_role=w9_runtime -f "$SQL/fase3-permissoes-conferir.sql"; }

N="$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'")"
if [ "$N" != "1" ]; then
  mkdir -p "$D/backups"
  B="$D/backups/antes-fase3-$(date -u +%Y%m%dT%H%M%SZ).dump"
  pg_dump -Fc -f "$B" "$PGDATABASE"
  pg_restore -l "$B" > /dev/null
  echo "Backup feito antes da fase 3: $(basename "$B") ($(wc -c < "$B") bytes)."
  P -f "$SQL/fase3-postgres.sql"
  echo 'Schema w9_fase3 criado.'
else
  echo 'Schema w9_fase3 já existe; não será alterado.'
fi

if [ "$(conferir)" != "t" ]; then
  echo 'Permissões do runtime em w9_fase3 incompletas: aplicando.'
  P -v runtime_role=w9_runtime -f "$SQL/fase3-permissoes-runtime.sql"
  [ "$(conferir)" = "t" ] || { echo 'Permissões do runtime em w9_fase3 continuam incompletas depois de aplicadas' >&2; exit 1; }
fi

date -u +%FT%TZ > "$D/schema-fase3-v1"
echo 'Fase 3 no PostgreSQL completa: schema w9_fase3 presente e permissões do runtime conferidas.'
