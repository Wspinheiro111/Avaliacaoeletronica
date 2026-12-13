#!/bin/sh
# Recuperação oficial de um backup W9 (fases 1, 2 e 3) em PostgreSQL 16 (auditoria geral P2-GERAL-12).
# Restaura SEMPRE num banco NOVO, nunca no banco em operação, e só declara o banco apto depois de conferir tudo.
# Uso (conectado como proprietário dos schemas, com PGHOST/PGUSER/PGPASSWORD do administrador):
#   W9_RUNTIME_ROLE=w9_runtime W9_RUNTIME_URL=postgresql://w9_runtime:<senha>@127.0.0.1:5432/qualquer \
#   W9_SIGNING_KEY=<chave de assinatura do evento> restaurar-backup.sh <arquivo.dump> <banco_novo> [arquivo.inventario]
# Etapas (qualquer falha encerra com código != 0 e a mensagem "NÃO liberar"):
#   1. Valida o arquivo: sha256 (se houver .sha256 ao lado), índice do pg_restore, schemas das três fases.
#   2. Confere os papéis (donos dos objetos e runtime) e restaura em banco novo, numa transação única.
#   3. Reaplica as permissões de runtime das três fases (inclusive as de NÍVEL DE BANCO, que o pg_dump não leva)
#      e confere as permissões efetivas.
#   4. Confere o inventário (linhas e md5 por tabela, gatilhos habilitados) contra o do backup, e que nenhum
#      gatilho de imutabilidade está desabilitado.
#   5. Confere o sha256 gravado de cada anexo, documento e anexo de substituição contra o conteúdo restaurado.
#   6. Sobe o runtime real como o papel de runtime (manifestos das fases 1, 2 e 3, acesso fail-closed), audita
#      as assinaturas HMAC de fichas, classificações e manifestos e faz verificações HTTP (verificar-restauracao.mjs).
#   7. Relatório. VOLTAR À OPERAÇÃO É MANUAL: apontar W9_DATABASE_URL para o banco novo é decisão do responsável.
# Nunca imprime senhas nem a chave de assinatura.
set -eu
umask 077
ARQ="${1:?Uso: restaurar-backup.sh <arquivo.dump> <banco_novo> [inventario]}"
NOVO="${2:?Informe o nome do banco novo}"
INV="${3:-}"
RUNTIME="${W9_RUNTIME_ROLE:-w9_runtime}"
: "${W9_RUNTIME_URL:?Defina W9_RUNTIME_URL (DSN do papel de runtime; o nome do banco é trocado pelo banco novo)}"
: "${W9_SIGNING_KEY:?Defina W9_SIGNING_KEY (só é repassada ao verificador, nunca impressa)}"
AQUI="$(cd "$(dirname "$0")" && pwd)"; SIS="$AQUI/../.."
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
falha() { echo "FALHA na etapa $1: $2" >&2; echo "Banco $NOVO NÃO liberar para operação." >&2; exit 1; }
A() { psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
N() { psql -X -q -v ON_ERROR_STOP=1 -d "$NOVO" "$@"; }
etapa() { echo "[$1/7] $2"; }

etapa 1 'Validando o arquivo de backup'
[ -f "$ARQ" ] || falha 1 "arquivo $ARQ não existe"
SOMA="${ARQ%.dump}.sha256"
if [ -f "$SOMA" ]; then
  (cd "$(dirname "$ARQ")" && grep " $(basename "$ARQ")\$" "$(basename "$SOMA")" | sha256sum -c --quiet -) || falha 1 'sha256 do dump não confere'
  if [ -n "$INV" ]; then (cd "$(dirname "$INV")" && grep " $(basename "$INV")\$" "$SOMA" | sha256sum -c --quiet -) || falha 1 'sha256 do inventário não confere'; fi
  echo '  sha256 conferido.'
else
  echo '  sem arquivo .sha256 ao lado do dump: integridade só pelo índice do pg_restore.'
fi
pg_restore -l "$ARQ" > "$TMP/indice" 2> "$TMP/erro" || falha 1 "pg_restore não lê o arquivo: $(head -c 300 "$TMP/erro")"
for s in w9_avaliacao w9_fase2 w9_fase3; do
  grep -Eq "SCHEMA - $s " "$TMP/indice" || falha 1 "schema $s ausente do backup"
done
echo "  índice com $(grep -c '^[0-9]' "$TMP/indice") entradas; schemas w9_avaliacao, w9_fase2 e w9_fase3 presentes."

etapa 2 "Conferindo papéis e restaurando em banco NOVO ($NOVO)"
echo "$NOVO" | grep -Eq '^[a-z_][a-z0-9_]{0,62}$' || falha 2 'nome do banco novo inválido (minúsculas, dígitos e _)'
[ "$(A -At -c "SELECT count(*) FROM pg_database WHERE datname = '$NOVO'")" = 0 ] || falha 2 "banco $NOVO já existe; a recuperação nunca escreve num banco existente"
# Donos de objetos no índice: "<id>; <oid> <oid> <TIPO> <schema> <nome> <dono>" (último campo).
awk '/^[0-9]+;/ {print $NF}' "$TMP/indice" | sort -u > "$TMP/donos"; echo "$RUNTIME" >> "$TMP/donos"
for p in $(sort -u "$TMP/donos"); do
  [ "$(echo "SELECT count(*) FROM pg_roles WHERE rolname = :'p'" | A -At -v p="$p")" = 1 ] || falha 2 "papel $p não existe neste servidor (crie-o antes; ver deploy/README.md)"
done
[ "$(echo "SELECT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls)::int FROM pg_roles WHERE rolname = :'p'" | A -At -v p="$RUNTIME")" = 0 ] || falha 2 "papel de runtime $RUNTIME tem privilégio administrativo"
echo "  papéis presentes: $(sort -u "$TMP/donos" | tr '\n' ' ')"
A -c "CREATE DATABASE \"$NOVO\" TEMPLATE template0 ENCODING 'UTF8'"
if ! pg_restore --exit-on-error --single-transaction -d "$NOVO" "$ARQ" 2> "$TMP/erro"; then
  A -c "DROP DATABASE IF EXISTS \"$NOVO\"" || true
  falha 2 "pg_restore falhou (banco novo removido): $(head -c 400 "$TMP/erro")"
fi
echo '  restaurado numa transação única.'

etapa 3 'Reaplicando e conferindo as permissões de runtime das três fases'
N -v runtime_role="$RUNTIME" -f "$SIS/fase1/sql/permissoes-runtime.sql"
N -v runtime_role="$RUNTIME" -f "$SIS/fase2/sql/fase2-permissoes-runtime.sql"
N -v runtime_role="$RUNTIME" -f "$SIS/fase3/sql/fase3-permissoes-runtime.sql"
[ "$(N -At -v runtime_role="$RUNTIME" -f "$SIS/fase3/sql/fase3-permissoes-conferir.sql")" = t ] || falha 3 'permissões da fase 3 incompletas'
OK="$(echo "SELECT has_database_privilege(:'r', current_database(), 'CONNECT')
  AND NOT has_database_privilege('public', current_database(), 'TEMPORARY')
  AND has_schema_privilege(:'r', 'w9_avaliacao', 'USAGE') AND has_schema_privilege(:'r', 'w9_fase2', 'USAGE')
  AND NOT has_schema_privilege(:'r', 'w9_avaliacao', 'CREATE') AND NOT has_schema_privilege(:'r', 'w9_fase2', 'CREATE')
  AND NOT has_schema_privilege(:'r', 'w9_fase3', 'CREATE')
  AND NOT has_table_privilege(:'r', 'w9_avaliacao.auditoria', 'UPDATE') AND NOT has_table_privilege(:'r', 'w9_fase3.f3_historico', 'UPDATE')" | N -At -v r="$RUNTIME")"
[ "$OK" = t ] || falha 3 'permissões de banco/schema do runtime não conferem (CONNECT, sem TEMPORARY público, sem CREATE, sem UPDATE em trilhas)'
echo "  permissões conferidas para $RUNTIME (CONNECT, USAGE, sem CREATE, trilhas sem UPDATE)."

etapa 4 'Conferindo inventário e gatilhos'
N -At -f "$SIS/fase3/sql/inventario-backup.sql" > "$TMP/inventario"
DESAB="$(N -At -c "SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND t.tgenabled = 'D' AND n.nspname IN ('w9_avaliacao','w9_fase2','w9_fase3')")"
[ "$DESAB" = 0 ] || falha 4 "$DESAB gatilho(s) desabilitado(s) no banco restaurado"
if [ -n "$INV" ]; then
  [ -f "$INV" ] || falha 4 "inventário $INV não existe"
  if ! diff "$INV" "$TMP/inventario" > "$TMP/diff"; then
    falha 4 "inventário diverge do backup: $(grep '^[<>]' "$TMP/diff" | head -6 | tr '\n' ' ')"
  fi
  echo "  inventário idêntico ao do backup ($(grep -c '^tabela|' "$INV") tabelas, linhas e md5)."
else
  echo '  sem inventário do backup: só gatilhos conferidos (recomendado usar o .inventario gerado por fazer-backup.sh).'
fi
grep '^gatilhos|' "$TMP/inventario" | sed 's/^/  /'

etapa 5 'Recalculando o sha256 de anexos, documentos e anexos de substituição (conteúdo base64 decodificado)'
RUIM="$(N -At -c "SELECT (SELECT count(*) FROM w9_fase3.f3_anexo WHERE encode(sha256(decode(conteudo,'base64')),'hex') <> sha256)
  + (SELECT count(*) FROM w9_fase3.f3_documento WHERE encode(sha256(decode(conteudo,'base64')),'hex') <> sha256)
  + (SELECT count(*) FROM w9_fase3.f3_substituicao_anexo WHERE encode(sha256(decode(conteudo,'base64')),'hex') <> sha256)")"
TOT="$(N -At -c "SELECT (SELECT count(*) FROM w9_fase3.f3_anexo) + (SELECT count(*) FROM w9_fase3.f3_documento) + (SELECT count(*) FROM w9_fase3.f3_substituicao_anexo)")"
[ "$RUIM" = 0 ] || falha 5 "$RUIM arquivo(s) com sha256 divergente"
echo "  $TOT arquivo(s) conferido(s), nenhum divergente."

etapa 6 'Subindo o runtime real no banco restaurado (manifestos, assinaturas, HTTP)'
W9_RESTAURAR_BANCO="$NOVO" node "$AQUI/verificar-restauracao.mjs" || falha 6 'verificação do runtime falhou'

etapa 7 'Relatório'
echo "RESTAURAÇÃO CONFERIDA: banco $NOVO apto. Voltar à operação é manual: aponte W9_DATABASE_URL para $NOVO,"
echo "reinicie o serviço e confira com deploy/verificar-no-ar.mjs. O banco anterior não foi tocado."
