#!/bin/sh
# Backup oficial do banco W9 (fases 1, 2 e 3) com inventário conferível (auditoria geral P2-GERAL-12).
# Uso: PGDATABASE=<banco> [PGHOST/PGUSER/PGPASSWORD...] fazer-backup.sh <pasta-destino>
# Gera, na pasta (0700, arquivos 0600):
#   w9-<UTC>.dump        pg_dump formato custom
#   w9-<UTC>.inventario  linhas, md5 por tabela e gatilhos habilitados, lidos NO MESMO SNAPSHOT do dump
#   w9-<UTC>.sha256      sha256 dos dois arquivos
# Só lê o banco (transação REPEATABLE READ READ ONLY; o pg_dump usa o snapshot exportado). Não imprime senhas.
set -eu
umask 077
DIR="${1:?Uso: fazer-backup.sh <pasta-destino>}"
: "${PGDATABASE:?Defina PGDATABASE}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$DIR"; chmod 700 "$DIR"
NOME="w9-$(date -u +%Y%m%dT%H%M%SZ)"
B="$DIR/$NOME.dump"; I="$DIR/$NOME.inventario"; S="$DIR/$NOME.sha256"; E="$DIR/$NOME.pgdump-status"
[ ! -e "$B" ] || { echo "Já existe $B" >&2; exit 1; }
psql -X -q -v ON_ERROR_STOP=1 -v dump="$B" -v inv="$I" -v est="$E" -v sqlinv="$AQUI/../sql/inventario-backup.sql" <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS w9_snap \gset
\setenv W9_SNAP :w9_snap
\setenv W9_DUMP :dump
\setenv W9_EST :est
\! pg_dump -Fc --snapshot="$W9_SNAP" -f "$W9_DUMP" "$PGDATABASE"; echo $? > "$W9_EST"
\pset tuples_only on
\pset format unaligned
\o :inv
\i :sqlinv
\o
COMMIT;
SQL
[ "$(cat "$E")" = "0" ] || { echo "pg_dump falhou (status $(cat "$E"))" >&2; rm -f "$E"; exit 1; }
rm -f "$E"
pg_restore -l "$B" > /dev/null
grep -q '^formato|w9-inventario-v1$' "$I" || { echo 'Inventário incompleto' >&2; exit 1; }
(cd "$DIR" && sha256sum "$NOME.dump" "$NOME.inventario" > "$NOME.sha256")
echo "Backup: $B ($(wc -c < "$B") bytes); inventário: $(grep -c '^tabela|' "$I") tabelas; sha256 em $(basename "$S")."
