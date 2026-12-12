# W9 Avaliação Eletrônica — fase 3

Etapa 3A: inscrição das entidades (tela 17, `/fase3/inscricao`) e gestão das inscrições (tela 18, `/fase3/inscricoes`),
montadas sobre as fases 1 e 2 sem alterá-las. Detalhes, regras e pendências: `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`.

```
npm test                  # SQLite, sem banco externo
npm run test:navegador    # telas 17 e 18 em Chromium
npm run start:demo        # demo sintética (porta 8093)
npm start                 # fases 1 + 2 + 3A (somente SQLite; PostgreSQL recusado com W9_FASE3_PG_PENDENTE)
```

Estrutura: `src/conferencia.js` (regras puras), `src/inscricao.js` (inscrições, contas das entidades, análise),
`src/esquema.js` (tabelas `f3_`), `src/rotas.js` (`montarFase3`), `src/servidor.js` (ponto de entrada), `public/` (telas sem framework).

Não homologado. Sem dados reais.
