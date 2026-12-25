#!/bin/sh
# Recuperação oficial de um backup W9 (fases 1, 2 e 3) em PostgreSQL 16 (auditoria geral P2-GERAL-12).
# Restaura SEMPRE num banco NOVO, nunca no banco em operação, e só declara o banco apto depois de conferir tudo.
# Uso (conectado como proprietário dos schemas, com PGHOST/PGUSER/PGPASSWORD do administrador):
#   W9_RUNTIME_ROLE=w9_runtime W9_RUNTIME_URL=postgresql://w9_runtime:<senha>@127.0.0.1:5432/qualquer \
#   W9_SIGNING_KEY=<chave de assinatura do evento> restaurar-backup.sh [--emergencial] [--sistema <pasta>] <arquivo.dump> <banco_novo>
# Na VPS (W9_DADOS definido), a DSN do runtime e a chave que não forem informadas são lidas de $W9_DADOS/runtime.env.
# --sistema: pasta `sistema` da versão que vai usar o banco, quando não é esta (voltar atrás). As permissões, o inventário e o
# runtime da etapa 6 passam a ser os dela: é com ela que o banco precisa conferir.
# Modo CERTIFICADO (padrão, reauditoria 3): exige ao lado do dump o manifesto <base>.sha256 e o inventário
# <base>.inventario gerados por fazer-backup.sh. O manifesto precisa listar exatamente o dump e o inventário, e os dois
# precisam conferir. Falta, manifesto incompleto ou arquivo trocado: falha, nada é restaurado.
# Modo EMERGENCIAL (--emergencial): para quando o manifesto ou o inventário se perderam. Faz todas as outras conferências,
# mas o resultado é "RESTAURAÇÃO EMERGENCIAL NÃO CERTIFICADA" com código de saída 10 (nunca 0): voltar à operação com
# esse banco exige decisão registrada do responsável.
# Etapas (qualquer falha encerra com código 1 e a mensagem "NÃO liberar"):
#   1. Valida o arquivo: manifesto sha256 e inventário (certificado), índice do pg_restore, schemas das três fases.
#   2. Confere os papéis (donos, runtime, e que W9_RUNTIME_ROLE é o usuário da DSN de runtime) e restaura em banco novo,
#      numa transação única.
#   3. Reaplica as permissões de runtime das três fases (inclusive as de NÍVEL DE BANCO, que o pg_dump não leva)
#      e confere as permissões efetivas.
#   4. Confere o inventário (linhas e md5 por tabela, gatilhos habilitados) contra o do backup, e que nenhum
#      gatilho de imutabilidade está desabilitado.
#   5. Confere o sha256 gravado de cada anexo, documento e anexo de substituição contra o conteúdo restaurado.
#   6. Sobe o runtime real como o papel de runtime (manifestos das fases 1, 2 e 3, acesso fail-closed), audita
#      as assinaturas HMAC de fichas, classificações e manifestos e faz verificações HTTP (verificar-restauracao.mjs).
#      "Chave comprovada" só quando há ao menos um registro assinado conferido; sem nenhum, o relatório diz que a chave
#      NÃO foi comprovada (não é o mesmo que estar certa).
#   7. Relatório e certificado: grava no próprio banco (comentário) de qual backup ele veio, os sha256 e a versão que o conferiu.
#      trocar-banco.sh só põe em operação um banco com esse certificado. Qualquer falha antes daqui deixa o banco sem ele.
#      VOLTAR À OPERAÇÃO É MANUAL e decisão do responsável.
# Nunca imprime senhas nem a chave de assinatura.
set -eu
umask 077
MODO=certificado; AQUI="$(cd "$(dirname "$0")" && pwd)"; SIS="$AQUI/../.."
while :; do case "${1:-}" in
  --emergencial) MODO=emergencial; shift;;
  --sistema) SIS="${2:?Informe a pasta sistema da versão que vai usar o banco}"; shift 2;;
  *) break;;
esac; done
ARQ="${1:?Uso: restaurar-backup.sh [--emergencial] [--sistema <pasta>] <arquivo.dump> <banco_novo>}"
NOVO="${2:?Informe o nome do banco novo}"
[ $# -le 2 ] || { echo 'Uso: restaurar-backup.sh [--emergencial] [--sistema <pasta>] <arquivo.dump> <banco_novo> (o inventário é o <base>.inventario ao lado do dump)' >&2; exit 1; }
RUNTIME="${W9_RUNTIME_ROLE:-w9_runtime}"
if [ -n "${W9_DADOS:-}" ] && [ -r "$W9_DADOS/runtime.env" ]; then
  : "${W9_RUNTIME_URL:=$(sed -n 's/^W9_DATABASE_URL=//p' "$W9_DADOS/runtime.env")}" "${W9_SIGNING_KEY:=$(sed -n 's/^W9_SIGNING_KEY=//p' "$W9_DADOS/runtime.env")}"
fi
: "${W9_RUNTIME_URL:?Defina W9_RUNTIME_URL (DSN do papel de runtime; o nome do banco é trocado pelo banco novo)}"
: "${W9_SIGNING_KEY:?Defina W9_SIGNING_KEY (só é repassada ao verificador, nunca impressa)}"
export W9_RUNTIME_URL W9_SIGNING_KEY
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
falha() { echo "FALHA na etapa $1: $2" >&2; echo "Banco $NOVO NÃO liberar para operação." >&2; exit 1; }
A() { psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
N() { psql -X -q -v ON_ERROR_STOP=1 -d "$NOVO" "$@"; }
etapa() { echo "[$1/7] $2"; }
PENDENCIAS=''
pendente() { PENDENCIAS="$PENDENCIAS
  - $1"; echo "  AVISO (emergencial): $1"; }
echo "Modo: $MODO"
for c in node psql pg_restore; do command -v "$c" > /dev/null || falha 1 "falta o programa $c (precisa do Node 22 e do cliente do PostgreSQL 16; ver deploy/README.md)"; done
SIS="$(cd "$SIS" 2>/dev/null && pwd)" && [ -f "$SIS/fase3/deploy/verificar-restauracao.mjs" ] && [ -f "$SIS/fase3/sql/inventario-backup.sql" ] || falha 1 'a pasta de --sistema não existe ou não é a pasta sistema de uma versão completa'
# Na VPS cada versão fica em /w9/src/<SHA completo>/sistema: a pasta de cima diz qual é.
VERSAO="$(basename "$(dirname "$SIS")")"; echo "$VERSAO" | grep -Eqx '[0-9a-f]{40}' || VERSAO=-

etapa 1 'Validando o arquivo de backup'
[ -f "$ARQ" ] || falha 1 "arquivo $ARQ não existe"
case "$ARQ" in *.dump) ;; *) falha 1 'o arquivo de backup precisa terminar em .dump (nome gerado por fazer-backup.sh)';; esac
SOMA="${ARQ%.dump}.sha256"; INV="${ARQ%.dump}.inventario"
DUMPN="$(basename "$ARQ")"; INVN="$(basename "$INV")"; BASE="${DUMPN%.dump}"
# O nome vai para o certificado (etapa 7) e é por ele que trocar-banco.sh acha os arquivos.
case "$BASE" in ''|.*|-*) ESTRANHOS=1;; *) ESTRANHOS="$(printf '%s' "$BASE" | tr -d 'A-Za-z0-9._-' | wc -c)";; esac
[ "$ESTRANHOS" -eq 0 ] || falha 1 'o nome do arquivo de backup só pode ter letras sem acento, dígitos, ponto, hífen e _ (nome gerado por fazer-backup.sh)'
SDUMP="$(sha256sum < "$ARQ" | cut -c1-64)"
if [ -f "$SOMA" ]; then
  # Reauditoria 4 (P2-GERAL-12): o manifesto é lido por um analisador, nunca por expressão regular com os nomes.
  # Cada linha precisa ser exatamente "<64 hex minúsculos><2 espaços><nome>"; o nome é comparado LITERALMENTE com o
  # do dump e o do inventário pedidos. Linha inválida, nome desconhecido (entrada extra) ou repetido: recusa. O sha256
  # é calculado direto dos arquivos pedidos e comparado com o do manifesto (o sha256sum -c não escolhe o arquivo).
  W9_SOMA="$SOMA" W9_DUMPN="$DUMPN" W9_INVN="$INVN" node -e '
    const { readFileSync } = require("node:fs"); const e = process.env, vistos = new Map();
    const texto = readFileSync(e.W9_SOMA, "latin1"), linhas = texto.split("\n");
    if (linhas.at(-1) === "") linhas.pop();
    for (const [k, l] of linhas.entries()) {
      const h = l.slice(0, 64), sep = l.slice(64, 66), nome = l.slice(66);
      if (!/^[0-9a-f]{64}$/.test(h) || sep !== "  " || !nome) { console.log("erro linha " + (k + 1) + " fora do formato <sha256><2 espaços><nome>"); process.exit(0); }
      if (nome !== e.W9_DUMPN && nome !== e.W9_INVN) { console.log("erro entrada extra na linha " + (k + 1) + " (nome que não é o dump nem o inventário pedidos)"); process.exit(0); }
      if (vistos.has(nome)) { console.log("erro nome repetido na linha " + (k + 1)); process.exit(0); }
      vistos.set(nome, h);
    }
    console.log("dump " + (vistos.get(e.W9_DUMPN) ?? "-")); console.log("inv " + (vistos.get(e.W9_INVN) ?? "-"));
  ' > "$TMP/manifesto" || falha 1 "manifesto $(basename "$SOMA") ilegível"
  grep -q '^erro ' "$TMP/manifesto" && falha 1 "manifesto $(basename "$SOMA") recusado: $(sed -n 's/^erro //p' "$TMP/manifesto")"
  HDUMP="$(sed -n 's/^dump //p' "$TMP/manifesto")"; HINV="$(sed -n 's/^inv //p' "$TMP/manifesto")"
  [ "$HDUMP" != - ] || falha 1 "manifesto $(basename "$SOMA") não lista o dump $DUMPN"
  if [ "$HINV" = - ]; then
    [ "$MODO" = emergencial ] && pendente "manifesto não lista o inventário $INVN" || falha 1 "manifesto $(basename "$SOMA") incompleto: não lista o inventário $INVN"
  fi
  [ "$SDUMP" = "$HDUMP" ] || falha 1 'sha256 do dump não confere com o manifesto (arquivo corrompido ou trocado)'
  if [ "$HINV" != - ]; then
    [ -f "$INV" ] || falha 1 "inventário $INVN listado no manifesto não existe"
    [ "$(sha256sum < "$INV" | cut -c1-64)" = "$HINV" ] || falha 1 'sha256 do inventário não confere com o manifesto (arquivo corrompido ou trocado)'
  fi
  echo '  manifesto sha256 conferido (nomes exatos, hash calculado dos arquivos pedidos).'
elif [ "$MODO" = emergencial ]; then
  pendente "sem manifesto $(basename "$SOMA"): integridade só pelo índice do pg_restore"
else
  falha 1 "manifesto $(basename "$SOMA") ausente: a recuperação certificada exige o manifesto e o inventário gerados por fazer-backup.sh (use --emergencial só com decisão do responsável)"
fi
if [ ! -f "$INV" ]; then
  [ "$MODO" = emergencial ] || falha 1 "inventário $INVN ausente: a recuperação certificada exige o inventário do backup"
  pendente "sem inventário $INVN: linhas e md5 das tabelas não serão comparados"; INV=''
fi
[ -z "$INV" ] || grep -q '^formato|w9-inventario-v1$' "$INV" || falha 1 "inventário $INVN em formato desconhecido ou incompleto"
pg_restore -l "$ARQ" > "$TMP/indice" 2> "$TMP/erro" || falha 1 "pg_restore não lê o arquivo: $(head -c 300 "$TMP/erro")"
for s in w9_avaliacao w9_fase2 w9_fase3; do
  grep -Eq "SCHEMA - $s " "$TMP/indice" || falha 1 "schema $s ausente do backup"
done
echo "  índice com $(grep -c '^[0-9]' "$TMP/indice") entradas; schemas w9_avaliacao, w9_fase2 e w9_fase3 presentes."

etapa 2 "Conferindo papéis e restaurando em banco NOVO ($NOVO)"
echo "$NOVO" | grep -Eq '^[a-z_][a-z0-9_]{0,62}$' || falha 2 'nome do banco novo inválido (minúsculas, dígitos e _)'
# O papel informado precisa ser o usuário da DSN de runtime: senão as permissões seriam conferidas para um papel e o
# runtime subiria com outro.
USUARIO_DSN="$(node -e 'try { process.stdout.write(decodeURIComponent(new URL(process.env.W9_RUNTIME_URL).username)) } catch { process.exit(1) }')" || falha 2 'W9_RUNTIME_URL inválida'
[ "$USUARIO_DSN" = "$RUNTIME" ] || falha 2 "W9_RUNTIME_ROLE ($RUNTIME) não é o usuário da DSN de runtime ($USUARIO_DSN)"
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
for f in fase1/sql/permissoes-runtime.sql fase2/sql/fase2-permissoes-runtime.sql fase3/sql/fase3-permissoes-runtime.sql; do
  N -v runtime_role="$RUNTIME" -f "$SIS/$f" || falha 3 "as permissões de $f não servem para este banco (motivo acima). Se o backup é de uma versão anterior, repita em outro banco com --sistema <pasta sistema daquela versão>"
done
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
  echo '  sem inventário do backup (emergencial): só gatilhos conferidos.'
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
# Reauditoria 4 (P2-GERAL-12): prova de que a DSN do runtime chega ao MESMO banco que o administrador acabou de restaurar,
# na MESMA instância: uma marca aleatória gravada como comentário do banco novo e o início do postmaster desta instância
# precisam ser lidos pela conexão do runtime. Banco de mesmo nome noutra instância não tem a marca: recusa.
PROVA="w9-restauracao:$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')"
A -c "COMMENT ON DATABASE \"$NOVO\" IS '$PROVA'"
INICIO="$(A -At -c 'SELECT pg_postmaster_start_time()::text')"
if ! W9_RESTAURAR_BANCO="$NOVO" W9_RESTAURAR_PROVA="$PROVA" W9_RESTAURAR_INICIO="$INICIO" node "$SIS/fase3/deploy/verificar-restauracao.mjs" > "$TMP/verificacao" 2>&1; then
  A -c "COMMENT ON DATABASE \"$NOVO\" IS NULL" || true; cat "$TMP/verificacao"; falha 6 'verificação do runtime falhou'
fi
A -c "COMMENT ON DATABASE \"$NOVO\" IS NULL"
cat "$TMP/verificacao"
CHAVE='comprovada (ao menos um registro assinado conferido)'
grep -q 'chave NÃO comprovada' "$TMP/verificacao" && CHAVE='NÃO comprovada: nenhum registro assinado para conferir'

etapa 7 'Relatório e certificado'
echo "Chave de assinatura: $CHAVE."
# O inventário do certificado é o do banco restaurado; na certificada, igual ao do backup (etapa 4). O formato é lido por trocar-banco.sh.
SITUACAO=certificada; [ "$MODO" = certificado ] || SITUACAO=emergencial
A -c "COMMENT ON DATABASE \"$NOVO\" IS 'w9-restaurado: $SITUACAO; backup $BASE; dump $SDUMP; inventario $(sha256sum < "$TMP/inventario" | cut -c1-64); versao $VERSAO; em $(date -u +%Y-%m-%dT%H:%M:%SZ)'" || falha 7 'não foi possível gravar o certificado no banco'
if [ "$MODO" = emergencial ]; then
  echo "RESTAURAÇÃO EMERGENCIAL NÃO CERTIFICADA: banco $NOVO restaurado e conferido, com estas pendências:$PENDENCIAS"
  echo "Voltar à operação com ele exige decisão registrada do responsável (trocar-banco.sh --decisao). O banco anterior não foi tocado."
  exit 10
fi
echo "RESTAURAÇÃO CONFERIDA (certificada: manifesto e inventário): banco $NOVO apto. Voltar à operação é manual:"
echo "com o app parado, ponha-o em operação com deploy/trocar-banco.sh --backup $BASE $NOVO (deploy/README.md, 'Voltar atrás'), publique e confira com deploy/verificar-no-ar.mjs. O banco anterior não foi tocado."
