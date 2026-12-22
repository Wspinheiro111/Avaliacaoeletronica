# W9 Avaliação Eletrônica — fase 2

Telas 08 (revisor por quesito), 09 (coordenação ao vivo) e 16 (modo rodeio), montadas sobre a fase 1. Na fase 2 isolada
nenhum arquivo da fase 1 era alterado. **Na integração com a fase 1 (PR #6) a fase 1 recebeu uma lista fechada de alterações**
(D2 revisor, D4 gancho do manifesto, D6 outbox), enumerada em `docs/W9-FASE2-FECHAMENTO-FASE1.md` e protegida pelo teste de
isolamento (`INTEGRACAO_FASE1` em `test/contrato-fase1.test.js`). Motor, fórmulas, regulamentos e assinatura seguem intactos.
Detalhes, contratos e dependências: `docs/W9-FASE2-DESENVOLVIMENTO.md`.

```
npm test                  # node --test "test/*.test.js" (SQLite, sem banco externo)
npm run test:navegador    # telas 08, 09 e 16 em Chromium (Playwright do ambiente; W9_CHROMIUM opcional)
npm run test:postgres     # PostgreSQL 16 DESCARTÁVEL: exige W9_PG_TEST_DISPOSABLE=1, PGHOST=127.0.0.1, PGDATABASE=w9_test_* vazio
npm run start:integrado   # servidor operacional fase 1 + fase 2 (fail-closed); a fase 1 isolada segue em ../fase1 (node src/server.js)
npm run start:demo        # demo sintética (porta 8091)
```

## Servidor integrado

`src/servidor-integrado.js` usa as mesmas variáveis de ambiente da fase 1 (`W9_DB` ou `W9_DB_BACKEND`/`W9_DATABASE_URL`,
`W9_SIGNING_KEY`, `W9_HOST`, `PORT`, `W9_TLS_*`). Antes de abrir a porta ele monta a fase 2 (em PostgreSQL mede o schema
`w9_fase2` contra o manifesto) e confere que a guarda D4 do manifesto está registrada. Qualquer falha encerra o processo com
código 1 e a porta nunca é aberta. O modo supervisionado da fase 1 (`start:supervisionado`) continua iniciando só a fase 1.

## PostgreSQL

- Fase 2 em PostgreSQL: `sql/fase2-postgres.sql` (schema `w9_fase2`) e `sql/fase2-permissoes-runtime.sql`, conferidos no start contra
  `sql/schema-fase2-postgres-v3.json`, que cobre **somente PostgreSQL 16** (o runtime da fase 1 também só tem manifesto v9 para 16).
  Em outra versão principal a fase 2 recusa o banco (`W9_FASE2_PG_VERSAO`).
- O PostgreSQL 17 do Supabase central é um componente distinto: ele hospeda só a réplica `w9_sync` e **não** executa o runtime
  nem exige o manifesto da fase 2.
- O manifesto mede tabelas, colunas, restrições, índices, gatilhos, funções, privilégios e as propriedades das sequências de identidade.
  Bancos já em uso: `deploy/importar.sh` faz backup e aplica as migrações que faltam (`fase2-postgres-migracao-v1-v2.sql`,
  `fase2-postgres-migracao-v2-v3.sql`); voltar da v3 exige `fase2-postgres-v3-reverter.sql`, só sem decisão de TPO registrada.
  Regenerar após qualquer mudança no SQL: `node scripts/gerar-manifesto-fase2.mjs --gravar` em banco descartável vazio.

Estrutura:

- `src/esquema.js` tabelas `f2_` (SQLite: criadas aqui; PostgreSQL: só verificadas) e adaptador de banco
- `src/esquema-pg.js` medição e verificação do schema `w9_fase2`
- `src/guarda-manifesto.js` guarda D4 (manifesto exige configuração e escala igual)
- `src/servidor-integrado.js` ponto de entrada operacional integrado
- `src/rodeio.js` configuração do evento (tela 16)
- `src/revisao.js` triagem, ações e liberação (tela 08)
- `src/tempo.js` limite de tempo por apresentação (25 min quando há uma das cinco danças de tempo maior)
- `src/coordenacao.js` painel ao vivo, tablado e decisão sobre o TPO sugerido (tela 09)
- `src/rotas.js` rotas HTTP e stream ao vivo; `montarFase2(app, opts)`
- `public/` páginas sem framework e sem `innerHTML`

Não homologado. Sem dados reais.
