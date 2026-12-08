# Laboratório físico — fase 1 (somente dados sintéticos)

Não é implantação de produção, não substitui a homologação nem autoriza transferir autoridade. Não usar na Hostinger durante competição: a VPS não é o segundo escritor. Execute num computador Linux com Docker Compose v2, Node 22.16.0 e acesso à rede local dos tablets. Use o SHA exato aprovado.

## Preparação

Na raiz `sistema/fase1` do checkout:

```sh
umask 077
LAB=$(mktemp -d)
openssl rand -hex 32 > "$LAB/admin"
export W9_LAB_ADMIN_FILE="$LAB/admin"
export W9_LAB_DB_PORT=35432
npm ci
docker compose -p w9-avaliacao-lab -f compose.homologacao.yml config --quiet
docker compose -p w9-avaliacao-lab -f compose.homologacao.yml up -d --wait
W9_LAB_CONFIRMO=1 node scripts/preparar-laboratorio.mjs "$LAB/privado"
node --env-file="$LAB/privado/runtime.env" scripts/smoke-laboratorio.mjs "$LAB/privado"
```

Antes de iniciar, confirme que não existe outro projeto/volume com o nome de laboratório e que 35432 está livre. O projeto é exclusivo, com banco `w9_demo_lab`, porta somente em loopback e sem Traefik. O bootstrap recusa banco/role existente, Docker remoto e porta pública. Gera catálogo fictício, nove contas/PINs aleatórios e chave de integridade; nenhum segredo sai nos logs. Arquivos ficam fora do Git, em diretório 0700 e arquivos 0600. Se a preparação falhar, preserve o estado e investigue; não rode novamente sobre banco parcialmente inicializado.

## Equipamentos físicos

Com operador presente, selecione IP fixo do computador na LAN e uma origem HTTPS que permaneça idêntica durante a competição, mesmo sem internet. Instale certificado confiável nos tablets, com SAN correspondente; não aceite alerta de certificado. Use o mesmo `runtime.env` (não distribua aos tablets), acrescente W9_HOST, PORT fixa e W9_TLS_CERT/W9_TLS_KEY privados, e execute `node --env-file=CAMINHO src/supervisor-local.js`. Restrinja a porta HTTPS à LAN da competição. Não exponha o banco, não altere Traefik e não mantenha outra autoridade ativa. O servidor demonstrativo usa somente o laboratório.

Os PINs sintéticos estão em `credenciais-sinteticas.json`. Consulte a matriz de aceite e registre as evidências de cada ensaio. Para validar assinatura individual, vincule a chave de cada dispositivo usando a operação administrativa local prevista no README, ative a política obrigatória antes do primeiro envio e use manifestos e fichas sintéticos apropriados. O smoke básico não comprova assinatura física. Não distribua a credencial administrativa aos avaliadores.

Para encerrar, pare primeiro o supervisor e depois **somente** o projeto de laboratório com `docker compose -p w9-avaliacao-lab -f compose.homologacao.yml stop`. Preserve os volumes e evidências até o aceite; nenhuma limpeza automática no host real. O CI usa runner descartável e elimina apenas o próprio projeto de teste. Não execute `docker system prune`.

## VPS Hostinger

O diagnóstico somente leitura é `sh scripts/diagnostico-vps.sh`. Ele coleta nomes de projetos, containers, redes, volumes, uso de recursos e portas, sem exibir env ou segredos. A exclusão do Hermes foi informada pelo Will e não verificada diretamente. Traefik permanece protegido; o laboratório não deve ser publicado no domínio. O Compose do portal central ainda depende da implementação e homologação do papel exclusivamente central, não da exposição deste servidor de avaliação.
