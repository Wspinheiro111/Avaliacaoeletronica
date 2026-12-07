#!/bin/sh
# Importa o snapshot sintético, cria o papel de runtime e aplica as permissões da fase 1 e o schema e as permissões da fase 2.
# Roda UMA vez (marcador `importado`). Não imprime senhas. Variáveis: W9_DADOS (volume privado), W9_SRC (código),
# PGHOST, PGPORT, PGUSER=w9_admin, PGDATABASE=w9_demo_sistema (a senha do administrador vem de $W9_DADOS/admin.pw).
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/preparado" ] || { echo 'Material não preparado' >&2; exit 1; }
if [ -f "$D/importado" ]; then echo 'Banco já importado; nada a fazer.'; exit 0; fi
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
N="$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname IN ('w9_avaliacao','w9_fase2')")"
[ "$N" = "0" ] || { echo 'Schemas já existem; não sobrescrever' >&2; exit 1; }
RP="$(cat "$D/runtime.pw")"
printf "CREATE ROLE w9_runtime LOGIN PASSWORD '%s';\n" "$RP" | P
P -f "$D/snapshot.sql"
P -v runtime_role=w9_runtime -f "$S/sistema/fase1/sql/permissoes-runtime.sql"
P -f "$S/sistema/fase2/sql/fase2-postgres.sql"
P -v runtime_role=w9_runtime -f "$S/sistema/fase2/sql/fase2-permissoes-runtime.sql"
rm -f "$D/snapshot.sql"
date -u +%FT%TZ > "$D/importado"
echo 'Importação concluída (fase 1 + fase 2).'
