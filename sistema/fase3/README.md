# W9 Avaliação Eletrônica — fase 3

Etapa 3A: inscrição das entidades (tela 17, `/fase3/inscricao`) e gestão das inscrições (tela 18, `/fase3/inscricoes`).
Etapa 3B: ordem de apresentação (tela 19, `/fase3/ordem`; ata em `/fase3/ata`; telão em `/fase3/telao-ordem`).
Etapa 3C: documentos do grupo (tela 23, `/fase3/documentos` para a organização; envio pela entidade na etapa 4 de `/fase3/inscricao`).
Etapa 3D: substituição de dançarino (tela 22, `/fase3/substituicoes`; pedido pela entidade em `/fase3/inscricao`) e portaria (tela 21, `/fase3/portaria`; crachás em `/fase3/crachas`).
Montadas sobre as fases 1 e 2 sem alterá-las. Detalhes: `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`, `docs/W9-FASE3-ETAPA-3B-ORDEM.md`, `docs/W9-FASE3-ETAPA-3C-DOCUMENTOS.md` e `docs/W9-FASE3-ETAPA-3D-SUBSTITUICAO-PORTARIA.md`.

```
npm test                  # SQLite, sem banco externo
npm run test:navegador    # telas 17, 18, 19, 21, 22 e 23 em Chromium
npm run test:postgres     # PostgreSQL 16 descartável (W9_PG_TEST_DISPOSABLE=1), inclui backup e restauração oficiais
npm run start:demo        # demo sintética (porta 8093)
npm start                 # fases 1, 2 e 3 (SQLite; em PostgreSQL exige o schema w9_fase3 conforme o manifesto)
```

Estrutura: `src/conferencia.js` e `src/sorteio.js` (regras puras), `src/ordem.js` (ordem de apresentação), `src/documento.js` (documentos do grupo), `src/substituicao.js`, `src/vigente.js` (lista vigente do grupo) e `src/portaria.js` (crachás e portaria), `src/inscricao.js` (inscrições, contas das entidades, análise),
`src/esquema.js` (tabelas `f3_`), `src/rotas.js` (`montarFase3`), `src/servidor.js` (ponto de entrada), `public/` (telas sem framework).

Não homologado. Sem dados reais.
