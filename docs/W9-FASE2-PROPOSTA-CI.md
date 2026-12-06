# Fase 2 — proposta de CI (não aplicada)

Proposta separada, como pedido na auditoria (P3-F2-15). O workflow `.github/workflows/w9-fase1-validacao.yml`
é protegido e **não foi alterado**. Aplicar só com alinhamento do Will e do responsável pela fase 1.

## Por que um job próprio

- O teste de isolamento (`test/contrato-fase1.test.js`) compara a árvore com a base da fase 1. Ele **falha**
  (não pula) se o git ou o SHA base não estiverem disponíveis, então o checkout precisa de histórico completo.
- Os testes em navegador da fase 2 ficam fora do `npm test` e precisam de um Chromium.

## Job proposto

```yaml
  fase2:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults:
      run:
        working-directory: sistema/fase2
    env:
      W9_CHROMIUM: /usr/bin/google-chrome
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0            # o teste de isolamento precisa do SHA base da fase 1
      - uses: actions/setup-node@v4
        with:
          node-version: '22.16.0'
      - run: sha256sum -c MOTOR.sha256
        working-directory: sistema/fase1
      - run: npm test               # contrato com a fase 1, isolamento, revisão, coordenação, rodeio, rodada 2
      - run: npm install --no-save --no-audit --no-fund playwright-core@1.63.0
      - run: npm run test:navegador # telas 08, 09 e 16 em Chromium real
        env:
          W9_EVIDENCIAS: ${{ runner.temp }}/w9-fase2-navegador
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: w9-fase2-navegador
          path: ${{ runner.temp }}/w9-fase2-navegador
```

E acrescentar `w9/fase2-desenvolvimento` em `on.push.branches` (o gatilho `pull_request` já cobre o PR #5).

## Variáveis

| Variável | Uso |
|---|---|
| `W9_FASE1_BASE` | SHA da base validada da fase 1 para o teste de isolamento (padrão `346b937…`) |
| `W9_CHROMIUM` | Caminho de um Chromium já instalado (o teste usa `executablePath`) |
| `W9_EVIDENCIAS` | Pasta das capturas e do log dos testes em navegador |

## Job PostgreSQL da fase 2 (D1), proposta

O teste `sistema/fase2/test/postgres.e2e.mjs` só roda com `W9_PG_TEST_DISPOSABLE=1`, `PGHOST=127.0.0.1` e um banco `w9_test_*` vazio.
Ele aplica o schema da fase 1, o da fase 2 e as permissões do runtime, e confere o manifesto `schema-fase2-postgres-v1.json`.
Acrescentar ao job `postgres-runtime` do workflow da fase 1 (protegido, não alterado aqui):

```yaml
      - run: createdb w9_test_fase2
      - run: cd sistema/fase2 && node --test test/postgres.e2e.mjs
        env:
          PGDATABASE: w9_test_fase2
```

Regerar o manifesto depois de qualquer mudança em `sql/fase2-postgres.sql`: `PGDATABASE=<banco vazio> W9_PG_TEST_DISPOSABLE=1 node scripts/gerar-manifesto-fase2.mjs --gravar`.
