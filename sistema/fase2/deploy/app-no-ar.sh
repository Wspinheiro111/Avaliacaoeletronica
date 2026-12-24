#!/bin/sh
# Diz se o app está no ar NESTA máquina, pela porta em que ele escuta. Só lê; não conecta em nada.
# Olhar as conexões ao PostgreSQL não basta: sem uso por 10 s o app fecha a dele, e abre outra no próximo pedido. A porta fica
# aberta enquanto o processo existir.
# Uso: PGPORT=<porta do PostgreSQL> app-no-ar.sh <pasta de dados com runtime.env>
# Código 0: no ar (imprime a porta). Código 1: parado. Código 2: não deu para saber (quem chama trata como no ar).
set -eu
ENV="${1:?Uso: app-no-ar.sh <pasta de dados com runtime.env>}/runtime.env"
[ -r "$ENV" ] && [ -r /proc/net/tcp ] || exit 2
PORTA="$(sed -n 's/^PORT=\([1-9][0-9]\{0,4\}\)$/\1/p' "$ENV")"
[ -n "$PORTA" ] || exit 2
# Linha de quem escuta: "<n>: <endereço>:<PORTA em hexadecimal> <endereço>:0000 0A ..."
escuta() { cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep -Eq "^ *[0-9]+: [0-9A-F]+:$(printf '%04X' "$1") [0-9A-F]+:0000 0A "; }
if escuta "$PORTA"; then echo "$PORTA"; exit 0; fi
# O container precisa enxergar a rede da máquina (network_mode: host). A prova é ver também a porta do PostgreSQL, que está de pé.
case "${PGPORT:-}" in ''|*[!0-9]*) exit 2;; esac
escuta "$PGPORT" || exit 2
exit 1
