# Fase 2 — CI

Situação em 12/12/2026 (main `5cce24c`). Começou como proposta separada (P3-F2-15); em 07/12 o Will autorizou aplicar parte dela
no workflow protegido `.github/workflows/w9-fase1-validacao.yml`.

| Parte | Situação |
|---|---|
| Job `fase2` (`npm test`: contrato com a fase 1, isolamento, revisão, coordenação, rodeio, D3, D5) | **aplicado** |
| Passo PostgreSQL da fase 2 no job `postgres-runtime` (`npm run test:postgres`) | **aplicado** |
| Passo Chromium da fase 2 no job `fase2` (`npm run test:navegador`) | **reaplicado** em 12/12 com o OK do Will (estava fora desde `eb3ba84`), depois de estabilizar o teste 19 (abaixo) |

## Teste nº 19 do Chromium (relógio do runner)

O teste é a 1ª variação de `Tela 09 (P2-F2-19): … é derrubada pelo vigia, reconecta sem acumular e recupera`
(`conexão pendurada antes dos cabeçalhos`). No CI de 07/12 (execução 47738484396) ele falhou com
`o vigia derrubou e refez a conexão repetidamente: 2` (o mínimo é 3), e o passo Chromium saiu do workflow.

**Causa.** O teste amostrava a tela por uma janela fixa de 14 × 500 ms = 7 s, contada a partir do envio do login, e
depois exigia 3 conexões. Com os prazos encurtados do teste (`cabecalhosMs: 1500`), o vigia que confere a cada 1 s e a
espera entre tentativas de 1 s e depois 2 s (mais a consulta de reserva entre elas), a 3ª conexão chega por volta de
7-8 s depois do login. Ou seja, o resultado dependia da latência do runner, não do comportamento da tela.

**Reprodução.** Atrasando só a consulta de reserva (`GET /api/fase2/coordenacao`) em 500 ms no proxy do teste, a versão
antiga falha 3 de 3 vezes com `conexões=2`, igual ao CI; sem atraso, passa por pouco. Carga de CPU sozinha não reproduz.

**Correção (só no teste, `sistema/fase2/test/navegador.e2e.mjs`).** A amostragem continua a cada 500 ms por no mínimo
7 s e segue até o proxy registrar o mínimo de conexões, com teto de 30 s. As garantias são as mesmas de antes:
pelo menos 3 conexões (2 no modo sem primeiro painel), nunca "ao vivo" sem painel, controles ≤ 3 e timers constantes em
todas as amostras, recuperação posterior para "ao vivo" e nenhum erro de página. O código da tela não mudou.
Com o mesmo atraso de 500 ms, a versão nova passa 3 de 3 (3 conexões); a suíte Chromium completa passa 41/41.

## Passo Chromium no job `fase2` (reaplicado em 12/12)

Reversão de `eb3ba84` no job `fase2`, com o OK do Will:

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
      - run: npm test
      - run: npm install --no-save --no-audit --no-fund playwright-core@1.63.0
      - run: npm run test:navegador # telas 08, 09, 16 e D3 em Chromium real
        env:
          W9_EVIDENCIAS: ${{ runner.temp }}/w9-fase2-navegador
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: w9-fase2-navegador
          path: ${{ runner.temp }}/w9-fase2-navegador
```

Observação: localmente a execução do arquivo inteiro às vezes demora a encerrar no fim (teardown); com
`--test-reporter=spec` ou rodando por blocos de nome (`^Tela 08`, `^Tela 09`, `^Tela 16|^Telas`, `^Tela de re`) não ocorre.
Se o runner mostrar o mesmo, o `timeout-minutes: 15` encerra o job em vez de travar.

## Variáveis

| Variável | Uso |
|---|---|
| `W9_FASE1_BASE` | SHA da base validada da fase 1 para o teste de isolamento (padrão `dd5ef634…`, o SHA do PR #4; antes da integração era `346b937…`) |
| `W9_CHROMIUM` | Caminho de um Chromium já instalado (o teste usa `executablePath`) |
| `W9_EVIDENCIAS` | Pasta das capturas e do log dos testes em navegador |

## Job PostgreSQL da fase 2 (D1, D3 e D6) — aplicado

Os testes `test/postgres.e2e.mjs`, `test/sync-central.e2e.mjs`, `test/migracao-central.e2e.mjs` e `test/importar.e2e.mjs` só rodam com `W9_PG_TEST_DISPOSABLE=1`,
`PGHOST=127.0.0.1` e um banco `w9_test_*` vazio (cada um aplica os próprios schemas e remove o que criou). Eles cobrem o schema `w9_fase2`
e o manifesto (inclusive sequências), o percurso real das ações da fase 2 até o central `w9_sync`, a migração do CHECK do central
e a migração local v1 → v2 do `importar.sh` (D3).
Passos no job `postgres-runtime` do workflow protegido (já aplicados):

```yaml
      - run: createdb w9_test_fase2
      - run: npm run test:postgres
        working-directory: sistema/fase2
        env:
          PGDATABASE: w9_test_fase2
```

O workflow protegido define `defaults.run.working-directory: sistema/fase1`; por isso o passo da fase 2 usa `working-directory: sistema/fase2`
em vez de `cd`.

Executar `npm run test:postgres` num banco só usa os quatro arquivos em sequência no mesmo banco, o que funciona porque cada um limpa o seu schema.
Regerar o manifesto depois de qualquer mudança em `sql/fase2-postgres.sql`: `PGDATABASE=<banco vazio> W9_PG_TEST_DISPOSABLE=1 node scripts/gerar-manifesto-fase2.mjs --gravar`.
