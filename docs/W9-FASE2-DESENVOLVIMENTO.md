# Fase 2 — desenvolvimento (telas 08, 09 e 16)

Estado: em desenvolvimento na branch `w9/fase2-desenvolvimento`, criada do SHA
`346b937ff1bf931a5e411a1ea1f8b8b12bec44f6`. Não homologado. Sem merge na main, sem deploy,
fase 3 não iniciada. Auditoria independente: GPT.

## Escopo

| Tela | O que entrega | Onde |
|---|---|---|
| 08 Revisor por quesito | Lista de apresentações do quesito do revisor, tabela dos avaliadores (nota assinada, A/B/C, desvio da média, descritivos), fila de pendências, ações comentar / manter / devolver / retirar devolução (decisão do revisor), liberação do quesito com versão do painel, histórico | `sistema/fase2/src/revisao.js`, `/fase2/revisor` |
| 09 Coordenação ao vivo | Números do evento, mapa grupo × quesito com etapas e bloqueios, classificação ao vivo demonstrativa (não oficial), tablado com cronômetro, TPO sugerido e decisão da coordenação, alertas, situação dos revisores, prontidão por etapas | `sistema/fase2/src/coordenacao.js`, `/fase2/coordenacao` |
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
| Valorização | Bônus de harmonia lançado; o detalhe traz a justificativa e o que o painel oficial condiciona aos descontos da ficha | conferir |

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
| tpo | cronômetro encerrado, tempo por grupo configurado e, se o tempo passou do limite, decisão da coordenação (confirmar ou afastar) |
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

## Rodada 3 (reauditoria do SHA 32f534d)

**Liberação (`validarLiberacao`, P2-F2-10).** O hash recalculável não autentica nada. Além do hash, o payload
(esquema 2) é conferido contra o histórico imutável: conjunto exato de campos; estrutura de objeto (payload
`null`, lista ou texto são recusados sem exceção); evento, apresentação, quesito, manifesto e autor; configuração
(`null` só se o evento nunca teve configuração; senão `{versao,hash}` existente em `f2_config_evento`, igual à
vigente e com revisor ligado no quesito); `versao_painel` em 64 hex; fichas (campos exatos, sem duplicata, conjunto
exato, autor, hash e `nota` igual à nota assinada); `pendencias_resolvidas` iguais às pendências atuais, cada uma
com ação `manter` registrada **antes** da liberação; autor com perfil revisor do quesito; e exatamente uma linha
de auditoria `f2_liberar_quesito` (usuário, hash, quesito, versão do painel). Motivos: `payload com estrutura
inválida`, `payload com campos inesperados ou ausentes`, `configuração removida`, `configuração divergente`,
`configuração não é a vigente`, `nota divergente da ficha assinada`, `pendências divergentes`, `pendência sem
resolução registrada antes da liberação`, `autor sem autorização de revisor do quesito`, `liberação sem trilha
de auditoria correspondente`. O protocolo de assinatura da fase 1 não foi tocado.

**Painel.** `versao` muda a cada alteração (inclusive comentário) e é a que o servidor confere (409
`W9_FASE2_PAINEL_DESATUALIZADO`). `versao_decisao` exclui as ações do revisor que não mudam a decisão (comentários)
e é usada pela tela 08: o rascunho guarda a `versao_decisao` em que o texto foi começado; se ela mudar, o texto é
mantido, aparece o aviso e **Confirmar** só é liberado depois de o revisor marcar que reconferiu o painel atual.

**Sessão (telas 08, 09, 16).** "Sair" limpa tela, armazenamento e timers na hora e só depois pede a revogação,
com prazo de 5 s. O resultado é mostrado como é: *revogada no servidor* (HTTP 2xx), *o servidor já não a
reconhecia* (401) ou *NÃO confirmada* (403, 500, falha de rede, prazo) com botão "Tentar revogar de novo". Toda
requisição autenticada passa por `api()`, que registra um controle, descarta qualquer resposta de antes do fim da
sessão (época) e transforma falha causada pelo fim da sessão em "sessão encerrada" (nunca em erro que apague o
login). A tela 16 consulta a sessão periodicamente (`vigiarSessao`, 15 s).

**Tela 09.** O indicador distingue *conectando*, *reconectando*, *conectado · aguardando painel*, *sem contato do
servidor* e *ao vivo*; "ao vivo" só depois de um painel válido recebido na conexão atual. Silêncio acima de 30 s
(sem fechar a conexão) derruba a conexão e reconecta; cada conexão tem um controle liberado ao terminar. Setas
de movimento: visíveis enquanto `agora − instante < 60 s`; com 60 s exatos já expiraram; somem com a linha.

**Tela 16.** O formulário guarda a versão de origem (imutável). Salvar e duplicar usam essa versão, não a global;
uma operação por vez (botões desabilitados); leitura mais antiga que outra já aplicada é descartada; conflito com
outra sessão mantém as edições e exige "Descartar minhas edições e recarregar" antes de salvar.

**Isolamento.** O teste usa `git diff --no-renames --name-only` mais arquivos não rastreados e é exercitado em
repositório Git real (modificado, adicionado, apagado, renomeado, workflow, não rastreado).

**Ajustes só para teste:** `globalThis.W9_FASE2_AJUSTES` (`semSinalMs`, `silencioMs`, `vigiaMs`) encurta tempos no
navegador de teste; sem ele valem os padrões. `montarFase2` aceita `batidaMs`, `limiteBuffer` e `esperaMaxMs`.

## Rodada 4 (reauditoria do SHA 4362ec3)

- **Vigia da tela 09 (P2-F2-19).** `tique()` não depende mais de existir um painel. `motivoDeDerrubar` (em `ligacao.js`)
  decide por prazo: sem cabeçalhos HTTP em 10 s, sem primeiro painel válido em 15 s depois dos cabeçalhos, ou silêncio
  acima de 30 s. A conexão é abortada e o laço reconecta (um controle por conexão, liberado em `finally`; um único
  timer de 1 s). O logout cancela a conexão em curso e também a espera de reconexão. Ajustes de teste:
  `W9_FASE2_AJUSTES.cabecalhosMs` e `primeiroPainelMs`.
- **Validação do painel (P3-F2-21).** `painelValido` exige tudo o que `desenhar()` lê (números, mapa com quesitos,
  classificação com ranking, revisores, `proximo`, `homologacao`, e `tablado`, `impedimento` e `configuracao` quando
  presentes). O painel só é aceito, e só então vale "ao vivo", depois de ser desenhado; falha de desenho restaura o
  painel anterior. O painel real do servidor é aceito em todos os estados (evento vazio, com configuração, com
  manifesto, com fichas, cronômetro em curso e encerrado, impedido).
- **Tela 16 (P2-F2-20).** Durante salvar e duplicar todos os campos ficam desabilitados e o envio usa um snapshot
  (`structuredClone`) da configuração. Se, mesmo assim, algo for editado depois do envio, a edição é mantida na
  tela como não salva (sobre a versão nova) e a mensagem avisa; nunca é descartada.

## Rodada 5 (reauditoria do SHA 5cd7925)

- **Consulta de reserva da tela 09 (P2-F2-19).** Depois que o fluxo cai, a consulta `GET /api/fase2/coordenacao`
  roda por `comPrazo` (em `ligacao.js`) com controle próprio e prazo de 8 s (`PRAZO_RESERVA_MS`). Sem resposta, é
  abortada e o laço segue para a reconexão; a chamada sempre termina, mesmo que a requisição ignore o cancelamento.
  O logout aborta a consulta em andamento. Antes de iniciar a espera de reconexão a tela confere `ativo` e a sessão;
  sem sessão não há espera nem nova conexão. Controle e temporizador são liberados em `finally`. Ajuste de teste:
  `W9_FASE2_AJUSTES.reservaMs`.
- **Validação do painel (P3-F2-21).** `painelValido` passou a exigir, conforme o contrato de `src/coordenacao.js`:
  configuração com `versao` (inteiro >= 1), `tipo` (`rodeio` ou `enart`) e `tempoMinutos` (inteiro > 0);
  `gravidade` dos alertas entre `urgente`, `aberto`, `em_curso` e `ok` (e `minutos` inteiro quando presente);
  `abertas` e `aguardandoLiberacao` dos revisores; `tpoApurado`, `regRegistrado` e `empate` booleanos na
  classificação; cronômetro com `estado` conhecido e, quando há tempo medido (`em_curso`/`encerrado`), `segundos`,
  `limiteSegundos` e `tpoSugerido` (antes `tpo`; desde a auditoria da23173 `tpo` é a situação da decisão). Nulos aceitos só
  onde o servidor envia `null`: `configuracao`, `tablado`, `impedimento`, `numeros.gruposPrevistos`, `limiteSegundos` e
  `tpoSugerido` (tempo não configurado). `configuracao: {}` é
  recusado. A validação vem antes de qualquer efeito; se o desenho falhar, o histórico de movimentos também é
  restaurado (`movimentos.copiar`/`restaurar`).
- **Tela 16 (P3-F2-22).** A edição mantida depois de um salvamento fica presa à versão devolvida pelo PUT. Se a
  leitura seguinte encontrar outra versão (outra sessão salvou no intervalo), a tela mantém as edições, mostra o
  conflito e bloqueia o salvar; a configuração da outra sessão não é sobrescrita.

## Dependências da fase 1 (não contornadas)

| # | Dependência | Efeito hoje |
|---|---|---|
| D1 | Migração e manifesto PostgreSQL das tabelas `f2_` | **Resolvida na integração** (`sql/fase2-postgres.sql`, schema próprio `w9_fase2`, manifesto `schema-fase2-postgres-v3.json` (v2 desde a D3, v3 desde a decisão de TPO; migrações `fase2-postgres-migracao-v1-v2.sql` e `-v2-v3.sql`), runtime só SELECT/INSERT, teste ponta a ponta `test/postgres.e2e.mjs`) |
| D2 | Provisionamento de contas de revisor em `provisionarEvento` | **Resolvida na integração** (`perfil: 'revisor'` com `quesito`; teste em `fase1/test/provisionar.test.js`) |
| D3 | Reabrir/reassinar ficha devolvida (protocolo de assinatura) | **Implementada em PR rascunho, aguardando auditoria** (decisão do Will em 07/12/2026): somente a coordenação reabre, com fundamento e motivo; assinatura anterior invalidada para o cálculo e versão anterior preservada; o avaliador reassina; a nota só entra depois. Ver `docs/W9-FASE2-D3-REABERTURA.md`. A confirmação do avaliador por ação própria (`confirmar_avaliador`) continua recusada com 409 `W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3`: a reassinatura é o único caminho |
| D4 | `fecharManifesto` respeitar a configuração do evento | **Resolvida na integração** (gancho `registrarGuardaManifesto` na fase 1 + `guarda-manifesto.js`): sem configuração ou com contagem de avaliadores diferente, o manifesto não fecha (409) |
| D5 | Fluxo oficial de homologação e publicação | **Parcial**: o recálculo dos resultados já publicados (Sistema Avaliar, 39º ENART 2026) está em PR rascunho, com zero divergência (`docs/W9-FASE2-D5-RECALCULO-PUBLICADOS.md`). A homologação oficial continua **aberta**: depende de regra oficial. Botão "Homologar" continua desabilitado; classificação é só demonstrativa |
| D6 | Outbox de sincronização (PR #4) aceitar ações da fase 2 | **Resolvida no código** (`TIPOS_FASE2` em `sync-outbox.js`, CHECK em `sync-central.sql`); migração do central **preparada e NÃO aplicada** (`sync-central-migracao-f2.sql`) |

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
- Em PostgreSQL as tabelas `f2_` ficam no schema `w9_fase2` (D1); sem esse schema aplicado e medido contra o manifesto, a fase 2 recusa o banco (`W9_FASE2_SCHEMA_*`, 503). O runtime usa DML apenas.
- O servidor da fase 1 devolve só `{erro}` nas recusas do gancho D4 (status 409); o código `W9_FASE2_*` não chega ao cliente HTTP.
- As setas de movimento são testadas com relógio controlado no módulo (`movimento.js`), não no navegador.
- "Duplicar configuração" não tem teste em navegador (precisa de um segundo evento com configuração); a regra de
  versão de origem é a mesma de "Salvar", testada no navegador, e `duplicarConfiguracao` é testada no servidor (não a rota HTTP).
- A revogação remota só é confirmada pelo HTTP do servidor; sem rede a sessão continua válida lá até expirar.

## Como rodar

```
cd sistema/fase2
npm test                 # 57 testes (inclui isolamento e contrato com a fase 1)
npm run test:navegador   # 29 testes reais em Chromium (telas 08, 09, 16); leva cerca de 5 minutos
npm run start:demo       # demonstração sintética em http://localhost:8091/fase2/coordenacao
```

A demo usa banco temporário, grupos fictícios e PINs de teste impressos no console.
