#!/bin/sh
# Mostra o que foi gravado DEPOIS de um backup, antes de decidir voltar a ele: tudo o que aparecer aqui se perde na volta.
# Compara o inventário do backup (w9-<UTC>.inventario, de fazer-backup.sh) com o banco atual, tabela por tabela. Só lê.
# Uso: PGDATABASE=<banco em operação> [PGHOST/PGUSER/PGPASSWORD...] dados-depois-do-backup.sh <pasta>/w9-<UTC>.inventario
# Código 0: nada mudou depois do backup. Código 3: há dados posteriores (listados). Código 1: não foi possível comparar.
set -eu
umask 077
INV="${1:?Uso: dados-depois-do-backup.sh <arquivo.inventario>}"
: "${PGDATABASE:?Defina PGDATABASE}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
grep -q '^formato|w9-inventario-v1$' "$INV" || { echo "Inventário $INV ausente ou em formato desconhecido" >&2; exit 1; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
{ echo 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;'; cat "$AQUI/../sql/inventario-backup.sql"; echo 'COMMIT;'; } > "$TMP/consulta.sql"
psql -X -qAt -v ON_ERROR_STOP=1 -f "$TMP/consulta.sql" > "$TMP/agora"
grep '^tabela|' "$INV" | sort > "$TMP/a"; grep '^tabela|' "$TMP/agora" | sort > "$TMP/b"
# Sessões e contagem de logins mudam sozinhas e não são dados do evento.
# Tabela nova ainda vazia (criada pela migração) também não é perda.
diff "$TMP/a" "$TMP/b" | grep '^[<>]' | grep -v 'w9_avaliacao\.\(sessao\|tentativa_login\)|' | grep -v '^> .*|0|vazio$' | cut -d'|' -f2 | sort -u > "$TMP/mudou" || true
if [ ! -s "$TMP/mudou" ]; then echo 'Nenhum dado gravado depois do backup.'; exit 0; fi
echo 'Dados gravados depois do backup (voltar a ele perde o que está listado):'
while read -r t; do
  A="$(grep -F "tabela|$t|" "$TMP/a" | cut -d'|' -f3)"; B="$(grep -F "tabela|$t|" "$TMP/b" | cut -d'|' -f3)"
  echo "  $t: linhas no backup: ${A:-(tabela não existia)}; agora: ${B:-(tabela não existe)}"
done < "$TMP/mudou"
exit 3
