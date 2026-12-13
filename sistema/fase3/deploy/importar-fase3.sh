#!/bin/sh
# Leva as tabelas da fase 3 ao PostgreSQL da demonstração (schema w9_fase3), DEPOIS de importar.sh da fase 2.
# 1) Backup completo do banco ANTES de qualquer mudança (pg_dump formato custom, 0600, no volume privado `dados`).
# 2) Se w9_fase3 não existe: aplica sql/fase3-postgres.sql e sql/fase3-permissoes-runtime.sql (uma transação cada).
#    Se já existe: não toca no schema (o runtime confere o manifesto ao subir e recusa divergência).
# Reversão: sql/fase3-postgres-reverter.sql (remove só w9_fase3) ou pg_restore do backup. Não imprime senhas.
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/importado" ] || { echo 'Banco ainda não importado (fase 1 + fase 2)' >&2; exit 1; }
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
N="$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'")"
if [ "$N" = "1" ]; then echo 'Schema w9_fase3 já existe; nada a fazer.'; exit 0; fi
mkdir -p "$D/backups"
B="$D/backups/antes-fase3-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump -Fc -f "$B" "$PGDATABASE"
pg_restore -l "$B" > /dev/null
echo "Backup feito antes da fase 3: $(basename "$B") ($(wc -c < "$B") bytes)."
P -f "$S/sistema/fase3/sql/fase3-postgres.sql"
P -v runtime_role=w9_runtime -f "$S/sistema/fase3/sql/fase3-permissoes-runtime.sql"
date -u +%FT%TZ > "$D/schema-fase3-v1"
echo 'Schema w9_fase3 aplicado (fase 3 no PostgreSQL).'
