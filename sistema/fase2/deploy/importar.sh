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
  # Banco já importado. Verifica o estado COMPLETO da migração v1 -> v2 (D3), não só a existência de uma tabela:
  #   1) as tabelas da D3 existem? Se não, aplica SÓ a migração aditiva (o runtime v2 recusa o banco v1 pelo manifesto);
  #   2) o papel de runtime tem SELECT/INSERT nas tabelas da D3 e USAGE nas sequências? Se não, reaplica as permissões,
  #      que são idempotentes (só concedem). Assim uma interrupção entre a migração e as permissões é recuperada na
  #      próxima execução. Nenhum dado é apagado nem alterado.
  T="$(P -At -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_fase2' AND c.relname IN ('f2_reabertura','f2_ficha_versao')")"
  FEITO=''
  if [ "$T" = "0" ]; then
    P -f "$S/sistema/fase2/sql/fase2-postgres-migracao-v1-v2.sql"
    FEITO='migrado'
  elif [ "$T" != "2" ]; then echo 'Schema w9_fase2 em estado parcial (apenas uma das tabelas da D3); intervenção manual necessária.' >&2; exit 1
  fi
  OK="$(P -At -c "SELECT (has_table_privilege('w9_runtime','w9_fase2.f2_reabertura','SELECT') AND has_table_privilege('w9_runtime','w9_fase2.f2_reabertura','INSERT') AND has_table_privilege('w9_runtime','w9_fase2.f2_ficha_versao','SELECT') AND has_table_privilege('w9_runtime','w9_fase2.f2_ficha_versao','INSERT') AND has_sequence_privilege('w9_runtime','w9_fase2.f2_reabertura_seq_seq','USAGE') AND has_sequence_privilege('w9_runtime','w9_fase2.f2_ficha_versao_seq_seq','USAGE'))::text")"
  if [ "$OK" != "true" ]; then
    P -v runtime_role=w9_runtime -f "$S/sistema/fase2/sql/fase2-permissoes-runtime.sql"
    FEITO="${FEITO:+$FEITO e }permissões reaplicadas"
  fi
  if [ -n "$FEITO" ]; then
    date -u +%FT%TZ > "$D/schema-fase2-v2"
    echo "Schema w9_fase2 v2 (D3): $FEITO."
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
