# Deploy do sistema integrado na VPS (demonstração sintética)

`compose.vps.yml` sobe, em um projeto Docker próprio (`avaliacao-sistema`), PostgreSQL 16 + servidor integrado (`servidor-integrado.js`)
atrás do Traefik existente. Definir `W9_REF` (SHA completo a publicar) no ambiente do projeto; o código é baixado desse SHA.

- Segredos (senha do PostgreSQL, chave de assinatura, PINs sintéticos) são gerados **no servidor** por `preparar-snapshot.mjs`, no volume
  `dados` (0600), e nunca são impressos nem versionados.
- `importar.sh` cria o papel de runtime, importa o snapshot sintético e aplica schema e permissões da fase 1 e da fase 2 (uma vez). Em banco já
  importado, leva o schema `w9_fase2` até o v3: exige o app parado (recusa, sem mudar nada, se houver conexão do runtime), faz backup em
  `dados/backups`, aplica só o que falta e confere as permissões. Publicar e voltar atrás: `sistema/fase3/deploy/README.md`.
- `verificar-no-ar.mjs` roda no fim e imprime só estados HTTP (login sintético, `/api/planilhas`, rotas da fase 2).
- Reversão: `docs`/pasta de entrega guarda o compose da demonstração anterior; parar `avaliacao-sistema` e `vps_docker_start` na demo.
- Dados sintéticos e fase 1 ainda não homologada (`W9_PG_DEMO=1`): não é produção.
