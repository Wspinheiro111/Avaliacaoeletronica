# Deploy da fase 3 na VPS (demonstração sintética)
Ver `docs/W9-FASE3-POSTGRES-E-DEPLOY.md`. `compose.vps.yml` substitui o compose da fase 2 no projeto `avaliacao-sistema`
(mesmos volumes). `importar-fase3.sh` faz backup do banco e aplica só o que falta (fase 1 v9, schema `w9_fase3`, `w9_fase3` v2, permissões); `verificar-no-ar.mjs` roda a
verificação da fase 2 e as rotas da fase 3. Segredos continuam só no volume `dados`; nada é impresso.
