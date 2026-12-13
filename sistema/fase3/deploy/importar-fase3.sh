#!/bin/sh
# Leva o PostgreSQL da demonstração ao estado que este código exige, DEPOIS de importar.sh da fase 2. Etapas, cada uma só
# se ainda faltar (rodar de novo não faz nada):
#   A) fase 1 v9: perfil 'portaria' no CHECK de w9_avaliacao.usuario (sistema/fase1/sql/migracao-v9-perfil-portaria.sql);
#   B) schema w9_fase3 (sql/fase3-postgres.sql);
#   C) w9_fase3 v2: função da conta de portaria (sql/fase3-postgres-v2.sql);
#   e, se B ou C rodou, as permissões do papel de runtime (sql/fase3-permissoes-runtime.sql, só GRANTs).
# Antes da primeira mudança: backup completo do banco (pg_dump formato custom, 0600, no volume privado `dados`), conferido
# com pg_restore -l. Cada SQL roda numa transação; se algo falhar, o script para e o app não sobe (depends_on).
# Reversão: sql/fase3-postgres-v2-reverter.sql, sistema/fase1/sql/migracao-v9-reverter.sql, sql/fase3-postgres-reverter.sql
# ou pg_restore do backup. Não imprime senhas.
set -eu
umask 077
D="${W9_DADOS:?}"; S="${W9_SRC:?}"
[ -f "$D/importado" ] || { echo 'Banco ainda não importado (fase 1 + fase 2)' >&2; exit 1; }
export PGPASSWORD="$(cat "$D/admin.pw")"
P() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
case "$PGDATABASE" in w9_demo_*) ;; *) echo 'Banco precisa ser w9_demo_*' >&2; exit 1;; esac
CHECK_PERFIL="SELECT pg_get_constraintdef(k.oid) LIKE '%''portaria''::text%' FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_avaliacao' AND c.relname='usuario' AND k.conname='usuario_perfil_check'"
F1="$(P -At -c "$CHECK_PERFIL")"
F3="$(P -At -c "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'")"
F3V2="$(P -At -c "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='w9_fase3' AND p.proname='f3_criar_conta_portaria'")"
if [ "$F1" = "t" ] && [ "$F3" = "1" ] && [ "$F3V2" = "1" ]; then echo 'Fase 1 v9 e w9_fase3 v2 já aplicados; nada a fazer.'; exit 0; fi
mkdir -p "$D/backups"
B="$D/backups/antes-fase3-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump -Fc -f "$B" "$PGDATABASE"
pg_restore -l "$B" > /dev/null
echo "Backup feito antes de mudar o banco: $(basename "$B") ($(wc -c < "$B") bytes)."
if [ "$F1" != "t" ]; then
  P -f "$S/sistema/fase1/sql/migracao-v9-perfil-portaria.sql"
  echo 'Fase 1 v9 aplicada (perfil portaria).'
fi
if [ "$F3" != "1" ]; then
  P -f "$S/sistema/fase3/sql/fase3-postgres.sql"
  date -u +%FT%TZ > "$D/schema-fase3-v1"
  echo 'Schema w9_fase3 aplicado (fase 3 no PostgreSQL).'
fi
if [ "$F3V2" != "1" ]; then
  P -f "$S/sistema/fase3/sql/fase3-postgres-v2.sql"
  date -u +%FT%TZ > "$D/schema-fase3-v2"
  echo 'w9_fase3 v2 aplicada (conta de portaria).'
fi
P -v runtime_role=w9_runtime -f "$S/sistema/fase3/sql/fase3-permissoes-runtime.sql"
echo 'Permissões da fase 3 conferidas.'
