# W9 — Frente A — Rodada 4: correções candidatas à reauditoria

Base da revisão: 28ffb98939e0ddb967a9020b82dabb90750f5059.
Escopo: P2-08, P3-01, P3-02 e os dois entrypoints administrativos identificados pela revisão Codex. Sem merge, deploy, integração Supabase ou mudança de motor.

| Achado | Implementação | Evidência exigida |
|---|---|---|
| P2-08 | Autorização de descarte vinculada ao endereço, revisão e envelope cifrado da tentativa anterior, com identificação da requisição e versão remota observada. Invalidada ao mudar a cópia, iniciar tentativa incerta, limpar ou descartar. Confere novamente dentro da reserva. | `scripts/e2e-envio-reservado.py`: versão antiga, descarte explícito, nova tentativa, COMMIT com ACK perdido, tentativa de descarte recusada inclusive pelo handler, reconciliação e uma única gravação de auditoria. |
| P3-02 | `src/postgres-schema.js` e `src/postgres-worker.js`: exige valor efetivo origin na inicialização e no checkout, inclusive fora de transação. Sessão divergente envenena o canal. | `scripts/validar-postgres.mjs`: configuração replica no ROLE; recusa inicial e após expiração da conexão ociosa. |
| P3-01 | `src/supervisor-local.js`, `src/server.js`: supervisor independente com health check IPC do banco, deadline, encerramento e reinício com backoff. Não repete requisições nem troca a autoridade de escrita. Aguarda saída do filho anterior. | `scripts/validar-supervisor-postgres.mjs`: encerra conexão real em banco descartável, observa saída antes da nova instância e verifica sessão e leitura recuperadas. |
| Operação administrativa | `src/vincular-chave.js` e `src/reemitir-pin.js`: modo administrativo explícito nos CLI locais, sem habilitar o proprietário no servidor HTTP. | `scripts/validar-postgres.mjs`: vínculo idempotente e reemissão de PIN pelo proprietário, sem imprimir PIN nos logs. |

## Operação de ensaio

Com o runtime PostgreSQL e as variáveis de rede/segredos já configuradas conforme README, execute `npm run start:supervisionado` em `sistema/fase1`. Use uma porta fixa para os tablets. O supervisor é local, não deve ser duplicado intencionalmente e não substitui fencing nem a contingência de equipamento. Registra somente eventos, PID, URL local, motivo e prazos. Não usa credenciais administrativas no servidor.

O filho ainda utiliza o canal síncrono; o timeout anterior permanece, assim como a necessidade de testar RPO/RTO, falha de energia e rede em hardware real. O supervisor não prova ausência de perda de dados físicos nem autoriza produção. Backoff até 30 s, health check por IPC a cada 2 s, prazo de resposta 20 s, encerramento forçado após 10 s se necessário. A API não ganha rota pública de saúde.

## Estado da validação

Correções publicadas como candidatas, com regressões adicionadas ao workflow existente. Os resultados da Rodada 3 não são evidência de aprovação da Rodada 4. A suíte completa do novo HEAD e a reauditoria independente são portões obrigatórios antes de considerar os achados fechados. Não houve ensaio físico nesta rodada.
