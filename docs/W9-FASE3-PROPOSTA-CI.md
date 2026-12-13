# W9 fase 3 — job de CI (APLICADO na rodada 3)

**Situação:** o Will autorizou em 13/12 ("3 ok") incluir a fase 3 no workflow protegido
`.github/workflows/w9-fase1-validacao.yml`. O job `fase3` foi aplicado num commit próprio da rodada 3 da reauditoria
geral (PR #21), com duas diferenças em relação à proposta original abaixo:
- `npm ci` em `sistema/fase1` antes do PostgreSQL (o runtime PG da fase 1 usa o pacote `pg`; a proposta esquecia);
- a investigação da seção 6 (`test:investigacao`) ficou fora do CI: é informativa e lenta, e roda no pacote de reauditoria.
Nenhum outro job do workflow mudou. O texto abaixo é a proposta como foi feita, mantida para histórico.

## O que o job cobre
1. Motor da fase 1 intacto (`MOTOR.sha256`).
2. Fase 3 em SQLite (`npm test`).
3. Fase 3 em PostgreSQL 16 descartável (`npm run test:postgres`): todos os testes em PG, contenção do escritor, instalador
   interrompido (`importar-fase3.e2e.mjs`) e backup e restauração oficiais (`restauracao.e2e.mjs`, P2-GERAL-12).
4. Investigação da seção 6 em PG (`npm run test:investigacao`), informativa.
5. Chromium (`npm run test:navegador`).

## Job proposto (colar em `jobs:`)

```yaml
  fase3:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    defaults:
      run:
        working-directory: sistema/fase3
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_DB: w9_test_fase3
          POSTGRES_USER: w9_ci
          POSTGRES_PASSWORD: disposable_ci_only
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U w9_ci -d w9_test_fase3"
          --health-interval 5s --health-timeout 5s --health-retries 12
    env:
      W9_CHROMIUM: /usr/bin/google-chrome
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22.16.0'
      - run: sha256sum -c MOTOR.sha256
        working-directory: sistema/fase1
      - run: |
          sudo apt-get update
          sudo apt-get install -y postgresql-client-16
          echo "/usr/lib/postgresql/16/bin" >> "$GITHUB_PATH"
      - run: npm test
      - run: npm run test:postgres
        env: &pg
          W9_PG_TEST_DISPOSABLE: '1'
          PGHOST: 127.0.0.1
          PGPORT: '5432'
          PGDATABASE: w9_test_fase3
          PGUSER: w9_ci
          PGPASSWORD: disposable_ci_only
      - run: W9_FASE3_PG=1 npm run test:investigacao
        env: *pg
      - run: npm install --no-save --no-audit --no-fund playwright-core@1.63.0
      - run: npm run test:navegador
```

Notas:
- O papel `w9_ci` do serviço é superusuário do contêiner descartável: os testes criam bancos `w9_test_rest*` e papéis
  `w9_runtime_*` e os removem ao final. As travas de `postgres-fixture.mjs` (W9_PG_TEST_DISPOSABLE, PGHOST loopback,
  PGDATABASE `w9_test_*`) continuam valendo.
- `pg_dump`/`pg_restore` precisam ser da versão 16 (por isso o `postgresql-client-16` no PATH antes do cliente padrão).
- Tempo local de referência: SQLite cerca de 1 min, PG cerca de 3 min, Chromium cerca de 1 min.
- Se o Will preferir não somar ao tempo do PR, o mesmo job pode rodar só em `workflow_dispatch` e em `push` para `main`.
