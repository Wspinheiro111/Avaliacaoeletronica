# W9 — auditoria pré-publicação da Frente A, Rodada 3

PR #1 para `w9/fase1-integracao`. Base da reauditoria independente
`33b33c9bdd95614f8a7e105efa0fc061d4bea9f3`. ADR 001 aprovada no commit
`c200c87186cdfe8521084e0a059cde3ebb7611b9` da integração.

| Achado | Correção revisada e teste |
| --- | --- |
| **P2-02 — corrida de envio** | Web Lock exclusivo por endereço de ficha coordena autosave, migração, exclusão, envio e reconciliação no mesmo perfil e origem. A revisão é conferida com a reserva já adquirida. Entre a preparação e a resposta, outra aba não consegue trocar a revisão. Antes do POST definitivo, o IndexedDB confirma um marcador durável de tentativa incerta com a mesma cópia cifrada. Após encerramento da aba, a reabertura usa comprovante autenticado com hash e identificador iguais ou permite apenas reenvio idempotente do mesmo conteúdo. Chromium pausou preparação, confirmação individual e resposta de uma gravação real. Também interrompeu um POST antes de chegar ao servidor e conferiu o reenvio exato. A atualização v1 para v2 preservou o registro cifrado e a revisão. [Reserva](../sistema/fase1/public/rascunho-local.js#L76) · [Fluxo de envio](../sistema/fase1/public/fase1.js#L168) · [Chromium](../sistema/fase1/scripts/e2e-envio-reservado.py#L113) |
| **P2-07 — bloqueio local** | O fluxo de PUT e POST de envio para antes de chamar a API com cópia bloqueada. A recuperação é explícita ao reabrir. O descarte também exige confirmação e confere tanto a revisão quanto a cópia legada observada. Quando o envio pode ter chegado ao servidor, a cópia fica protegida até confirmação ou evidência de que a revisão remota avançou. Chromium verificou recusa de recuperação, divergência de versão, migração recusada e cifra inválida. Para cada caso, observou ausência de PUT e POST e preservação dos dados até o descarte confirmado. [Recuperação](../sistema/fase1/public/fase1.js#L123) · [Bloqueio](../sistema/fase1/public/fase1.js#L183) · [Chromium](../sistema/fase1/scripts/e2e-envio-reservado.py#L223) |
| **P3-01 — carga e recuperação** | Competição de 90 fichas novas com 12 chaves individuais, dois processos, PostgreSQL 16 e janela de 60 s. O ensaio valida a assinatura de cada ficha e reaudita a restauração com o papel restrito. Foi limitado a 400 ms o lock de relação e a 6,5 s o canal de operação. Um proxy TCP descartável suprimiu a resposta PostgreSQL na conexão real. O runtime retornou 503 e permaneceu indisponível até ser substituído pelo ensaio supervisor. Reenvio idempotente e auditoria confirmaram o histórico após recuperar a conexão. [Carga com avaliações novas](../sistema/fase1/test/competicao-integrada.test.js#L143) · [Falhas e reinício](../sistema/fase1/scripts/carga-postgres.mjs#L40) · [Canal](../sistema/fase1/src/postgres-protocolo.js#L13) |
| **P3-02 — gatilhos internos** | O manifesto inclui gatilhos internos associados a restrições e compara estado, relação e função sem depender do nome gerado a partir de OIDs. Em PostgreSQL descartável, a desativação de um gatilho interno de FK de `sessao` fez o runtime recusar a inicialização com `W9_SCHEMA_GATILHOS_INTERNOS`. A reativação permitiu executar as demais regressões. [Consulta do catálogo](../sistema/fase1/src/postgres-schema.js#L27) · [Regressão](../sistema/fase1/scripts/validar-postgres.mjs#L77) |

## Verificações antes do push

- Node 22.16.0. 27 testes originais, 148 do candidato e quatro documentais passaram. O primeiro CI expôs um import do driver PostgreSQL na suíte SQLite. O driver agora é carregado apenas no ensaio PostgreSQL e os 148 testes passaram em checkout sem `node_modules`.
- Chromium em 1024×768 e 390×844, reabertura offline, perda de resposta, autosave após SIGKILL, reserva entre abas e bloqueios locais. O encerramento durante o envio foi testado fechando a aba sem executar `beforeunload`.
- PostgreSQL 16 testou sete divergências do manifesto e rejeitou o uso do proprietário como runtime. As 90 fichas verificadas, três manifestos e uma classificação foram preservados na restauração. A chave estrangeira diferida, o snapshot de leitura entre processos, a revogação e o isolamento mantiveram suas regressões aprovadas.
- O diff passou em `git diff --check` e `npm audit --omit=dev` registrou zero alertas. O motor da main e sua cópia no candidato permaneceram byte a byte no SHA-256 `495d0ee86afcebd8b213bb7cca593d4139d65cb2139027bd9063fa61229a8505`. A revisão também conferiu que as correções preservam o cálculo, as regras, a impressão, as assinaturas existentes e o formato do backup. Os testes usam dados sintéticos.
- O servidor PostgreSQL local permanece como autoridade de escrita. Sem integração com Supabase e sem failover ou alteração de autoridade.

## Medições locais e validade

| Cenário PostgreSQL 16 | Resultado em Node 22.16.0 |
| --- | --- |
| Competição sustentada | 61,5 s, 12 avaliadores, dois processos, 90 novos envios, 180 preparações e consultas de comprovante combinadas e 648 leituras periódicas. 100% das requisições esperadas. HTTP p50 26,0 ms, p95 263,2 ms, p99 504,7 ms, máximo 855,9 ms. POSTs definitivos com p50 103,8 ms, p95 438,1 ms, p99 e máximo 625,9 ms. |
| Disputa do escritor | HTTP 503 em 1.516 ms com HTML em 1 ms e máximo de 15,9 ms de atraso no event loop. |
| Lock de relação SQL | HTTP 503 em 412 ms e máximo de 411,3 ms de atraso do event loop. A leitura voltou a responder após liberar a relação. |
| Perda de conexão | 12 respostas 503 ao longo de 6,1 s de indisponibilidade. O supervisor substituiu as instâncias afetadas e verificou o reenvio autenticado em 441 ms após restaurar o acesso. |
| Timeout real do canal | HTTP 503 em 6.515 ms e atraso de 6.522,1 ms no event loop. O canal expirado recusou a nova tentativa sem repetir a escrita. O processo novo confirmou a ficha em 319 ms. A auditoria final confirmou três fichas históricas verificadas e um único registro de envio para a ficha exercitada. |

As métricas de carga representam o PostgreSQL local descartável e a topologia do ensaio. Os reparos de processo foram executados pelo supervisor do teste. A transferência de autoridade, o fencing e o RPO/RTO operacional continuam sujeitos à ADR 001.

O browser foi testado em Chromium com suporte a Web Locks. A falta de energia em tablet real, incluindo corte durante a gravação, segue como portão físico. O canal permanece síncrono durante SQL lento ou transporte interrompido. Os tetos medidos servem para a próxima avaliação técnica e não constituem homologação de capacidade.
