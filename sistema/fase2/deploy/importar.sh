#!/bin/sh
# Importa o snapshot sintético, cria o papel de runtime e aplica as permissões da fase 1 e o schema e as permissões da fase 2.
# Roda UMA vez (marcador `importado`). Não imprime senhas. Variáveis: W9_DADOS (volume privado), W9_SRC (código),
# PGHOST, PGPORT, PGUSER=w9_admin, PGDATABASE=w9_demo_sistema (a senha do administrador vem de $W9_DADOS/admin.pw).
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/preparado" ] || { echo 'Material não preparado' >&2; exit 1; }
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
if [ -f "$D/importado" ]; then
  # Banco já importado. Leva o schema w9_fase2 ao v3 conferindo o estado COMPLETO, não só a existência de uma tabela:
  #   1) faltam as tabelas da D3 (v2) ou a das decisões de TPO (v3)? Faz ANTES o backup completo do banco (pg_dump formato
  #      custom, 0600, volume privado `dados`, conferido com pg_restore -l) e aplica SÓ as migrações aditivas que faltam,
  #      na ordem (o runtime v3 recusa bancos v1 e v2 pelo manifesto). Só com o sistema PARADO: com o runtime conectado ou
  #      o app escutando na porta dele o script recusa antes do backup, porque o que fosse gravado entre o backup e a
  #      migração ficaria fora do backup;
  #   2) o papel de runtime tem SELECT/INSERT nas tabelas acrescentadas e USAGE nas sequências? Se não, reaplica as
  #      permissões, que são idempotentes (só concedem). Assim uma interrupção em qualquer ponto é recuperada na próxima
  #      execução. Nenhum dado é apagado nem alterado.
  # Voltar ao código anterior: ver "Voltar atrás" em sistema/fase3/deploy/README.md.
  existem() { P -At -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_fase2' AND c.relkind='r' AND c.relname IN ($1)"; }
  V2="$(existem "'f2_reabertura','f2_ficha_versao'")"; V3="$(existem "'f2_tpo_decisao'")"
  case "$V2$V3" in
    00|20|21) ;;
    *) echo 'Schema w9_fase2 em estado parcial (tabelas da D3 ou de TPO incompletas); intervenção manual necessária.' >&2; exit 1;;
  esac
  FEITO=''
  parado() {
    N="$(P -At -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename='w9_runtime'")"
    COMO=''
    if [ "$N" != "0" ]; then COMO="$N conexão(ões) do runtime"
    else
      # Sem conexão não quer dizer parado: o app fecha a dele depois de 10 s sem uso (ver app-no-ar.sh).
      NOAR=0; PORTA="$(sh "$S/sistema/fase2/deploy/app-no-ar.sh" "$D")" || NOAR=$?
      case "$NOAR" in 1) ;; 0) COMO="app escutando na porta $PORTA";; *) COMO='não deu para confirmar que está parado';; esac
    fi
    [ -z "$COMO" ] || { echo "O sistema está no ar ($COMO). Pare o app (docker compose stop app) e rode de novo. O schema não foi mudado." >&2; exit 1; }
  }
  if [ "$V3" = "0" ]; then
    parado
    mkdir -p "$D/backups"
    if [ "$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'")" = "1" ]; then
      # Com as três fases no banco: backup oficial (dump, inventário e sha256), aceito pela recuperação certificada.
      echo 'Backup feito antes de mudar o banco:'
      sh "$S/sistema/fase3/deploy/fazer-backup.sh" "$D/backups"
    else
      B="$D/backups/antes-fase2-v3-$(date -u +%Y%m%dT%H%M%SZ).dump"
      pg_dump -Fc -f "$B" "$PGDATABASE"
      pg_restore -l "$B" > /dev/null
      echo "Backup feito antes de mudar o banco: $(basename "$B") ($(wc -c < "$B") bytes)."
    fi
    parado
    [ "$V2" = "2" ] || P -f "$S/sistema/fase2/sql/fase2-postgres-migracao-v1-v2.sql"
    P -f "$S/sistema/fase2/sql/fase2-postgres-migracao-v2-v3.sql"
    FEITO='migrado'
  fi
  OK="$(P -At -c "SELECT bool_and(has_table_privilege('w9_runtime','w9_fase2.'||t,'SELECT') AND has_table_privilege('w9_runtime','w9_fase2.'||t,'INSERT') AND has_sequence_privilege('w9_runtime','w9_fase2.'||t||'_seq_seq','USAGE'))::text FROM unnest(ARRAY['f2_reabertura','f2_ficha_versao','f2_tpo_decisao']) t")"
  if [ "$OK" != "true" ]; then
    P -v runtime_role=w9_runtime -f "$S/sistema/fase2/sql/fase2-permissoes-runtime.sql"
    FEITO="${FEITO:+$FEITO e }permissões reaplicadas"
  fi
  if [ -n "$FEITO" ]; then
    date -u +%FT%TZ > "$D/schema-fase2-v3"
    echo "Schema w9_fase2 v3: $FEITO."
  else echo 'Banco já importado; nada a fazer.'; fi
  exit 0
fi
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
