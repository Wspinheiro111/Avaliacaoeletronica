# Homologação integrada W9 — após os PRs #21 e #20

## Escopo e referência
Base de integração: main `e1923f7ec97f26c0b23c4e47fbd271dd0415d8e8` (PR #20); inclui PR #21 (`0b05da94c22cfa91b29e5b89ac5f604ebaa288a9`).
Objetivo: evidenciar que as três fases funcionam juntas antes de solicitar autorização para implantação.
Este roteiro não autoriza publicação, migração remota, alteração de infraestrutura ou uso de dados reais. Nenhuma fórmula, assinatura, regra de negócio ou mecanismo de imutabilidade é alterado.

## Gate A — ambiente descartável
- Registrar SHA integral, estado limpo do checkout, versões Node (>=22.13), dependências conforme lockfiles, PostgreSQL 16 e Chromium.
- Usar apenas bancos descartáveis SQLite e PostgreSQL 16, contas de teste e segredos sintéticos; verificar os destinos antes de iniciar.
- Executar o workflow protegido vigente na referência auditada (não substituí-lo por uma lista parcial de comandos).
- Registrar saída, código de retorno, contagem de testes, falhas e skips por etapa. Falha ambiental não é aprovação; repetir a etapa em ambiente compatível.
- Executar, conforme a configuração de teste do repositório:

| Escopo | Comandos (a partir do diretório indicado) |
|---|---|
| Raiz | `npm test` |
| sistema/fase1 | `npm test`; `node scripts/validar-postgres.mjs`; `node scripts/validar-migracao-v9-postgres.mjs` |
| sistema/fase2 | `npm test`; `npm run test:postgres`; `npm run test:navegador` |
| sistema/fase3 | `npm test`; `npm run test:postgres`; `npm run test:navegador`; `npm run test:investigacao` |

As variáveis, pré-requisitos e processos auxiliares são os da configuração de CI e dos scripts da referência; não reutilizar credenciais de produção. Não executar os comandos contra a VPS.

## Gate B — jornada de evento sintético
| ID | Cenário | Critério de aprovação |
|---|---|---|
| H01 | Entidade A e entidade B, dois eventos independentes | Não há acesso cruzado a dados, grupos, documentos ou crachás |
| H02 | Inscrição, documento e autorização de menor | Conferência corresponde à identidade vigente; troca de identidade exige reconferência |
| H03 | Anexos PDF/JPEG/PNG e corpus malformado | Formatos admitidos passam; estruturas inválidas são recusadas; corpus permanente sem regressão |
| H04 | Sorteio, desfazer, trocar e reiniciar | Outro coordenador e justificativa obrigatórios; PIN incorreto não encerra a primeira sessão |
| H05 | Publicação da ordem | Reconstrução independente gera a ordem; SHA-256 comparado com o hash oficial publicado; rodadas descartadas incluídas |
| H06 | Substituição aprovada | Composição vigente e autorizações conferidas sem apagar o histórico de aprovação |
| H07 | Credenciamento da portaria | QR autenticado identifica; confirmação registra entrada; operação indevida retorna 403; divergência e liberação deixam trilha |
| H08 | Crachás e separação de perfis | Organização emite; entidade só imprime os próprios; portaria não emite nem imprime e não acessa avaliação ou gestão |
| H09 | Avaliação e revisão | Fichas, assinatura, revisão, consolidação e classificação preservam contratos e resultados esperados dos casos sintéticos existentes |
| H10 | Operação em rede instável | Fases aplicáveis mantêm operação local; reconexão não duplica registros, não perde notas nem altera ficha assinada |
| H11 | Backup e recuperação | Backup com inventário e manifesto; restauração em banco novo; DSN runtime comprovada; recuperação emergencial não equivale à certificada |
| H12 | Migração de portaria em cópia sintética | Estado v8 + fase3 v1 evolui para v9 + v2; nova execução é idempotente; reversão com conta de portaria é recusada sem perda |
| H13 | Inventário pessoal | Somente leitura e contagens; não cria banco ausente, não modifica arquivo, não exibe documento/nome |
| H14 | Operação física | Teste com dispositivos reais, impressão/leitura QR, queda de rede e reconexão; registrar dispositivo, navegador e evidência sintética |

## Gate C — decisões e bloqueios
- P2-GERAL-14: prazo decidido (31/12 do ano do evento). Ainda não ativado. Aguardam confirmação da referência em eventos que cruzam o ano, descarte versus anonimização, responsáveis autorizadores e validação jurídica. Não executar exclusão, anonimização ou expiração de backups.
- Não reabrir regras de fórmulas, impressão, liberação de grupos ou inclusão após publicação por iniciativa técnica.
- Implantação na Hostinger exige autorização explícita. Preservar Hermes/Traefik e serviços existentes; não aplicar migração real nesta homologação.
- Preparar segunda conta de coordenador somente no ambiente de teste. Não atualizar durante cerimônia em andamento.

## Gate D — relatório de evidências
Para cada H01–H14 registrar PASSOU/FALHOU/NÃO EXECUTADO, SHA, ambiente, evidência sintética e responsável. Gate de testes precisa ter resultados executados no SHA resultante da integração, não apenas nos PRs anteriores. Skips e pendências físicas permanecem explícitos. Não declarar homologação concluída com evidência ausente. Qualquer alteração no SHA de código exige nova validação pertinente.

Para solicitar publicação: anexar resultados dos gates A e B, checklist físico, plano de backup/restauração com prova em banco descartável, decisão sobre pendências operacionais e aprovação independente. O aceite técnico não é autorização de produção.

## Referências internas
- [Dados pessoais e proposta de retenção](W9-FASE3-DADOS-PESSOAIS.md)
- [Perfil de portaria e reversão](W9-FASE3-PERFIL-PORTARIA.md)
- [Matriz de correções da auditoria geral](W9-FASE3-AUDITORIA-GERAL-CORRECOES.md)

**Estado inicial deste roteiro:** documentação preparada; gates ainda não executados neste incremento.
