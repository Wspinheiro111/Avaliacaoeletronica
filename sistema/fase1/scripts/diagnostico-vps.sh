#!/bin/sh
# Inventário somente leitura. Não imprime ambientes, labels de serviços, logs ou conteúdo de volumes.
set -eu
if [ "$#" -ne 0 ]; then echo 'Uso: sh scripts/diagnostico-vps.sh'; exit 2; fi
printf '\n== Recursos do host ==\n'
date -u +%FT%TZ
uname -sr
free -h
df -h /
printf '\n== Docker e projetos existentes ==\n'
docker version --format 'Docker {{.Server.Version}}'
docker compose version --short
docker compose ls
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Ports}} | {{.Status}}'
printf '\n== Uso de recursos ==\n'
docker stats --no-stream --format '{{.Name}} | CPU {{.CPUPerc}} | RAM {{.MemUsage}} | {{.MemPerc}}'
printf '\n== Redes e volumes (apenas nomes) ==\n'
docker network ls --format '{{.Name}} | {{.Driver}} | {{.Scope}}'
docker volume ls --format '{{.Name}} | {{.Driver}}'
printf '\n== Portas TCP em escuta ==\n'
ss -lnt
printf '\n== Traefik: redes e identificação de projeto ==\n'
for cid in $(docker ps -q --filter label=com.docker.compose.project=traefik); do
  docker inspect --format '{{.Name}} | projeto={{index .Config.Labels "com.docker.compose.project"}} | serviço={{index .Config.Labels "com.docker.compose.service"}} | redes={{range $name, $v := .NetworkSettings.Networks}}{{$name}} {{end}}' "$cid"
done
printf '\n== Inventário concluído: nenhuma alteração executada ==\n'
