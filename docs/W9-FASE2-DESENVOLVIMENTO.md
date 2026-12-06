# Fase 2 — desenvolvimento (telas 08, 09 e 16)

Estado: em desenvolvimento na branch `w9/fase2-desenvolvimento`, criada do SHA
`346b937ff1bf931a5e411a1ea1f8b8b12bec44f6`. Não homologado. Sem merge na main, sem deploy,
fase 3 não iniciada. Auditoria independente: GPT.

## Escopo

| Tela | O que entrega | Onde |
|---|---|---|
| 08 Revisor por quesito | Lista de apresentações do quesito do revisor, tabela dos avaliadores (nota assinada, A/B/C, desvio da média, descritivos), fila de pendências, ações comentar / manter / devolver / retirar devolução (decisão do revisor), liberação do quesito com versão do painel, histórico | `sistema/fase2/src/revisao.js`, `/fase2/revisor` |
| 09 Coordenação ao vivo | Números do evento, mapa grupo × quesito com etapas e bloqueios, classificação ao vivo demonstrativa (não oficial), tablado com cronômetro e TPO, alertas, situação dos revisores, prontidão por etapas | `sistema/fase2/src/coordenacao.js`, `/fase2/coordenacao` |
| 16 Modo rodeio | Configuração versionada por evento: modalidades, categorias, avaliadores e revisor por quesito, limite de desvio, tempo por grupo, sorteio, telão e recurso (registrados), duplicar de evento anterior, trava após o primeiro manifesto, evento sem configuração fica impedido | `sistema/fase2/src/rodeio.js`, `/fase2/rodeio` |

## O que não foi alterado

Nenhum arquivo da fase 1 mudou. Motor (`calculo.js`, `classificacao.js`, `apuracao.js`), fórmulas,
regulamentos, esquema PostgreSQL, sincronização e protocolo de assinatura ficam intactos. A fase 2:

- importa as funções públicas da fase 1 (`previa`, `ordenar`, `validas`, `descontoTempo`, `CATEGORIAS`,
  `verificarFicha`, `vinculoSnapshotValido`, `transaction`, `audit`, `digest`);
- monta suas rotas embrulhando o servidor de `createApp` (`montarFase2`), sem editar `server.js`;
- cria tabelas próprias com prefixo `f2_`, append-only (gatilhos impedem UPDATE e DELETE), sem mexer em
  `user_version`;
- não recalcula nota: o revisor vê a nota assinada e verificada (MAC + vínculo do snapshot); a média e o
  desvio são só indicadores de revisão.

## Contratos

Rotas (sessão da fase 1 via `Authorization: Bearer`):

- `GET/PUT /api/fase2/configuracao`, `POST /api/fase2/configuracao/duplicar`, `GET /api/fase2/configuracao/eventos`
- `GET /api/fase2/revisao`, `GET /api/fase2/revisao/:apresentacao`, `POST .../acoes`, `POST .../liberar`
- `GET /api/fase2/coordenacao`, `GET /api/fase2/coordenacao/ao-vivo` (text/event-stream), `POST /api/fase2/tablado/:apresentacao`

Regras de acesso: o revisor só lê e age no próprio quesito (escala `revisor` sem quesito atribuído
recebe 403); o coordenador lê qualquer quesito e não age como revisor; avaliador recebe 403 em tudo.
Escritas re-leem a sessão dentro da transação e são auditadas (`f2_configurar_evento`,
`f2_revisao_<acao>`, `f2_liberar_quesito`, `f2_tablado_<acao>`).

Ao vivo: stream HTTP com a sessão conferida a cada ciclo (2 s), painel em cache compartilhado por evento,
heartbeat de 15 s, até 4 streams por usuário. Sem Supabase Realtime (ADR 001).

## Regras de triagem (fila do revisor)

| Pendência | Quando | Severidade |
|---|---|---|
| Desvio | Limite configurado e unidade completa; nota − média da unidade acima do limite | urgente |
| Nota máxima | Interpretação com nota 4 em item sem descritivo | conferir |
| Descritivo ausente | Item com desconto sem descritivo (interpretação, indumentária, entrada/saída) | conferir |
| Tradicionalidade | Desconto C da interpretação | conferir |
| Valorização | Bônus de harmonia lançado | conferir |

Cada pendência tem id estável `digest(escala, hash da ficha, tipo, referência)`. Ficha com integridade
inválida, ou autenticada mas incompatível com o manifesto (mesmas conferências de `previa()` da fase 1),
bloqueia o quesito. Liberação exige estado `pronto` e a versão atual do painel, e guarda (esquema 2) evento,
manifesto, configuração, versão do painel e o conjunto exato de fichas com autor e hash; se algo mudar
depois, a liberação deixa de valer (`validarLiberacao`, verificação única).

## Rodada 2 (auditoria do SHA 8d7b7a2)

Prontidão por etapas (tela 09). Cada apresentação mostra `etapas` e `bloqueios`:

| Etapa | Conclui quando |
|---|---|
| fichas | todas recebidas e verificadas, nenhuma com integridade pendente |
| revisao | todo quesito com revisor ligado liberado (ou dispensado/sem escala) |
| configuracao | evento com configuração vigente e escala do manifesto igual à configuração |
| tpo | cronômetro encerrado e tempo por grupo configurado |
| reg | nunca, até a fase 1 registrar REG |
| homologacaoOficial | sempre falso (D5) |

`revisaoConcluida` = fichas + revisão; `apuracaoConcluida` = revisão + configuração + TPO + REG;
`prontaParaHomologar` exige todas. A classificação ao vivo tem `carater: demonstrativo` e situação
`em_revisao` ou `revisada`, nunca "final".

Códigos de erro novos:

| Código | Quando |
|---|---|
| `W9_FASE2_PAINEL_DESATUALIZADO` (409) | ação ou liberação com `versao` diferente da atual, ou manifesto alterado |
| `W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3` (409) | pedido de confirmação do avaliador antes de D3 |
| `W9_FASE2_EVENTO_SEM_CONFIGURACAO` (409) | cadastrar configuração depois do primeiro manifesto sem configuração |
| `W9_FASE2_CONFIGURACAO_TRAVADA` (409) | nova versão depois do primeiro manifesto |
| `W9_FASE2_MODALIDADE_NAO_SUPORTADA` (409) | danças de salão na configuração |
| `W9_FASE2_ESQUEMA_ANTERIOR` (500) | banco com tabelas `f2_` da rodada 1 |

Interface: "Sair" chama `/api/logout` da fase 1; 401/403 em qualquer chamada ou no fluxo ao vivo limpa a
tela, os timers e o armazenamento; o revisor descarta respostas de uma seleção anterior e preserva rascunhos
na atualização automática; o relógio do tablado vira "estimado" sem contato do servidor por 20 s; setas de
movimento expiram em 60 s. O fluxo ao vivo respeita backpressure (encerra cliente lento ou buffer acima de 1 MiB).

## Dependências da fase 1 (não contornadas)

| # | Dependência | Efeito hoje |
|---|---|---|
| D1 | Migração e manifesto PostgreSQL das tabelas `f2_` | Fase 2 recusa PostgreSQL com 503 `W9_FASE2_MIGRACAO_PG_PENDENTE` |
| D2 | Provisionamento de contas de revisor em `provisionarEvento` | Testes e demo inserem revisores diretamente |
| D3 | Reabrir/reassinar ficha devolvida (protocolo de assinatura) | Devolução bloqueia a liberação. O revisor pode retirá-la, registrado como decisão dele (`autoria: revisor`). Confirmação do avaliador é recusada com 409 `W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3` |
| D4 | `fecharManifesto` respeitar a configuração do evento | Divergência entre manifesto e configuração bloqueia a prontidão da apresentação; o manifesto em si continua aceito pela fase 1 |
| D5 | Fluxo oficial de homologação e publicação | Botão "Homologar" fica desabilitado; classificação é só demonstrativa |
| D6 | Outbox de sincronização (PR #4) aceitar ações da fase 2 | O outbox filtra por `TIPOS`; as ações `f2_*` ficam só no servidor local e não chegam à réplica central |

Outras pendências registradas:

- REG não tem armazenamento: entra como 0 na classificação demonstrativa e impede a prontidão (etapa `reg` nunca conclui).
- Agregação por média não homologada no motor: só soma.
- Notas cegas não podem ser desligadas (a fase 1 garante sempre ligado).
- Situação dos tablets e cópia na nuvem dependem da sincronização (PR #3).
- Ordem de apresentação é da fase 3 (telas 11 e 19); vídeo, telão e recurso são da fase 4.
- `pré-mirim` não está em `CATEGORIAS` da fase 1.
- Danças de salão não têm planilha no motor: exibida, não selecionável, e a API recusa com 409 `W9_FASE2_MODALIDADE_NAO_SUPORTADA`.

## Incorporação da base validada da fase 1

Prévia feita em 05/12/2026 contra `w9/fase1-candidato-integrado` (`a03f938`, PR #4), sem alterar a branch:
merge sem conflito, fase 1 153/153, motor confere, fase 2 23/23 (rodada 1) depois de tornar configurável a base do teste
de isolamento (`W9_FASE1_BASE`). Quando a fase 1 for homologada: merge da base validada nesta branch,
atualizar `BASE_FASE1` para o SHA validado, rodar as duas suítes e acrescentar um teste que gera ações
`f2_*` e confirma que o outbox da fase 1 continua íntegro (filtradas, sem quebrar a cadeia). Esse teste só
pode existir depois da incorporação, porque o outbox não está na base atual. Proposta de CI para a fase 2:
`docs/W9-FASE2-PROPOSTA-CI.md` (workflow protegido não alterado).

## Limites conhecidos

- Painel ao vivo custa ~150 ms por ciclo com 20 grupos em SQLite local (medido no teste de carga).
- Tabelas `f2_` só existem em SQLite até D1.

## Como rodar

```
cd sistema/fase2
npm test                 # 39 testes (inclui isolamento e contrato com a fase 1)
npm run test:navegador   # 7 testes reais em Chromium (telas 08, 09, 16)
npm run start:demo       # demonstração sintética em http://localhost:8091/fase2/coordenacao
```

A demo usa banco temporário, grupos fictícios e PINs de teste impressos no console.
