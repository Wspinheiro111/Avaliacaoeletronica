# Fechamento da fase 1 e integração com a fase 2

Branch de trabalho: `claude/project-thread-cnr7pr`, derivada de `dd5ef63` (PR #4, `w9/fase1-candidato-integrado`) com merge da
fase 2 aprovada (`b87c30b`, PR #5). Nenhuma branch de PR foi reescrita. Sem merge, sem deploy, sem migração remota, sem fase 3.

## O que mudou na fase 1 (lista fechada, protegida pelo teste de isolamento)

| Arquivo | Dependência | Mudança |
|---|---|---|
| `src/apuracao.js` | D4 | `registrarGuardaManifesto(db, guarda)`: lista de guardas chamada dentro da transação de `fecharManifesto`, depois das validações da fase 1; `guardaManifestoRegistrada(db, guarda)` (somente leitura) para o servidor integrado conferir a instalação |
| `src/provisionar.js` | D2 | `perfil: 'revisor'` aceito (exige `quesito`) |
| `src/sync-outbox.js` | D6 | `TIPOS_FASE2` somados a `TIPOS`; eventos só de auditoria, `registro` nulo |
| `sql/sync-central.sql` | D6 | CHECK de `w9_sync.evento.tipo` ampliado |
| `sql/sync-central-migracao-f2.sql` | D6 | Migração idempotente do central **preparada, não aplicada** |
| `scripts/validar-sync-postgres.mjs`, `test/provisionar.test.js`, `test/sync-fase2-tipos.test.js` | testes | cobertura de D2 e D6 |

Intactos: `src/calculo.js` (`MOTOR.sha256` confere), fórmulas, regulamentos, protocolo de assinatura, manifesto PostgreSQL v8 da fase 1, workflows.

## Dependências

| # | Estado | Evidência |
|---|---|---|
| D1 | Resolvida | Schema `w9_fase2` (tabelas, gatilhos de referência e imutabilidade, sem acesso de PUBLIC nem da Data API), manifesto medido no start, runtime só SELECT/INSERT. `sistema/fase2/test/postgres.e2e.mjs`: 5 testes em PostgreSQL 16 real (fluxo HTTP completo, UPDATE/DELETE negados com 42501, gatilhos mesmo para o dono, drift recusado, schema ausente recusado) |
| D2 | Resolvida | teste em `provisionar.test.js` |
| D4 | Resolvida | `sistema/fase2/test/guarda-manifesto.test.js`; sem configuração ou com contagem divergente o manifesto não fecha (409) |
| D6 | Resolvida no código | `sync-fase2-tipos.test.js` (SQLite) e `validar-sync-postgres.mjs` (origem PG16, central real, 9 tipos transportados e ingeridos). Migração testada: banco com schema antigo + migração == instalação nova (mesmo hash de constraints), duas execuções sem erro |
| D3 | **Implementada (PR rascunho, em auditoria)** | Will decidiu em 07/12/2026 "conforme o sugerido": só a coordenação reabre, com motivo obrigatório; assinatura anterior invalidada e versão preservada; avaliador reassina; nota só entra depois; tudo append-only. Desenho, fundamento no Regulamento e pendências em `docs/W9-FASE2-D3-REABERTURA.md` |
| D5 | **Aberta, depende de evidência externa** | Homologação oficial exige regra e resultado oficiais. Nada foi inventado; `homologacaoOficial` continua falso |

## Supabase (somente leitura, projeto "W9 Avaliações", PostgreSQL 17.11)

Só existe o schema `w9_sync` (migração `20261206025033`): `autoridade`, `evento`, `quarentena` com RLS ligada, 0 linhas, papéis
`anon`, `authenticated` e `service_role` sem USO do schema. O CHECK de tipos ainda é o antigo (sem `f2_*`) e não existe `w9_fase2`.
Portanto, **antes de sincronizar ações da fase 2 para o Supabase é preciso aplicar `sync-central-migracao-f2.sql`**; isso não foi feito.
A ordem é sempre **central primeiro, servidor local depois**: a migração só acrescenta tipos, então o central novo aceita o servidor
antigo, mas o central antigo recusa o tipo novo do servidor novo (`f2_tpo_decidir`). Desde a reauditoria do PR 24 o sincronizador
confere isso no próprio central e avisa antes de ativar ou de gravar (`W9_SYNC_CENTRAL_DESATUALIZADA`), sem quarentena e sem perder a fila.
O schema `w9_avaliacao` e o `w9_fase2` de produção também não existem lá: o Supabase hoje é apenas réplica central.

## Itens que dependem do Will

1. Decidir D3 (protocolo de reassinatura) e fornecer regra e evidência oficiais para D5.
2. Autorizar a migração `sync-central-migracao-f2.sql` no Supabase, depois da auditoria final.
3. Autorizar a alteração do workflow protegido (jobs propostos em `W9-FASE2-PROPOSTA-CI.md`).
4. Merge e deploy, só depois da auditoria final do GPT.

## Reprodução

```
cd sistema/fase1 && npm test                          # fase 1 (inclui D2 e D6 em SQLite)
cd sistema/fase2 && npm test                          # fase 2 (inclui D4 e isolamento)
# PostgreSQL 16 descartável (PGHOST=127.0.0.1, W9_PG_TEST_DISPOSABLE=1, banco w9_test_* vazio):
cd sistema/fase1 && node scripts/validar-postgres.mjs          # inclui sync PG com tipos da fase 2
cd sistema/fase2 && node --test test/postgres.e2e.mjs
cd sistema/fase2 && npm run test:navegador                     # Chromium
```

## Rodada 2 (auditoria do PR #6, 8,7/10: P2-006-01, P2-006-02, P3-006-03, P3-006-04)

| Achado | Correção | Prova |
|---|---|---|
| P2-006-01 ponto de entrada integrado | `sistema/fase2/src/servidor-integrado.js` (`npm run start:integrado`): monta a fase 2, mede o schema PG e confere a guarda D4 antes de escutar; qualquer falha encerra com código 1 sem abrir a porta. A fase 1 isolada (`node src/server.js`) não mudou | `test/servidor-integrado.test.js` (programa real em subprocesso: sobe, serve rotas da fase 2 e recusa manifesto sem configuração; falha de banco não abre porta; montagem sem guarda é recusada com `W9_INTEGRADO_INCOMPLETO`); `postgres.e2e.mjs` (schema ausente recusa o integrado) |
| P2-006-02 sequências no manifesto | consulta `sequencias` em `src/esquema-pg.js` (tipo, início, incremento, mínimo, máximo, cache, ciclo, coluna dona); manifesto regenerado | `postgres.e2e.mjs`: incremento, direção, ciclo, cache e máximo alterados em `f2_revisao_acao_seq_seq` e `f2_tablado_seq_seq` são recusados com `W9_FASE2_SCHEMA_SEQUENCIAS` |
| P3-006-03 sincronização ponta a ponta | ações reais por HTTP até a ingestão no central; migração versionada | `test/sync-central.e2e.mjs` (9 tipos reais, cadeia, `corpo` e `hash` iguais, conteúdo do registro `f2_liberacao` conferido); `test/migracao-central.e2e.mjs` (central antigo + migração duas vezes == instalação nova; fixture congelada do SQL antigo) |
| P3-006-04 documentação | README da fase 2, proposta de CI (base `dd5ef63`, job `npm run test:postgres`), comentário de versão no SQL, limites de reversão da migração | este documento e os arquivos citados |

Observações: o manifesto da fase 2 cobre só PostgreSQL 16; o PostgreSQL 17 do Supabase só hospeda `w9_sync`. A migração do central só pode ser
revertida enquanto não houver evento `f2_*` ingerido. O modo supervisionado da fase 1 continua iniciando só a fase 1 (limitação conhecida).
