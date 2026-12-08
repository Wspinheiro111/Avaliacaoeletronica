# W9 Avaliação Eletrônica — matriz de aceite da fase 1
Data: 05/12/2026. Documento de trabalho da Frente C, NÃO é termo de homologação.

## Referências
- Base de integração do Inc18: 21e459583958029c75b4ac96e74a86bd3be96c3c.
- PR #1 Frente A: candidato 346b937ff1bf931a5e411a1ea1f8b8b12bec44f6.
- CI 47522694701: consultar todos os jobs do SHA exato. SQLite e navegador aprovados; PostgreSQL ainda em execução quando este documento foi elaborado.
- ADR 001 e docs/W9-FASE1-ENCERRAMENTO.md na integração. Não iniciar fase 2 apenas por aprovação do PR #1.
- Motor preservado por cmp e MOTOR.sha256. SHA-256 esperado conforme arquivo versionado, não recalcular gabaritos assinados.

## Aceite por frente
| Portão | Evidência obrigatória | Situação inicial |
|---|---|---|
| A — Infraestrutura | CI integral, 27 testes originais, candidato, documentais, Chromium, 90 fichas PostgreSQL e restauração, regressões das seis rodadas, revisão independente de SHA | CI parcial aprovado; confirmar resultado final e reauditoria |
| B — Regulamentos | Matriz de rastreabilidade fonte/página/célula/critério/regra; aprovação do responsável pelo regulamento; versionamento; testes oficiais privados | Não homologado; branch ainda sem alterações próprias |
| B — Impressão | Comparação com modelos oficiais, cabeçalho completo, descritivo, QR e verificação da assinatura, múltiplas páginas; aceite de amostra impressa | Pendente |
| C — Qualidade | Auditoria independente de A/B e da integração, isolamento, notas cegas, autorização, assinatura, revogação, histórico, privacidade, simulação e gabaritos | Pendente após integração |
| ADR — Nuvem | Outbox atômica, ingestão idempotente autenticada servidor-servidor, ordem/época/hash, quarentena, ACK após COMMIT, TLS/RLS e reconciliação em Supabase isolado | Não homologado |
| ADR — Dispositivos | Ensaio físico com certificado HTTPS confiável e recuperação local | Pendente |
| ADR — Contingência | RPO/RTO aprovados, restore, fencing e transferência de autoridade sem dupla escrita | Pendente |

## Protocolo mínimo de testes físicos (somente ambiente de homologação)
Registrar para cada ensaio: data, operador, SHA, versões do navegador e SO, modelo do tablet, origem HTTPS, banco descartável, regulamento sintético, pré-condição, passos, resultado esperado/observado, evidência sem dados pessoais e decisão.

1. Queda da internet com LAN disponível: login e envio autenticados continuam locais; nenhum failover de escrita para nuvem.
2. Queda do Wi-Fi: edição cifrada e fila persistida; nunca mostrar nota enviada antes de confirmação do servidor. Restaurar rede, reabrir e confirmar a mesma tentativa.
3. Encerramento do aplicativo, reinício e corte de energia: registrar se a interface havia confirmado persistência; recuperar revisão exata, sem falso sucesso. Usar equipamento e fixture descartáveis; não desligar infraestrutura real em competição.
4. Armazenamento cheio: falha explícita, revisão anterior preservada, sem indicação enganosa de gravação; recuperar após liberar espaço.
5. Revogação de sessão/chave: tentativa antiga não recebe autorização; procedimento presencial de recuperação, sem alterar assinaturas históricas.
6. Reinício servidor: mesma origem HTTPS, chave individual e rascunho permanecem acessíveis, retry idempotente e registro único.
7. Perda de ACK antes/depois do COMMIT: distinguir ausência de gravação e confirmação já persistida; recuperar via ID/hash; sem dupla avaliação.
8. Backup/restore: contagem, hashes, classificação, auditoria e isolamento iguais; sessões excluídas; nova autenticação.
9. Servidor reserva: parar e isolar o escritor anterior; confirmar fencing/época; só então autorizar reserva. Medir perda de dados (RPO) e tempo de recuperação (RTO); metas dependem de aprovação operacional.

## Controle de fontes
As 63 lacunas de peso e 114 divergências de Harmonia não são necessariamente disjuntas. Conferir os 606 critérios remanescentes individualmente. Não inferir pesos nem regras não documentadas. Não publicar catálogo, planilha oficial privada, PIN, chave, banco ou dados reais. O responsável técnico homologa divergências e decisões de fórmula; conservar versões e notas antigas.

## Decisão de entrega
Integrar PRs auditados somente no destino de integração, sem merge automático na main. Não declarar aceite da fase 1 até os portões aplicáveis terem evidência e aprovação; sem custos, deploy oficial, fase 2 ou WhatsApp. Esta matriz é um roteiro verificável, não substitui execução, auditoria ou aceite humano.
