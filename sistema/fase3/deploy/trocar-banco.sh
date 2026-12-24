#!/bin/sh
# Põe em operação um banco restaurado, trocando os nomes (deploy/README.md, "Voltar atrás", B.5). Auditoria P3-DA23-02.
# O banco em operação passa a se chamar <guardado> e o <restaurado> assume o nome dele. As duas mudanças de nome vão numa
# transação só: ou valem as duas, ou nenhuma. Nenhum banco é apagado e nenhum dado é escrito.
# Uso (PGDATABASE = nome do banco em operação; PGHOST/PGPORT/PGUSER do administrador; W9_DADOS = pasta com admin.pw e runtime.env):
#   trocar-banco.sh --situacao <restaurado> [<guardado>]   só mostra: quais bancos existem, quem está conectado e o próximo passo
#   trocar-banco.sh            <restaurado> [<guardado>]   faz a troca; se uma troca à mão parou no meio, completa
#   trocar-banco.sh --desfazer <restaurado> [<guardado>]   volta os nomes ao que eram; também a partir de uma troca parada no meio
# <guardado> é opcional: sem ele, o nome é o do banco em operação com o final _anterior.
# Recusa, sem mudar nada, se o app estiver no ar ou se houver alguém conectado a um dos bancos: não derruba ninguém, lista quem é.
# Código 0: feito, ou não havia o que fazer. Código 1: recusado ou falhou, e nada mudou. Código 2: a conexão caiu e não foi
# possível conferir o resultado (rodar com --situacao antes de qualquer outra coisa). Não imprime senhas.
set -eu
uso() { echo 'Uso: PGDATABASE=<banco em operação> trocar-banco.sh [--situacao|--desfazer] <restaurado> [<guardado>]' >&2; exit 1; }
ACAO=trocar
case "${1:-}" in --situacao) ACAO=situacao; shift;; --desfazer) ACAO=desfazer; shift;; --*) uso;; esac
[ $# -ge 1 ] && [ $# -le 2 ] || uso
[ -n "${PGDATABASE:-}" ] && [ -n "${W9_DADOS:-}" ] || { echo 'Defina PGDATABASE (banco em operação) e W9_DADOS (pasta com admin.pw e runtime.env). Nada foi mudado.' >&2; exit 1; }
OP="$PGDATABASE"; NOVO="$1"; GUARD="${2:-${OP}_anterior}"
# Até a transação começar, qualquer falha (inclusive do psql, que sai com outros números) é código 1: nada mudou.
FASE=antes
trap 'R=$?; if [ "$FASE" = antes ] && [ "$R" -gt 1 ]; then echo "FALHA antes de começar a troca (motivo acima). Nada foi mudado." >&2; exit 1; fi' EXIT
if [ -f "$W9_DADOS/admin.pw" ]; then PGPASSWORD="$(cat "$W9_DADOS/admin.pw")"; export PGPASSWORD; fi
AQUI="$(cd "$(dirname "$0")" && pwd)"
recusa() { echo "RECUSADO: $1" >&2; echo 'Nada foi mudado.' >&2; exit 1; }
for n in "$OP" "$NOVO" "$GUARD"; do
  # O nome inteiro, e não linha a linha: ele entra no SQL.
  case "$n" in
    postgres|template0|template1) recusa "$n é um banco do próprio PostgreSQL";;
    ''|[0-9]*|*[!abcdefghijklmnopqrstuvwxyz0123456789_]*) recusa "nome de banco inválido: $n (minúsculas, dígitos e _)";;
  esac
  [ "${#n}" -le 63 ] || recusa "nome de banco longo demais: $n (até 63 caracteres)"
done
[ "$OP" != "$NOVO" ] && [ "$OP" != "$GUARD" ] && [ "$NOVO" != "$GUARD" ] || recusa 'os três nomes precisam ser diferentes'

# Sempre pelo banco `postgres`: não se muda o nome do banco em que se está conectado.
A() { psql -X -qAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
oid() { A -c "SELECT coalesce((SELECT oid::text FROM pg_database WHERE datname = '$1'), '-')"; }
ler() { O_OP="$(oid "$OP")" && O_GUARD="$(oid "$GUARD")" && O_NOVO="$(oid "$NOVO")"; }
tem() { if [ "$1" = - ]; then echo 0; else echo 1; fi; }
# Quem fez a troca deixa o registro como comentário do banco que entrou em operação. É ele que diz se a troca já foi feita com
# estes nomes, em vez de supor pela existência dos bancos.
registro() { A -c "SELECT coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = '$OP'"; }
MARCA="w9-troca: veio de $NOVO; anterior guardado em $GUARD;"
marcada() { case "$(registro)" in "$MARCA"*) return 0;; *) return 1;; esac; }
fases() { psql -X -qAt -v ON_ERROR_STOP=1 -d "$1" -c "SELECT count(*) FROM pg_namespace WHERE nspname IN ('w9_avaliacao','w9_fase2','w9_fase3')"; }
versao() { psql -X -qAt -v ON_ERROR_STOP=1 -d "$1" -c "SELECT CASE WHEN to_regclass('w9_fase2.f2_tpo_decisao') IS NOT NULL THEN 'v3' WHEN to_regclass('w9_fase2.f2_reabertura') IS NOT NULL THEN 'v2'
  WHEN to_regnamespace('w9_fase2') IS NOT NULL THEN 'v1' ELSE 'ausente' END"; }
conexoes() { A -F ' | ' -c "SELECT datname, 'usuário ' || usename, 'programa ' || coalesce(nullif(application_name, ''), '(sem nome)'), 'de ' || coalesce(host(client_addr), 'local'),
  'desde ' || to_char(backend_start AT TIME ZONE 'UTC', 'DD/MM HH24:MI:SS') || ' UTC', 'pid ' || pid
  FROM pg_stat_activity WHERE datname IN ('$OP','$GUARD','$NOVO') AND backend_type = 'client backend' AND pid <> pg_backend_pid() ORDER BY datname, backend_start"; }
# Sem conexão não quer dizer parado: o app fecha a dele depois de 10 s sem uso, e abriria outra no banco trocado.
app() { NOAR=0; PORTA="$(sh "$AQUI/../../fase2/deploy/app-no-ar.sh" "$W9_DADOS")" || NOAR=$?; }

ler
ESTADO="$(tem "$O_OP")$(tem "$O_GUARD")$(tem "$O_NOVO")"

if [ "$ACAO" = situacao ]; then
  mostrar() { if [ "$3" = - ]; then echo "  $1 $2: não existe"; else echo "  $1 $2: existe (oid $3, w9_fase2 $(versao "$2"))"; fi; }
  echo 'Bancos:'
  mostrar 'em operação ' "$OP" "$O_OP"; mostrar 'guardado    ' "$GUARD" "$O_GUARD"; mostrar 'restaurado  ' "$NOVO" "$O_NOVO"
  app; case "$NOAR" in 0) echo "Sistema: NO AR (porta $PORTA). Antes da troca: docker compose stop app.";; 1) echo 'Sistema: parado.';; *) echo 'Sistema: não deu para saber se está parado; a troca vai recusar.';; esac
  C="$(conexoes)"
  if [ -n "$C" ]; then echo 'Conectados agora (a troca recusa enquanto houver alguém):'; echo "$C" | sed 's/^/  /'; else echo 'Ninguém conectado a esses bancos.'; fi
  case "$ESTADO" in
    101) echo 'Situação: TROCA NÃO FEITA. Próximo passo: rodar sem --situacao.';;
    011) echo "Situação: TROCA PARADA NO MEIO. Falta o banco $OP; o sistema não sobe assim, e nenhum dado se perdeu."
         echo 'Próximo passo: rodar sem --situacao para completar, ou com --desfazer para voltar.';;
    110) if marcada; then echo 'Situação: TROCA FEITA. Próximo passo: publicar o W9_REF da versão deste banco, ou rodar com --desfazer para voltar.'
         else echo "Situação: NÃO RECONHECIDA. $NOVO não existe e $OP não tem o registro de uma troca com estes nomes. Confira os nomes."; fi;;
    010) echo "Situação: FALTAM $OP E $NOVO. Próximo passo: rodar com --desfazer para $GUARD voltar a ser $OP.";;
    111) echo "Situação: NOME OCUPADO. Já existe um banco $GUARD. Informe outro nome para guardar o banco atual.";;
    100) echo "Situação: SEM BANCO RESTAURADO. $NOVO não existe. Confira o nome ou restaure antes (restaurar-backup.sh).";;
    *) echo "Situação: NÃO RECONHECIDA. $OP e $GUARD não existem. Confira os nomes na lista abaixo.";;
  esac
  echo "Todos os bancos deste servidor: $(A -c "SELECT string_agg(datname, ', ' ORDER BY datname) FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'")"
  exit 0
fi

# O que fazer em cada situação: SQL, qual banco entra em operação, e quais oids precisam estar em cada nome no fim.
SQL=''; F_GUARD="$O_GUARD"; F_NOVO="$O_NOVO"
AGORA="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ "$ACAO" = trocar ]; then
  ENTRA="$NOVO"; F_OP="$O_NOVO"; F_NOVO=-
  case "$ESTADO" in
    101) SQL="ALTER DATABASE \"$OP\" RENAME TO \"$GUARD\";"; F_GUARD="$O_OP";;
    011) echo "Troca parada no meio ($OP não existe e $GUARD existe): completando.";;
    110) marcada || recusa "o banco $NOVO não existe, e $OP não tem o registro de uma troca com estes nomes. Confira os nomes (--situacao)"
         echo "A troca já está feita: $(registro)"; echo 'Nada a fazer.'; exit 0;;
    111) recusa "já existe um banco $GUARD. Para não misturar, informe outro nome para guardar o banco atual: trocar-banco.sh $NOVO <outro_nome>";;
    100) recusa "o banco $NOVO não existe. Confira o nome, ou restaure antes com restaurar-backup.sh";;
    010) recusa "faltam $OP e $NOVO. Para $GUARD voltar a ser $OP, rode com --desfazer";;
    *) recusa "$OP e $GUARD não existem. Confira os nomes (--situacao lista os bancos do servidor)";;
  esac
  SQL="$SQL ALTER DATABASE \"$NOVO\" RENAME TO \"$OP\"; COMMENT ON DATABASE \"$OP\" IS '$MARCA $AGORA';"
else
  ENTRA="$GUARD"; F_OP="$O_GUARD"; F_GUARD=-
  case "$ESTADO" in
    110) marcada || recusa "$OP não tem o registro de uma troca com estes nomes (registro atual: '$(registro)'). Confira os nomes (--situacao)"
         SQL="COMMENT ON DATABASE \"$OP\" IS NULL; ALTER DATABASE \"$OP\" RENAME TO \"$NOVO\";"; F_NOVO="$O_OP";;
    011|010) echo "Troca parada no meio ($OP não existe): voltando $GUARD para $OP.";;
    101|100) echo "A troca não está feita: $OP existe e $GUARD não existe. Nada a desfazer."; exit 0;;
    111) recusa "$OP, $GUARD e $NOVO existem: não é o resultado de uma troca com estes nomes. Confira os nomes (--situacao)";;
    *) recusa "$OP e $GUARD não existem. Confira os nomes (--situacao lista os bancos do servidor)";;
  esac
  SQL="$SQL ALTER DATABASE \"$GUARD\" RENAME TO \"$OP\";"
fi

# Quem entra em operação precisa ser um banco W9 completo; um nome errado não chega ao sistema.
N="$(fases "$ENTRA")" || recusa "não foi possível abrir o banco $ENTRA"
[ "$N" = 3 ] || recusa "$ENTRA não tem os schemas das três fases; não é um banco W9 completo"
V="$(versao "$ENTRA")"

app
case "$NOAR" in
  1) ;;
  0) recusa "o sistema está no ar (porta $PORTA). Pare o app (docker compose stop app) e rode de novo";;
  *) recusa "não deu para confirmar que o sistema está parado (falta PORT em $W9_DADOS/runtime.env, ou o container não vê a rede da máquina). Use o comando do deploy/README.md";;
esac
# Conexões: espera até 5 s pelas passageiras (o teste de saúde do container abre e fecha uma a cada 3 s); as que ficam recusam.
I=0
while :; do
  C="$(conexoes)" || recusa 'não foi possível ver quem está conectado'
  [ -n "$C" ] && [ "$I" -lt 5 ] || break
  I=$((I + 1)); sleep 1
done
if [ -n "$C" ]; then
  echo 'Ainda há quem esteja conectado:' >&2; echo "$C" | sed 's/^/  /' >&2
  recusa 'usuário w9_runtime é o sistema (docker compose stop app); outro usuário é backup ou consulta aberta: espere terminar ou feche. Depois rode de novo'
fi

# Uma transação. Se alguém se conectar neste instante, o PostgreSQL espera 5 s e recusa, e as duas mudanças são descartadas.
FASE=troca; ERRO=0; MSG="$(printf "BEGIN; SET LOCAL lock_timeout = '15s'; %s COMMIT;\n" "$SQL" | A 2>&1)" || ERRO=1
# O resultado é lido do banco, não suposto pelo código do comando: a conexão pode cair com a troca já gravada.
A_OP="$O_OP"; A_GUARD="$O_GUARD"; A_NOVO="$O_NOVO"
if ! ler; then
  [ -z "$MSG" ] || echo "$MSG" >&2
  echo 'NÃO CONFERIDO: o PostgreSQL parou de responder durante a troca. Ela valeu inteira ou não valeu; rode com --situacao antes de qualquer outra coisa.' >&2; exit 2
fi
if [ "$O_OP $O_GUARD $O_NOVO" = "$F_OP $F_GUARD $F_NOVO" ]; then
  if [ "$ACAO" = trocar ]; then
    echo "TROCA FEITA: $NOVO agora é $OP (w9_fase2 $V). O banco que estava em operação ficou guardado como $GUARD."
    echo "Publique o W9_REF que usa o w9_fase2 $V: publicar uma versão mais nova migraria este banco. Para voltar: trocar-banco.sh --desfazer $NOVO $GUARD"
  else
    echo "TROCA DESFEITA: $GUARD voltou a ser $OP (w9_fase2 $V).$([ "$O_NOVO" = - ] || echo " O banco restaurado está em $NOVO, com o que foi gravado nele.")"
    echo "Publique o W9_REF que usa o w9_fase2 $V."
  fi
  exit 0
fi
[ -z "$MSG" ] || echo "$MSG" >&2
if [ "$O_OP $O_GUARD $O_NOVO" = "$A_OP $A_GUARD $A_NOVO" ]; then recusa 'o PostgreSQL não aceitou a troca (motivo acima). As duas mudanças de nome foram descartadas juntas'; fi
echo "NÃO CONFERIDO: os bancos não estão como antes nem como esperado (código do comando: $ERRO). Outra pessoa mudou nomes ao mesmo tempo? Rode com --situacao." >&2
exit 2
