# Candidato de correções — auditoria integrada da fase 1
Base: b9867d23af66cf008dc1993e027be7d48fd4e6ae. Sem alteração do motor, fase 2, migração remota ou deploy.
- P2-F1-01: central reconstrói política e histórico replicado da chave sob o lock da autoridade; recusa prova ausente quando obrigatória, chave divergente/revogada, transição inválida e reutilização. Legado sem política nem vínculo continua permitido. A credencial de ingestão continua confiável: SQL direto não verifica ECDSA e a central não possui o HMAC local.
- P2-F1-02: verificação bloqueante da forma das políticas RLS, triggers esperados, acesso indevido a tabelas de outros schemas e privilégios dos papéis da Data API. Testes PostgreSQL 17 acrescentados. A configuração efetiva de schemas expostos e privilégios do projeto Supabase deve ser homologada remotamente; não foi alterada.
- P3-F1-03: CLI demonstrativo oferece `acompanhar` com lotes de até 100, reutilização da conexão por lote, timeout, backoff persistente, saída em quarentena e sinais SIGTERM/SIGINT. Logs estruturados informam backlog, cursor e último ACK da execução, sem credenciais. Executar por supervisor externo com reinício apenas em falha operacional, não em quarentena (código 2). Ensaio do CLI sobre TLS remoto, medição de drenagem e alertas do supervisor são portões pendentes.
- Testes adicionados para assinatura central e drift. CI e revisão independente do novo SHA obrigatórios; não declarar aprovação com base no SHA anterior.

## Reforço da validação
Falha explícita de privilégios passa a bloquear duravelmente o checkpoint com motivo PRIVILEGIOS, em vez de continuar retry. Regressões unitárias distinguem falha de rede e drift. O job PostgreSQL 17/TLS passa a exercitar quatro fluxos independentes de assinatura na ingestão real, incluindo ficha válida, prova ausente, chave alheia, revogação e recuperação; verifica cursor, ausência da ficha recusada e quarentena. A execução remota continua pendente até CI deste SHA.

## CLI integral
Novo ensaio do entrypoint real em runner CI, serviços e bancos descartáveis distintos (origem PostgreSQL 16 e central PostgreSQL 17), proxy TCP interrompível com TLS verificado por hostname e CA de teste. Exige retry, drenagem de 105 envelopes sintéticos em mais de um lote, reconciliação, parada por SIGTERM e quarentena persistente após drift. Não constitui teste de WAN, Supabase real ou equipamentos físicos. Novo CI obrigatório.

O primeiro ensaio do CLI falhou ao iniciar com origem no cluster 17; o manifesto de runtime aceita exclusivamente 16. A correção usa serviço 16 separado na porta 5433 e mantém a central 17. O diagnóstico de falha do subprocesso passa a exibir apenas o código W9 sanitizado. Validação pendente do CI atualizado.
