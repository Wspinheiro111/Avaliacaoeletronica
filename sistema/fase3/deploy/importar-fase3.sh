#!/bin/sh
# Leva o PostgreSQL da demonstração ao estado que este código exige, DEPOIS de importar.sh da fase 2.
# Recuperável e idempotente (auditoria geral P2-GERAL-04): pode ser interrompido em qualquer etapa e executado de novo;
# cada etapa só roda se ainda faltar.
#   0) Se faltar qualquer uma das etapas A, B ou C: backup completo do banco ANTES de qualquer mudança (pg_dump formato
#      custom, 0600, volume privado `dados`), conferido com pg_restore -l.
#   A) fase 1 v9: perfil 'portaria' no CHECK de w9_avaliacao.usuario (sistema/fase1/sql/migracao-v9-perfil-portaria.sql);
#   B) schema w9_fase3 (sql/fase3-postgres.sql; uma transação: ou o schema inteiro existe, ou nada existe);
#   C) w9_fase3 v2: função da conta de portaria (sql/fase3-postgres-v2.sql).
#   D) Permissões do runtime: conferidas por sql/fase3-permissoes-conferir.sql; faltando qualquer uma, reaplica
#      sql/fase3-permissoes-runtime.sql (uma transação, GRANTs idempotentes) e confere de novo.
#   E) Só com tudo presente e permissões conferidas grava os marcadores de conclusão ($W9_DADOS/schema-fase3-v1 e -v2).
# Schema existente não é recriado: o runtime mede os manifestos ao subir e recusa divergência.
# Reversão: sql/fase3-postgres-v2-reverter.sql, sistema/fase1/sql/migracao-v9-reverter.sql, sql/fase3-postgres-reverter.sql
# ou pg_restore do backup. Não imprime senhas.
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/importado" ] || { echo 'Banco ainda não importado (fase 1 + fase 2)' >&2; exit 1; }
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
SQL="$S/sistema/fase3/sql"
conferir() { P -At -v runtime_role=w9_runtime -f "$SQL/fase3-permissoes-conferir.sql"; }
CHECK_PERFIL="SELECT pg_get_constraintdef(k.oid) LIKE '%''portaria''::text%' FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_avaliacao' AND c.relname='usuario' AND k.conname='usuario_perfil_check'"
F1="$(P -At -c "$CHECK_PERFIL")"
F3="$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'")"
F3V2="$(P -At -c "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='w9_fase3' AND p.proname='f3_criar_conta_portaria'")"

if [ "$F1" != "t" ] || [ "$F3" != "1" ] || [ "$F3V2" != "1" ]; then
  mkdir -p "$D/backups"
  B="$D/backups/antes-fase3-$(date -u +%Y%m%dT%H%M%SZ).dump"
  pg_dump -Fc -f "$B" "$PGDATABASE"
  pg_restore -l "$B" > /dev/null
  echo "Backup feito antes de mudar o banco: $(basename "$B") ($(wc -c < "$B") bytes)."
fi
if [ "$F1" != "t" ]; then
  P -f "$S/sistema/fase1/sql/migracao-v9-perfil-portaria.sql"
  echo 'Fase 1 v9 aplicada (perfil portaria).'
fi
if [ "$F3" != "1" ]; then
  P -f "$SQL/fase3-postgres.sql"
  echo 'Schema w9_fase3 criado.'
else
  echo 'Schema w9_fase3 já existe; não será recriado.'
fi
if [ "$F3V2" != "1" ]; then
  P -f "$SQL/fase3-postgres-v2.sql"
  echo 'w9_fase3 v2 aplicada (conta de portaria).'
fi

if [ "$(conferir)" != "t" ]; then
  echo 'Permissões do runtime em w9_fase3 incompletas: aplicando.'
  P -v runtime_role=w9_runtime -f "$SQL/fase3-permissoes-runtime.sql"
  [ "$(conferir)" = "t" ] || { echo 'Permissões do runtime em w9_fase3 continuam incompletas depois de aplicadas' >&2; exit 1; }
fi

date -u +%FT%TZ > "$D/schema-fase3-v1"
date -u +%FT%TZ > "$D/schema-fase3-v2"
echo 'Fase 3 no PostgreSQL completa: fase 1 v9, schema w9_fase3 v2 presentes e permissões do runtime conferidas.'
