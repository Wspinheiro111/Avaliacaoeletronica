# W9 — auditoria pré-publicação da Frente A, Rodada 2

PR #1. A revisão independente avaliou o SHA `7390a829469918e79447606c1c1c51a1160d5e1d`.
A decisão arquitetural usada nesta rodada é a ADR 001 aprovada no SHA
`c200c87186cdfe8521084e0a059cde3ebb7611b9` da integração.

| Achado | Correção e evidência |
| --- | --- |
| P2-01 | Alterações em campos e ocorrências iniciam autosave cifrado. A interface distingue gravação pendente de gravação confirmada por transação durável. Chromium foi encerrado com `SIGKILL`, reiniciado com o mesmo perfil e recuperou o texto confirmado. Um rascunho acima do limite mostra falha local e preserva a última versão. [Autosave](../sistema/fase1/public/fase1.js#L45) · [Teste Chromium](../sistema/fase1/scripts/e2e-rascunhos.py#L68) |
| P2-02 | Uma transação IndexedDB compara a revisão e grava ou exclui. A exclusão grava marcador com nova revisão. Migração valida a cifra e remove o legado só após o COMMIT. Duas abas partiram da mesma revisão. A edição obsoleta permaneceu visível na aba e seu envio e exclusão foram recusados. Uma nova aba recuperou a revisão vencedora. Também foi testada a migração de uma cópia anterior. [Transações](../sistema/fase1/public/rascunho-local.js#L29) · [Teste de abas](../sistema/fase1/scripts/e2e-rascunhos.py#L98) |
| P2-03 | Lista, ficha, integridade e comprovante usam um snapshot de leitura com autenticação, `REPEATABLE READ READ ONLY` no PostgreSQL e `BEGIN` no SQLite. PostgreSQL real confirmou o COMMIT de outro processo exatamente entre a leitura da ficha e a da assinatura. A resposta em curso permaneceu sem envio e a próxima ficou verificada. [Rotas](../sistema/fase1/src/server.js#L75) · [Snapshot PostgreSQL](../sistema/fase1/src/postgres-worker.js#L36) · [Intercalação](../sistema/fase1/scripts/validar-runtime-postgres.mjs#L55) |
| P2-04 | O proprietário importa, gera o dump e restaura em banco novo. O papel restrito assina, apura, audita e reabre o resultado antes e depois da restauração. O ensaio registrou 90 fichas verificadas, três manifestos e uma classificação, preservou o hash e excluiu sessões do dump. Valida login novo e isolamento de outro evento no banco restaurado. [Grants](../sistema/fase1/sql/permissoes-runtime.sql#L1) · [90 assinaturas](../sistema/fase1/test/competicao-integrada.test.js#L50) · [Restore](../sistema/fase1/test/competicao-integrada.test.js#L112) |
| P3-01 | Aquisição do lock consultivo usa tentativa imediata. A espera curta é assíncrona e só ocorre antes de executar a transação. Consultas e COMMIT com falha não são repetidos. Foram medidos dois processos, carga sustentada com 12 clientes, latência de HTTP, atraso do event loop, bloqueio de relação, indisponibilidade e retorno após reinício. [Escrita](../sistema/fase1/src/server.js#L42) · [Ensaio](../sistema/fase1/scripts/carga-postgres.mjs#L10) |
| P3-02 | O manifesto v8 para PostgreSQL 16 é derivado da exportação canônica e validado na inicialização. Cobre definições, constraints, índices, funções, gatilhos, sequências, políticas e privilégios efetivos de schema, tabela, colunas e funções. O ensaio recusou credenciais de proprietário no modo runtime e seis divergências controladas, incluindo privilégio de tabela temporária. [Manifesto](../sistema/fase1/sql/schema-postgres-v8.json) · [Validação](../sistema/fase1/src/postgres-schema.js#L74) · [Casos PostgreSQL](../sistema/fase1/scripts/validar-postgres.mjs#L53) |

## Regressão e invariantes

- Node 22.16.0. Passaram 27 testes originais, 148 testes do candidato e quatro documentais. Dois testes do compare-and-set antigo foram substituídos pelos cenários Chromium, além de um teste unitário do limite de cifra.
- O Chromium passou em 1024×768 e 390×844. Passaram a reabertura offline, a reconciliação de uma resposta perdida após o COMMIT e a recuperação de rascunho após encerramento abrupto.
- O PostgreSQL 16 descartável conferiu 17 tabelas, 30 gatilhos e seis recusas de escrita indevida. Os fluxos de duas instâncias confirmaram uma gravação por requisição, revogação de sessões, falha no COMMIT e restauração íntegra.
- Comparação byte a byte do motor original da main e do candidato. Hash SHA-256 `495d0ee86afcebd8b213bb7cca593d4139d65cb2139027bd9063fa61229a8505`. Fórmulas, catálogo, impressão e registros históricos preservados. Fixtures sintéticas e credenciais efêmeras ficaram nos ensaios.
- O PostgreSQL local continua como autoridade de escrita. Nenhum fluxo novo para Supabase, failover, merge ou deploy.

## Medições em PostgreSQL 16 local

| Cenário | Resultado |
| --- | --- |
| Carga sustentada | 20,1 s, 12 clientes, 2.158 leituras e 1.029 reenvios idempotentes. Todas as respostas esperadas. Latência HTTP p50 10,3 ms, p95 96,0 ms, p99 192,8 ms e máxima 448,4 ms. Atraso p99 do event loop de 101,3 ms e 102,2 ms nos dois processos. |
| Escritor ocupado | Resposta HTTP 503 após 1.516 ms. O HTML estático respondeu em 7 ms durante a disputa. Atraso máximo do event loop de 24,6 ms. |
| Lock SQL de relação | HTTP 503 após 1.508 ms, com atraso máximo de 1.508,9 ms no event loop. Recuperação confirmada após liberar o lock. |
| Banco indisponível | Conexões do runtime terminadas, novas conexões recusadas por 6,0 s e 12 respostas HTTP 503. Processo novo confirmou reenvio idempotente e integridade em 273 ms após restabelecer acesso. |
| Competição e restore | 90 assinaturas em 3.321 ms, p99 do event loop de 27,1 ms. Papel restrito abriu a classificação restaurada e o outro evento recebeu 404. |

## Limites do ensaio

O encerramento abrupto foi testado no Chromium após a confirmação da transação local. Falta ensaiar perda de energia física em tablet real, inclusive durante a gravação. Transações ainda em andamento são sinalizadas como pendentes.

A espera em disputa pelo escritor deixou de bloquear o loop. A fronteira síncrona ainda pode atrasar requisições durante SQL lento e falhas de transporte. O ensaio mede essa diferença. Os números valem para a carga sintética e o executor local. A homologação continua sujeita aos portões da ADR 001.
