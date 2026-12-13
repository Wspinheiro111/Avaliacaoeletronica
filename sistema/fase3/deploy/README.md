# Deploy da fase 3 na VPS (demonstração sintética)
Ver `docs/W9-FASE3-POSTGRES-E-DEPLOY.md`. `compose.vps.yml` substitui o compose da fase 2 no projeto `avaliacao-sistema`
(mesmos volumes). `importar-fase3.sh` faz backup do banco e aplica o schema `w9_fase3` uma vez, confere e completa as permissões do runtime e só então grava o marcador (pode ser repetido depois de uma interrupção); `verificar-no-ar.mjs` roda a
verificação da fase 2 e as rotas da fase 3. Segredos continuam só no volume `dados`; nada é impresso.
