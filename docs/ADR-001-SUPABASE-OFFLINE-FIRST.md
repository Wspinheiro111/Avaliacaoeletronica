# ADR 001 — PostgreSQL local + Supabase, offline-first e Single-Writer

Status: decisão arquitetural aprovada pelo proprietário em 05/12/2026. Implementação e homologação pendentes.

## Autoridade e limites
- Supabase PostgreSQL é o banco central; PostgreSQL local, em servidor Node.js/Docker, é a autoridade exclusiva sobre notas, assinaturas, alterações e apuração durante cada competição.
- Tablets PWA usam IndexedDB para rascunhos e fila durável. O estado "enviado" requer confirmação persistida pelo servidor local; não confundir fila local com aceite. HTTPS com certificado confiável nos tablets é requisito para Web Crypto e service worker. Não depender de internet para autenticar ou avaliar durante evento.
- Antes do evento, provisionar pacote versionado, conferir hashes, usuários, permissões e regulamento; bloquear alterações conflitantes na nuvem durante a janela de autoridade local.
- Não permitir failover automático para escrita na nuvem. A transferência de autoridade exige procedimento explícito com fencing/época monotônica, reconciliação e comprovação de que o escritor anterior está isolado. Equipamento reserva não pode escrever simultaneamente.
- Nuvem recebe réplica para consulta, backup e gestão central; publicação de resultado oficial depende do fluxo autorizado, nunca de uma réplica incompleta.

## Contrato mínimo de sincronização a implementar
- Outbox transacional local: nota/assinatura/auditoria e evento de sincronização na mesma transação. Identificador imutável por evento, organização e competição; ordem explícita por agregado, época da autoridade e versão; hash de conteúdo canônico.
- Ingestão autenticada exclusivamente servidor-servidor, transacional, idempotente; unicidade por identidade do evento. Repetição idêntica devolve confirmação; repetição divergente ou lacuna gera conflito explícito, quarentena e alerta, sem sobrescrever notas.
- Verificar tenant, autoridade, versão de regulamento e provas de integridade; preservar bytes/representação canônica das assinaturas, sem recalcular registros históricos. Confirmar outbox somente após commit remoto; reenvio seguro após timeout/perda de ACK.
- Persistir cursor e estado da fila; retry com backoff limitado, observabilidade, reconciliação por contagem/hash e restauração testada. Não excluir pendências por expiração. Nunca usar last-write-wins para notas.
- Banco central em esquema não exposto à Data API quando possível, papel de runtime restrito, RLS e isolamento por organização como defesa adicional. Sem chaves de serviço ou credenciais PostgreSQL em navegador, Git ou logs. Conexão TLS verificada, segredos separados, migrações por papel dedicado; preservar login existente nesta fase.
- Nenhuma dependência obrigatória de Realtime, Auth ou Storage proprietários no caminho crítico local; Supabase como PostgreSQL padrão. Vercel opcional para portal, não para o servidor local.

## Portões de aceitação
1. PostgreSQL local real: regressão, concorrência, atomicidade, perda de COMMIT/ACK, integridade de assinatura, backup/restore.
2. Supabase de homologação isolado: migrações, TLS, permissões mínimas, isolamento entre organizações, ingestão idempotente e reconciliação. Não usar banco de outro produto.
3. Ensaios em tablets reais: queda de internet, queda de Wi-Fi, reinício/descarga, recuperação de fila, reenvio, revogação e armazenamento cheio; nunca apresentar falso sucesso.
4. Falha de servidor: teste de restauração e troca controlada de autoridade, medição de RPO/RTO e aprovação antes da competição; sem dupla escrita.
5. Competição simulada com múltiplos avaliadores/grupos, empates, apuração reproduzível e impressão oficial; regulamentos e resultados de referência homologados. Auditoria independente, zero P1/P2.
6. Nenhum merge na main, deploy oficial, gasto ou criação de projeto pago sem os respectivos portões e autorização. WhatsApp e fase 2 fora do escopo.

## Sequência
Validar PostgreSQL existente e corrigir P1/P2 antes de construir sincronização. Implementar outbox e ingestão em PostgreSQL descartável; depois homologar em Supabase isolado. Não reescrever motor nem modificar fórmulas sem autorização específica. A escolha do protocolo detalhado, metas RPO/RTO e infraestrutura física deve ser validada com testes e responsável pelo evento.
