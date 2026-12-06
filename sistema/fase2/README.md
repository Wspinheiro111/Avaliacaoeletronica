# W9 Avaliação Eletrônica — fase 2

Telas 08 (revisor por quesito), 09 (coordenação ao vivo) e 16 (modo rodeio), montadas sobre a fase 1
sem alterar nenhum arquivo dela. Detalhes, contratos e dependências: `docs/W9-FASE2-DESENVOLVIMENTO.md`.

```
npm test             # node --test "test/*.test.js"
npm run test:navegador  # telas 08, 09 e 16 em Chromium (Playwright do ambiente; W9_CHROMIUM opcional)
npm run start:demo   # demo sintética (porta 8091)
```

Estrutura:

- `src/esquema.js` tabelas `f2_` (SQLite, append-only)
- `src/rodeio.js` configuração do evento (tela 16)
- `src/revisao.js` triagem, ações e liberação (tela 08)
- `src/coordenacao.js` painel ao vivo e tablado (tela 09)
- `src/rotas.js` rotas HTTP e stream ao vivo; `montarFase2(app, opts)`
- `public/` páginas sem framework e sem `innerHTML`

Não homologado. Sem dados reais.
