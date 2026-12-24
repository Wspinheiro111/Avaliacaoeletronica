#!/bin/sh
# Roda um dos scripts de "Voltar atrás" (deploy/README.md), da versão em que este arquivo está. Auditoria P3-DA23-03.
# O README fixa o SHA da versão e o sha256 deste arquivo; este fixa o sha256 dos scripts e do que eles usam desta versão. Se faltar um,
# se um estiver diferente ou se o pedido não for um dos scripts, recusa antes de rodar qualquer coisa: nunca escolhe "o mais recente".
# Uso, no serviço importar-fase3 do compose:
#   volta.sh                          só confere e mostra a lista
#   volta.sh <script> [argumentos]    confere e roda, com a senha do administrador lida de $W9_DADOS/admin.pw
# Quem mudar um arquivo destas listas refaz o sha256 dele aqui e, depois, o deste arquivo no README (test/volta.test.js mostra os valores).
set -eu
cd "$(dirname "$0")"
SCRIPTS='
ea3e173cddcd1c7f9cfd128f93be84b038cf2efd16c377e9d70c4eece8abf88e  trocar-banco.sh
06d5c95907c4ce8bd33bdf451f711d8fb741c7e30382eb4bc2583b35a0bd24b3  restaurar-backup.sh
ed1ff663809b008505aa57d5128c9e5c13042fbfb81ba88bdf45df96cfc2626e  fazer-backup.sh
b0ff404157e242304fd876f5530199ecc51fd6cc24587757b8e63855f5e2a43d  dados-depois-do-backup.sh
7064237a3c54da3f0ba3d8398a1cc1c04682bde0a3006e83e914da6124b40d55  ../../fase2/sql/fase2-postgres-v3-reverter.sql
'
USADOS='
4415a193e9b54e477a3ff7ac89f9b49dcbb6629d6734125e317e35de78d3e662  ../sql/inventario-backup.sql
66bddd95d15f3418f0694cb97e68519f63a106168822d30eaf5fe40ecad458ce  ../../fase2/deploy/app-no-ar.sh
ca49792c871f3db3fed24c5ed06ef81c13bf5383fcfc67295e3b8cb44cb879f0  verificar-restauracao.mjs
7bdd54b0e7f5d68363b1f806fb83221bd0fe8c8d0c3018943fdc9359e9851296  ../../fase1/sql/permissoes-runtime.sql
e4af0c988fdc746c2949507e3dc0ce92ab8e7962946514446e50c38ce988c586  ../../fase2/sql/fase2-permissoes-runtime.sql
6cc92a3c0ebdb4c5c7534b8680363c26832d06a1b29953716d23d53ba2b36489  ../sql/fase3-permissoes-runtime.sql
2921e3e7981105c8e7259314a34f69439ed4f55047f5a2b196b7a7265baf87df  ../sql/fase3-permissoes-conferir.sql
'
VERSAO="$(basename "$(cd ../../.. && pwd)")"
if ! RUINS="$(printf '%s' "$SCRIPTS$USADOS" | sed '/^$/d' | sha256sum -c --quiet 2>&1)"; then
  echo "RECUSADO: na versão $VERSAO, falta arquivo ou há arquivo diferente do publicado. Nada foi executado." >&2; echo "$RUINS" >&2; exit 1
fi
SCRIPTS="$(printf '%s' "$SCRIPTS" | cut -c67-)"
if [ $# -eq 0 ]; then echo "Scripts conferidos, da versão $VERSAO:"; for f in $SCRIPTS; do echo "  ${f##*/}"; done; exit 0; fi
S=''; for f in $SCRIPTS; do if [ "${f##*/}" = "$1" ]; then S="$f"; fi; done
[ -n "$S" ] || { echo "RECUSADO: $1 não é um dos scripts da volta (volta.sh sem argumentos mostra a lista). Nada foi executado." >&2; exit 1; }
shift
# Os outros scripts só leem, escrevem em banco novo ou conferem sozinhos se o sistema parou. O SQL da reversão tira uma tabela que o app
# em uso consulta, e do banco não dá para saber se ele está no ar: sem uso por 10 s, o app fecha a conexão.
case "$S" in *.sql)
  NOAR=0; PORTA="$(sh ../../fase2/deploy/app-no-ar.sh "${W9_DADOS:?}")" || NOAR=$?
  case "$NOAR" in
    1) ;;
    0) echo "RECUSADO: o sistema está no ar (porta $PORTA). Pare o app (docker compose stop app) e rode de novo. Nada foi executado." >&2; exit 1;;
    *) echo "RECUSADO: não deu para confirmar que o sistema está parado (falta PORT em $W9_DADOS/runtime.env, ou o container não vê a rede da máquina). Nada foi executado." >&2; exit 1;;
  esac;;
esac
PGPASSWORD="$(cat "${W9_DADOS:?}/admin.pw")"; export PGPASSWORD
# O container do PostgreSQL não tem o Node, que só a restauração usa: o README o copia antes para a pasta das versões.
PATH="$PATH:$(cd ../../../.. && pwd)/node"; export PATH
case "$S" in *.sql) exec psql -X -v ON_ERROR_STOP=1 -f "$S" "$@";; *) exec sh "$S" "$@";; esac
