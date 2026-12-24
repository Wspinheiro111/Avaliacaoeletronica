#!/bin/sh
# Põe em operação um banco restaurado, trocando os nomes (deploy/README.md, "Voltar atrás"). Auditoria P3-DA23-02.
# O banco em operação passa a se chamar <guardado> e o <restaurado> assume o nome dele. As duas mudanças de nome vão numa
# transação só: ou valem as duas, ou nenhuma. Nenhum banco é apagado e nenhum dado é escrito.
# Uso (PGDATABASE = nome do banco em operação; PGHOST/PGPORT/PGUSER do administrador; W9_DADOS = pasta com admin.pw, runtime.env e backups/):
#   trocar-banco.sh --situacao <restaurado> [<guardado>]         só mostra: bancos, origem do restaurado, quem está conectado e o próximo passo
#   trocar-banco.sh --backup <w9-UTC> <restaurado> [<guardado>]  faz a troca; se uma troca à mão parou no meio, completa
#   trocar-banco.sh --desfazer <restaurado> [<guardado>]         volta os nomes ao que eram; também a partir de uma troca parada no meio
# <guardado> é opcional: sem ele, o nome é o do banco em operação com o final _anterior.
# Só entra em operação um banco de origem provada. Na troca, o <restaurado> precisa:
#   1. ter o certificado que restaurar-backup.sh grava nele quando a restauração termina conferida;
#   2. ser do backup pedido em --backup, com o dump e o inventário do manifesto oficial guardado em $W9_DADOS/backups;
#   3. ter os mesmos eventos do banco em operação;
#   4. continuar igual ao inventário do backup, refeito agora, tabela por tabela.
# Na volta, o <guardado> precisa ser o mesmo banco que a troca guardou.
# Exceções, sempre por extenso e gravadas no registro da troca:
#   --evento <identidade>         confirma o evento quando não há com o que comparar, ou quando ele é mesmo outro (servidor novo)
#   --decisao '<quem e por quê>'  aceita uma restauração EMERGENCIAL, feita sem o manifesto ou sem o inventário
# Recusa, sem mudar nada, se o app estiver no ar ou se houver alguém conectado a um dos bancos: não derruba ninguém, lista quem é.
# Código 0: feito, ou não havia o que fazer. Código 1: recusado ou falhou, e nada mudou. Código 2: a conexão caiu e não foi
# possível conferir o resultado (rodar com --situacao antes de qualquer outra coisa). Não imprime senhas.
set -eu
uso() {
  echo 'Uso: PGDATABASE=<banco em operação> trocar-banco.sh --situacao <restaurado> [<guardado>]
     trocar-banco.sh --backup <w9-UTC> [--evento <identidade>] [--decisao <texto>] <restaurado> [<guardado>]
     trocar-banco.sh --desfazer [--evento <identidade>] <restaurado> [<guardado>]' >&2; exit 1; }
ACAO=trocar; BACKUP=''; EVENTO=''; DECISAO=''; NOVO=''; GUARD=''
while [ $# -gt 0 ]; do
  case "$1" in
    --situacao|--desfazer) [ "$ACAO" = trocar ] || uso; ACAO="${1#--}";;
    --backup|--evento|--decisao) [ $# -ge 2 ] && [ -n "$2" ] || uso
      case "$1" in --backup) BACKUP="$2";; --evento) EVENTO="$2";; *) DECISAO="$2";; esac; shift;;
    ''|--*) uso;;
    *) if [ -z "$NOVO" ]; then NOVO="$1"; elif [ -z "$GUARD" ]; then GUARD="$1"; else uso; fi;;
  esac
  shift
done
[ -n "$NOVO" ] || uso
[ "$ACAO" != desfazer ] || [ -z "$BACKUP$DECISAO" ] || uso
[ -n "${PGDATABASE:-}" ] && [ -n "${W9_DADOS:-}" ] || { echo 'Defina PGDATABASE (banco em operação) e W9_DADOS (pasta com admin.pw e runtime.env). Nada foi mudado.' >&2; exit 1; }
OP="$PGDATABASE"; GUARD="${GUARD:-${OP}_anterior}"
# Até a transação começar, qualquer falha (inclusive do psql, que sai com outros números) é código 1: nada mudou.
FASE=antes
trap 'R=$?; if [ "$FASE" = antes ] && [ "$R" -gt 1 ]; then echo "FALHA antes de começar a troca (motivo acima). Nada foi mudado." >&2; exit 1; fi' EXIT
if [ -f "$W9_DADOS/admin.pw" ]; then PGPASSWORD="$(cat "$W9_DADOS/admin.pw")"; export PGPASSWORD; fi
AQUI="$(cd "$(dirname "$0")" && pwd)"
recusa() { echo "RECUSADO: $1" >&2; echo 'Nada foi mudado.' >&2; exit 1; }
# O texto inteiro, e não linha a linha: os nomes entram no SQL e em caminhos de arquivo.
MINUSCULAS=abcdefghijklmnopqrstuvwxyz0123456789_; MAIUSCULAS=ABCDEFGHIJKLMNOPQRSTUVWXYZ
for n in "$OP" "$NOVO" "$GUARD"; do
  case "$n" in
    postgres|template0|template1) recusa "$n é um banco do próprio PostgreSQL";;
    ''|[0-9]*|*[!$MINUSCULAS]*) recusa "nome de banco inválido: $n (minúsculas, dígitos e _)";;
  esac
  [ "${#n}" -le 63 ] || recusa "nome de banco longo demais: $n (até 63 caracteres)"
done
[ "$OP" != "$NOVO" ] && [ "$OP" != "$GUARD" ] && [ "$NOVO" != "$GUARD" ] || recusa 'os três nomes precisam ser diferentes'
case "$BACKUP" in [.-]*|*[!$MINUSCULAS$MAIUSCULAS.-]*) recusa "nome de backup inválido: $BACKUP (é o nome dos arquivos sem o final, como w9-20261224T190931Z)";; esac
if [ "$ACAO" = trocar ] && [ -z "$BACKUP" ]; then recusa 'falta dizer qual backup foi escolhido: --backup w9-<UTC> (o nome dos arquivos, sem o final)'; fi
DECISAO="$(printf '%s' "$DECISAO" | tr ';\n\r\t' ',   ')"
[ -z "$DECISAO" ] || [ "${#DECISAO}" -ge 10 ] || recusa 'a decisão precisa dizer quem decidiu e por quê'

# Sempre pelo banco `postgres`: não se muda o nome do banco em que se está conectado.
A() { psql -X -qAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
B() { b="$1"; shift; psql -X -qAt -v ON_ERROR_STOP=1 -d "$b" "$@"; }
oid() { A -c "SELECT coalesce((SELECT oid::text FROM pg_database WHERE datname = '$1'), '-')"; }
ler() { O_OP="$(oid "$OP")" && O_GUARD="$(oid "$GUARD")" && O_NOVO="$(oid "$NOVO")"; }
tem() { if [ "$1" = - ]; then echo 0; else echo 1; fi; }
# O certificado da restauração e o registro da troca são comentários do próprio banco: acompanham o banco quando o nome muda, e
# não passam para uma cópia dele nem para outro banco criado com o mesmo nome.
comentario() { A -c "SELECT coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = '$1'"; }
campo() { printf '%s\n' "$1" | sed -n "s/.*; $2 \([^;]*\).*/\1/p"; }
CERTIFICADO='^w9-restaurado: (certificada|emergencial); backup [A-Za-z0-9._-]+; dump [0-9a-f]{64}; inventario [0-9a-f]{64}; versao ([0-9a-f]{40}|-); em [0-9TZ:-]+$'
MARCA="w9-troca: veio de $NOVO; anterior guardado em $GUARD;"
marcada() { REG="$(comentario "$OP")"; case "$REG" in "$MARCA"*) return 0;; *) return 1;; esac; }
fases() { B "$1" -c "SELECT count(*) FROM pg_namespace WHERE nspname IN ('w9_avaliacao','w9_fase2','w9_fase3')"; }
versao() { B "$1" -c "SELECT CASE WHEN to_regclass('w9_fase2.f2_tpo_decisao') IS NOT NULL THEN 'v3' WHEN to_regclass('w9_fase2.f2_reabertura') IS NOT NULL THEN 'v2'
  WHEN to_regnamespace('w9_fase2') IS NOT NULL THEN 'v1' ELSE 'ausente' END"; }
# Uma linha por evento: <organização>/<evento>#<identidade>|<nome>. A identidade vem do regulamento e dos códigos das danças dele,
# sorteados quando o evento é criado e nunca mudados pelo sistema: dois eventos com o mesmo código e o mesmo nome, criados em
# separado, não coincidem.
eventos() { B "$1" -c "SELECT e.org_id || '/' || e.id || '#' || left(md5(concat_ws('|', e.regulamento_id, (SELECT string_agg(d.id, ',' ORDER BY d.id COLLATE \"C\")
  FROM w9_avaliacao.danca d WHERE d.regulamento_id = e.regulamento_id))), 16) || '|' || translate(e.nome, E'\\n\\r', '  ') FROM w9_avaliacao.evento e ORDER BY e.org_id COLLATE \"C\", e.id COLLATE \"C\"" 2>/dev/null; }
identidade() { printf '%s\n' "$1" | cut -d'|' -f1 | tr '\n' ',' | sed 's/,$//'; }
nomes() { printf '%s\n' "$1" | sed 's/|\(.*\)/ (\1)/' | tr '\n' ',' | sed 's/,$//; s/),/), /g'; }
ultima() { B "$1" -c "SELECT coalesce(max(em), 'nenhuma') FROM w9_avaliacao.auditoria" 2>/dev/null || echo 'não lida'; }
conexoes() { A -F ' | ' -c "SELECT datname, 'usuário ' || usename, 'programa ' || coalesce(nullif(application_name, ''), '(sem nome)'), 'de ' || coalesce(host(client_addr), 'local'),
  'desde ' || to_char(backend_start AT TIME ZONE 'UTC', 'DD/MM HH24:MI:SS') || ' UTC', 'pid ' || pid
  FROM pg_stat_activity WHERE datname IN ('$OP','$GUARD','$NOVO') AND backend_type = 'client backend' AND pid <> pg_backend_pid() ORDER BY datname, backend_start"; }
# Sem conexão não quer dizer parado: o app fecha a dele depois de 10 s sem uso, e abriria outra no banco trocado.
app() { NOAR=0; PORTA="$(sh "$AQUI/../../fase2/deploy/app-no-ar.sh" "$W9_DADOS")" || NOAR=$?; }

# O <restaurado> pode entrar em operação? Só lê. O motivo da recusa fica em PROBLEMA; vazio quer dizer que pode.
origem() {
  PROBLEMA=''; P="$W9_DADOS/backups"; CERT="$(comentario "$NOVO")"
  if [ "$(printf '%s\n' "$CERT" | wc -l)" -ne 1 ] || ! printf '%s\n' "$CERT" | LC_ALL=C grep -Eq "$CERTIFICADO"; then
    PROBLEMA="$NOVO não tem o certificado de uma restauração conferida. Restaure o backup com o restaurar-backup.sh desta versão, até o fim, num banco novo"; return 0; fi
  C_BACKUP="$(campo "$CERT" backup)"; C_DUMP="$(campo "$CERT" dump)"; C_INV="$(campo "$CERT" inventario)"; C_VERSAO="$(campo "$CERT" versao)"
  if [ -n "$BACKUP" ] && [ "$BACKUP" != "$C_BACKUP" ]; then PROBLEMA="$NOVO foi restaurado do backup $C_BACKUP, e o pedido é $BACKUP"; return 0; fi
  case "$CERT" in
    'w9-restaurado: certificada;'*)
      for f in sha256 dump inventario; do
        if [ ! -f "$P/$C_BACKUP.$f" ]; then PROBLEMA="falta $C_BACKUP.$f em $P. Copie para lá os três arquivos do backup escolhido"; return 0; fi
      done
      # O manifesto lista exatamente os dois arquivos, com os sha256 do certificado, e os dois arquivos conferem com ele.
      if [ "$(LC_ALL=C sort "$P/$C_BACKUP.sha256")" != "$(printf '%s  %s\n' "$C_DUMP" "$C_BACKUP.dump" "$C_INV" "$C_BACKUP.inventario" | LC_ALL=C sort)" ]; then
        PROBLEMA="$NOVO não foi restaurado do $C_BACKUP que está em $P: o manifesto é outro"; return 0; fi
      (cd "$P" && sha256sum -c --status "$C_BACKUP.sha256") || { PROBLEMA="os arquivos de $C_BACKUP em $P não conferem com o manifesto (corrompidos ou trocados)"; return 0; };;
    *) if [ -z "$DECISAO" ]; then
        PROBLEMA="a restauração de $NOVO foi EMERGENCIAL: sem o manifesto ou o inventário, nada prova que ele é o backup inteiro. Só com a decisão do responsável: --decisao '<quem decidiu e por quê>'"; return 0; fi;;
  esac
  E_NOVO="$(eventos "$NOVO")" && [ -n "$E_NOVO" ] || { PROBLEMA="$NOVO não tem nenhum evento"; return 0; }
  I_NOVO="$(identidade "$E_NOVO")"; E_REF="$(eventos "$REF")" || E_REF=''
  if [ -n "$EVENTO" ]; then
    [ "$EVENTO" = "$I_NOVO" ] || PROBLEMA="$NOVO não é do evento pedido em --evento. Ele é de: $(nomes "$E_NOVO")"
  elif [ -z "$E_REF" ]; then
    PROBLEMA="não deu para ler o evento de $REF e comparar. $NOVO é de: $(nomes "$E_NOVO"). Se é o evento certo, repita com --evento '$I_NOVO'"
  elif [ "$(identidade "$E_REF")" != "$I_NOVO" ]; then
    PROBLEMA="$NOVO não é do mesmo evento. Em operação: $(nomes "$E_REF"). No restaurado: $(nomes "$E_NOVO"). Só se a mudança de evento é mesmo o que se quer (servidor novo), repita com --evento '$I_NOVO'"
  fi
}
# Ele continua sendo o backup? Refaz agora o inventário (linhas e md5 de cada tabela, gatilhos) e compara com o do certificado.
conteudo() {
  I_AGORA="$(B "$NOVO" -f "$AQUI/../sql/inventario-backup.sql")" || { PROBLEMA="não foi possível ler $NOVO"; return 0; }
  [ "$(printf '%s\n' "$I_AGORA" | sha256sum | cut -c1-64)" != "$C_INV" ] || return 0
  MUDOU="$(printf '%s\n' "$I_AGORA" | diff - "$P/$C_BACKUP.inventario" 2>/dev/null | sed -n 's/^[<>] [a-z]*|\([^|]*\).*/\1/p' | sort -u | tr '\n' ' ')"
  PROBLEMA="$NOVO mudou depois de restaurado e já não é o backup $C_BACKUP${MUDOU:+ (diferença em: ${MUDOU% })}. Restaure o backup de novo, em outro banco. Se importa o que foi gravado nele, faça antes um backup dele e restaure esse"
}

ler
ESTADO="$(tem "$O_OP")$(tem "$O_GUARD")$(tem "$O_NOVO")"
# Com que banco comparar o evento: o que está em operação ou, numa troca parada no meio, o que ficou guardado.
REF="$OP"; if [ "$ESTADO" = 011 ]; then REF="$GUARD"; fi

if [ "$ACAO" = situacao ]; then
  mostrar() { if [ "$3" = - ]; then echo "  $1 $2: não existe"; else echo "  $1 $2: existe (oid $3, w9_fase2 $(versao "$2"), última gravação $(ultima "$2"))"; fi; }
  echo 'Bancos:'
  mostrar 'em operação ' "$OP" "$O_OP"; mostrar 'guardado    ' "$GUARD" "$O_GUARD"; mostrar 'restaurado  ' "$NOVO" "$O_NOVO"
  app; case "$NOAR" in 0) echo "Sistema: NO AR (porta $PORTA). Antes da troca: docker compose stop app.";; 1) echo 'Sistema: parado.';; *) echo 'Sistema: não deu para saber se está parado; a troca vai recusar.';; esac
  C="$(conexoes)"
  if [ -n "$C" ]; then echo 'Conectados agora (a troca recusa enquanto houver alguém):'; echo "$C" | sed 's/^/  /'; else echo 'Ninguém conectado a esses bancos.'; fi
  PEDIR=''
  case "$ESTADO" in
    101|011)
      origem; [ -n "$PROBLEMA" ] || conteudo
      if [ -n "$PROBLEMA" ]; then echo "Origem: NÃO CONFERE, a troca vai recusar: $PROBLEMA"
      else echo "Origem: CONFERE. $NOVO é o backup $C_BACKUP, inteiro e sem mudança, de: $(nomes "$E_NOVO")"; PEDIR="rodar com --backup $C_BACKUP no lugar de --situacao"; fi;;
  esac
  case "$ESTADO" in
    101) echo "Situação: TROCA NÃO FEITA. Próximo passo: ${PEDIR:-resolver o que diz a linha Origem}.";;
    011) echo "Situação: TROCA PARADA NO MEIO. Falta o banco $OP; o sistema não sobe assim, e nenhum dado se perdeu."
         if [ -n "$PEDIR" ]; then echo "Próximo passo: $PEDIR para completar, ou com --desfazer para voltar."
         else echo 'Próximo passo: rodar com --desfazer para voltar. Para completar, antes é preciso resolver o que diz a linha Origem.'; fi;;
    110) if marcada; then echo "Registro: $REG"; echo 'Situação: TROCA FEITA. Próximo passo: publicar o W9_REF da versão deste banco, ou rodar com --desfazer para voltar.'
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
SQL=''; REGISTRO=''; F_GUARD="$O_GUARD"; F_NOVO="$O_NOVO"
if [ "$ACAO" = trocar ]; then
  ENTRA="$NOVO"; F_OP="$O_NOVO"; F_NOVO=-
  case "$ESTADO" in
    101) SQL="ALTER DATABASE \"$OP\" RENAME TO \"$GUARD\";"; F_GUARD="$O_OP";;
    011) echo "Troca parada no meio ($OP não existe e $GUARD existe): completando.";;
    110) marcada || recusa "o banco $NOVO não existe, e $OP não tem o registro de uma troca com estes nomes. Confira os nomes (--situacao)"
         [ "$(campo "$REG" backup)" = "$BACKUP" ] || recusa "a troca já feita com estes nomes foi do backup $(campo "$REG" backup), e o pedido é $BACKUP"
         echo "A troca já está feita: $REG"; echo 'Nada a fazer.'; exit 0;;
    111) recusa "já existe um banco $GUARD. Para não misturar, informe outro nome para guardar o banco atual: trocar-banco.sh --backup $BACKUP $NOVO <outro_nome>";;
    100) recusa "o banco $NOVO não existe. Confira o nome, ou restaure antes com restaurar-backup.sh";;
    010) recusa "faltam $OP e $NOVO. Para $GUARD voltar a ser $OP, rode com --desfazer";;
    *) recusa "$OP e $GUARD não existem. Confira os nomes (--situacao lista os bancos do servidor)";;
  esac
  origem; [ -z "$PROBLEMA" ] || recusa "$PROBLEMA"
  VERSAO_SCRIPT="$(basename "$(cd "$AQUI/../../.." && pwd)")"; [ "${#VERSAO_SCRIPT}" -eq 40 ] || VERSAO_SCRIPT=-
  REGISTRO="$MARCA oid do anterior $F_GUARD; evento $I_NOVO${EVENTO:+ (confirmado à mão)}; script $VERSAO_SCRIPT; trocado em $(date -u +%Y-%m-%dT%H:%M:%SZ); decisao ${DECISAO:--}; $CERT"
  SQL="$SQL ALTER DATABASE \"$NOVO\" RENAME TO \"$OP\"; COMMENT ON DATABASE \"$OP\" IS :'registro';"
else
  ENTRA="$GUARD"; F_OP="$O_GUARD"; F_GUARD=-
  case "$ESTADO" in
    110) marcada || recusa "$OP não tem o registro de uma troca com estes nomes (registro atual: '$REG'). Confira os nomes (--situacao)"
         [ "$(campo "$REG" 'oid do anterior')" = "$O_GUARD" ] || recusa "$GUARD não é o banco que a troca guardou (oid $(campo "$REG" 'oid do anterior'), e agora $O_GUARD): alguém criou outro com o mesmo nome"
         [ -z "$EVENTO" ] || [ "$EVENTO" = "$(identidade "$(eventos "$GUARD")")" ] || recusa "$GUARD não é do evento pedido em --evento"
         # O restaurado volta ao nome dele com o certificado de antes; se recebeu dados, a próxima troca acusa.
         REGISTRO="w9-restaurado: ${REG##*; w9-restaurado: }"
         SQL="COMMENT ON DATABASE \"$OP\" IS :'registro'; ALTER DATABASE \"$OP\" RENAME TO \"$NOVO\";"; F_NOVO="$O_OP";;
    011|010) # Troca feita à mão: sem registro, quem confirma que este era o banco em operação é a pessoa, pela identidade do evento.
         E_REF="$(eventos "$GUARD")" && [ -n "$E_REF" ] || recusa "$GUARD não tem nenhum evento"
         [ "$EVENTO" = "$(identidade "$E_REF")" ] || recusa "$OP não existe, e não há registro da troca. $GUARD é de: $(nomes "$E_REF"), com a última gravação em $(ultima "$GUARD"). Se é o banco que estava em operação, repita com --evento '$(identidade "$E_REF")'"
         echo "Troca parada no meio ($OP não existe): voltando $GUARD para $OP.";;
    101|100) echo "A troca não está feita: $OP existe e $GUARD não existe. Nada a desfazer."; exit 0;;
    111) recusa "$OP, $GUARD e $NOVO existem: não é o resultado de uma troca com estes nomes. Confira os nomes (--situacao)";;
    *) recusa "$OP e $GUARD não existem. Confira os nomes (--situacao lista os bancos do servidor)";;
  esac
  SQL="$SQL ALTER DATABASE \"$GUARD\" RENAME TO \"$OP\";"
fi

# Quem entra em operação precisa ser um banco W9 completo.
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
# Por último, com o sistema parado e ninguém conectado: o conteúdo ainda é o do backup.
if [ "$ACAO" = trocar ]; then conteudo; [ -z "$PROBLEMA" ] || recusa "$PROBLEMA"; fi

# Uma transação. Se alguém se conectar neste instante, o PostgreSQL espera 5 s e recusa, e as duas mudanças são descartadas.
FASE=troca; ERRO=0; MSG="$(printf "BEGIN; SET LOCAL lock_timeout = '15s'; %s COMMIT;\n" "$SQL" | A -v registro="$REGISTRO" 2>&1)" || ERRO=1
# O resultado é lido do banco, não suposto pelo código do comando: a conexão pode cair com a troca já gravada.
A_OP="$O_OP"; A_GUARD="$O_GUARD"; A_NOVO="$O_NOVO"
if ! ler; then
  [ -z "$MSG" ] || echo "$MSG" >&2
  echo 'NÃO CONFERIDO: o PostgreSQL parou de responder durante a troca. Ela valeu inteira ou não valeu; rode com --situacao antes de qualquer outra coisa.' >&2; exit 2
fi
if [ "$O_OP $O_GUARD $O_NOVO" = "$F_OP $F_GUARD $F_NOVO" ]; then
  if [ "$ACAO" = trocar ]; then
    echo "TROCA FEITA: $NOVO, o backup $C_BACKUP, agora é $OP (w9_fase2 $V). O banco que estava em operação ficou guardado como $GUARD."
    echo "Evento: $(nomes "$E_NOVO")."
    [ "$C_VERSAO" = - ] || echo "Versão que conferiu este banco na restauração: W9_REF $C_VERSAO."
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
