# W9 — Frente A — Rodada 5

Base auditada: 90e3d219bb09da24a96a989934c7e47904a17aab. Sem alteração do motor, fórmulas, schema histórico, Supabase, fase 2 ou WhatsApp.

## P2-09: durabilidade PostgreSQL
- `src/postgres-schema.js`: valida valores efetivos de session_replication_role, synchronous_commit, fsync, full_page_writes; divergência é fatal.
- `src/postgres-worker.js`: valida no checkout e antes do COMMIT de escrita; SET LOCAL synchronous_commit='on'; rollback/descarta conexão se verificação falhar. O adaptador atende também aos CLIs administrativos.
- `src/server.js`: mapeia divergência para 503, sem confirmação falsa ou repetição de escrita. Cópia local permanece protegida pelo protocolo anterior.
- `scripts/validar-postgres.mjs`: testa defaults ROLE/DATABASE, modo administrativo, nova conexão, alteração dentro de transação e ausência da escrita recusada. Testa fsync e full_page_writes apenas no cluster descartável explicitamente sinalizado pelo CI; restaura configurações em finally. Não executar ALTER SYSTEM em instância compartilhada.
- O administrador e o armazenamento físico continuam no perímetro de confiança. Não alterar configuração do banco durante uma competição. Não se afirma resistência física a queda de energia sem ensaio em equipamento real.

## P3-01: origem estável
- `src/supervisor-local.js`: recusa PORT=0 e vincula callback IPC à instância correta.
- `scripts/validar-supervisor-postgres.mjs`: porta fixa escolhida no ambiente de teste, igualdade exata de URLs, sessão original, encerramento de conexão, saída do filho antes da substituição e porta fechada após morte do supervisor.
- `scripts/e2e-supervisor-origem.py`: Chromium com perfil persistente, mesma origem e escopo, rascunho cifrado e chave privada não exportável recuperados após reinício; envia com a chave vinculada e repete a mesma requisição. O teste Node verifica uma única auditoria.
- O teste browser é loopback sintético, não homologação HTTPS em tablet físico. O host deve supervisionar o próprio supervisor. Não há transferência automática de autoridade nem alteração de fencing.

## Validação
Workflow existente ampliado para executar os novos testes no PostgreSQL 16 descartável e Chromium. Resultados da Rodada 4 não certificam este HEAD. A aprovação exige logs do CI deste commit e nova revisão independente. Nenhum merge ou deploy autorizado nesta rodada.
