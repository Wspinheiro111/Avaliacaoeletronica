# W9 fase 2 · D3 — Reabertura e reassinatura de ficha devolvida

Estado: **PR rascunho, aguardando nova auditoria**. Decisão do Will em 07/12/2026 ("conforme o sugerido"). O **Regulamento ENART 2026 prevalece**.
Nada aqui é homologação oficial: a apuração continua demonstrativa (`homologavel:false`).

## 1. Regras aprovadas e como o sistema as cumpre

| Regra aprovada | Como é cumprida |
|---|---|
| Só a coordenação geral reabre ficha devolvida | `POST /api/fase2/apresentacoes/:id/reabrir` exige `perfil = coordenador` (403 para revisor e avaliador). Gatilho no banco repete a regra (PostgreSQL e SQLite): o autor da reabertura precisa ser coordenador do evento |
| Motivo obrigatório | `motivo` de 1 a 1000 caracteres (400 sem motivo ou só com espaços), gravado na reabertura, na auditoria e exibido ao avaliador |
| Assinatura anterior invalidada | A reabertura torna a versão anterior **não-vigente**: o verificador efetivo devolve `reaberta` e a nota some de prévia, painel, liberação, classificação e comprovante até a reassinatura. O código QR do comprovante antigo passa a ser recusado (409) |
| Versão anterior preservada | Nada da fase 1 é alterado (`planilha`, `registro_enviado`, assinatura ficam byte a byte iguais; o teste compara). A reabertura guarda versão, hash e assinatura anteriores; a cadeia de versões é verificada de ponta a ponta |
| Avaliador reassina | `POST /api/fase2/reaberturas/:id/enviar`, mesmo corpo e mesmo protocolo de `/api/planilhas/:id/enviar` (versão, manifesto, requisição idempotente, `preparar_assinatura`, `prova`, desafio de 120 s, chave individual ECDSA P-256 quando vinculada ou exigida pelo evento). Só o avaliador designado, na versão certa |
| Nota só entra depois da reassinatura | Enquanto não houver `f2_ficha_versao` da reabertura, o estado efetivo é `reaberta`. `previa` e `gerarClassificacao` (fase 1, intocadas) recebem esse estado e marcam a apresentação como incompleta |
| Tudo append-only | Tabelas `f2_reabertura` e `f2_ficha_versao` (UPDATE/DELETE/TRUNCATE recusados por gatilho; o runtime só tem SELECT/INSERT) e auditoria da fase 1 (`f2_reabrir_ficha`, `f2_reassinar_ficha`), sincronizável pelo outbox |

Complementos que decorrem das regras: a devolução só pode gerar **uma** reabertura; o revisor não consegue retirar a devolução de ficha já reaberta; quesito já liberado não reabre (409 `W9_FASE2_REABERTURA_QUESITO_LIBERADO`); a devolução que originou uma reabertura reassinada é encerrada pela nova versão assinada; a nova versão passa pela triagem normal do revisor.

## 2. Conferência com o Regulamento ENART 2026 (art. 17)

* **§4º** — as comissões revisoras "apenas acompanharão" a avaliação e conferem **erros de preenchimento**; interferência na nota (exceto erro formal) é passível de análise ética e disciplinar. No sistema o revisor **nunca altera nota**: devolve com comentário; quem refaz e assina é o próprio avaliador; quem reabre é a coordenação.
* **§5º** — nas fases Inter-regional, Final e Finalíssima (Danças Tradicionais, Forças A e B), ao detectar indício claro de equívoco, a Comissão Revisora o **indica à Comissão Organizadora Artística**, que pode usar **vídeo do equipamento oficial** para verificar e, se necessário, **corrigir o equívoco do avaliador**. Por isso a reabertura exige um **fundamento** declarado, com as duas hipóteses do Regulamento: `erro_formal_preenchimento` (§4º) e `equivoco_verificado_em_video` (§5º).
* **§6º** — revisão final dos resultados após a digitação, pelo Vice-presidente Artístico, antes da divulgação: **não faz parte da D3** (é o fluxo de homologação, D5/fase 3).

### Achados para a comissão (nenhuma regra foi alterada para caber no sistema)

1. **Quem é "coordenação geral".** O Regulamento atribui a correção à **Comissão Organizadora Artística** (§5º). O sistema só tem o perfil `coordenador`; a decisão do Will o designa. Fica registrado em cada reabertura quem a fez e com que fundamento. A comissão precisa confirmar que o coordenador do sistema age pela Comissão Organizadora Artística.
2. **Alcance do §5º.** O Regulamento restringe a verificação em vídeo às fases Inter-regional, Final e Finalíssima de Danças Tradicionais Forças A e B. O sistema **não bloqueia** por etapa nem modalidade (a etapa é texto livre no manifesto e não há modalidade registrada de forma confiável): registra o fundamento e deixa a conferência para a comissão. Impedir por etapa exigiria uma regra oficial de etapas.
3. **Etapa regional.** No §4º a revisão trata de erro de preenchimento antes da entrega à secretaria; o sistema permite os dois fundamentos em qualquer etapa. Se a comissão quiser limitar o fundamento de vídeo às fases do §5º, é uma regra a decidir, não a inventar.

## 3. Desenho

Camada de sobreposição na fase 2, **sem alterar a fase 1** (o motor `calculo.js` e `MOTOR.sha256` seguem intactos; o teste de contrato confere).

* `f2_reabertura` — `id, evento, apresentação, escala, quesito, ciclo, devolucao_acao_id (único), fundamento, motivo, versao_anterior, hash_anterior, assinatura_anterior, usuário (coordenador), em`.
* `f2_ficha_versao` — `id, ..., reabertura_id (único), versao (= versao_anterior + 1), payload, hash, assinatura (HMAC do servidor), usuário (avaliador designado), em`. O `payload` é o mesmo formato assinado da fase 1 (inclui o elo `reabertura {id, ciclo, versao_anterior, hash_anterior}` dentro do que a assinatura individual cobre).
* Verificador efetivo (`criarVerificadorEfetivo`): ficha sem reabertura = exatamente o que a fase 1 publica; reaberta e sem reassinatura = `reaberta`; reassinada = última versão verificada (HMAC, prova individual, cabeçalho, vínculo da chave, elo com a reabertura e cadeia inteira). Original adulterado ou versão adulterada = `invalido`.
* Rotas da fase 1 que dependem da versão vigente (`previa`, `classificacoes-demo`, `GET /api/planilhas/:id/comprovante`, `POST /api/comprovantes/verificar`) passam **sempre** pela fase 2: o corpo é lido primeiro e a versão vigente é escolhida dentro da mesma transação que apura ou confere o comprovante (rodada 1, P2-007-01). Sem reabertura, o verificador efetivo devolve exatamente o da fase 1, com a mesma espera de escritor ocupado (PostgreSQL) e a mesma resposta 503. A conta continua sendo feita pelas funções da fase 1.
* Tela da coordenação: `/fase2/reabertura` (fila de fichas devolvidas, formulário com fundamento e motivo, histórico). Perfil `coordenador` apenas.

### Arquivos da fase 1 tocados (mesma lista fechada da integração, precedente D6; nada de motor, fórmulas, assinatura ou regulamento)

`sync-outbox.js` (dois tipos novos em `TIPOS_FASE2`), `sql/sync-central.sql` e `sql/sync-central-migracao-f2.sql` (CHECK com 11 tipos; 12 desde a decisão de TPO), `test/sync-fase2-tipos.test.js`. A migração do central **continua preparada e NÃO aplicada** (Supabase intocado).

### Banco

Schema `w9_fase2` v2 (`sql/fase2-postgres.sql`, manifesto `schema-fase2-postgres-v2.json`; hoje v3, ver `W9-FASE3-AUDITORIA-DA23173-CORRECOES.md`). Banco já em v1: `sql/fase2-postgres-migracao-v1-v2.sql` (só acrescenta; teste prova que v1 + migração tem o **mesmo** manifesto da instalação nova; o runtime v2 recusa banco v1). O `deploy/importar.sh` aplica a migração automaticamente em volume já importado.

## 4. Evidências (rodar)

* `cd sistema/fase2 && npm test`: inclui `test/reabertura.test.js` (fluxo completo, autorização, validações, quesito liberado, adulteração, assinatura individual com prova, repetição idempotente) e a regressão de todo o resto.
* `W9_PG_TEST_DISPOSABLE=1 … npm run test:postgres` (PostgreSQL 16 descartável): fluxo D3 por HTTP, gatilhos, imutabilidade com `42501`, migração v1 para v2 e transporte de **11** tipos ao central.
* `npm run test:navegador`: tela `/fase2/reabertura` em Chromium.

## 5. O que NÃO está pronto (declarado)

1. **Tela do avaliador para reassinar:** existe a tela de **reconfirmação** (`/fase2/reconfirmar`, seção 6). Ela reenvia os dados da ficha como estão. **Corrigir valores** (caso do fundamento "equívoco verificado em vídeo") ainda exige um formulário por quesito, que não existe; a API aceita dados novos.
2. **Leitura direta da fase 1.** `GET /api/planilhas` e `GET /api/planilhas/:id` continuam mostrando a ficha **original** como enviada e verificada (é o histórico preservado). Quem consumir só a fase 1 não vê a reabertura. Precisa de decisão se a fase 1 deve passar a ler a versão vigente.
3. **Classificação demonstrativa já gerada** antes da reabertura permanece como registro imutável; não é recalculada. A nova classificação usa a versão vigente.
4. **Quesito já liberado** não reabre por este fluxo (exigiria decisão da comissão sobre o efeito da liberação).
5. **Confirmação do avaliador por ação própria** (`confirmar_avaliador`) continua recusada: o único caminho é a reassinatura.

## 6. Tela do avaliador: reconfirmar ficha reaberta (`/fase2/reconfirmar`)

Aprovada pelo Will em 07/12/2026: o avaliador, já logado, reconfirma a ficha reaberta sem etapa extra além de conferir.

* Lista só as reaberturas do avaliador logado que aguardam reassinatura: mostra grupo, quesito, fundamento, motivo da coordenação, comentário do revisor, a nota anterior (que fica preservada e deixa de valer) e os itens, descritivos e parecer.
* O botão só habilita depois do "conferi os dados acima". Ao clicar, a tela envia a **mesma** ficha que ele já assinou (a versão IMEDIATAMENTE anterior à reabertura, lida de `GET /api/fase2/reaberturas/:id/ficha`; ver §9) para `POST /api/fase2/reaberturas/:id/enviar`, com o protocolo da fase 1: `preparar_assinatura`, depois o envio. A nota vem sempre calculada pelo servidor.
* Sem exigência de assinatura individual no evento: nenhum passo a mais (assinatura interna do servidor, como na fase 1). Com chave individual vinculada: o navegador assina o desafio com a chave deste aparelho (a mesma de `/assinatura-local.js`), sem pergunta adicional. Chave ausente neste aparelho: erro claro, "procure a coordenação".
* Identificador de envio reaproveitado em nova tentativa (idempotência); repetição devolve a versão gravada.
* **Não mexe na fase 1 nem na regra de assinatura.** Fase 2 só: `public/reconfirmar.{html,js}`, rotas estáticas, o `comum.js` passou a guardar o escopo local do login (usado só para achar a chave do aparelho).
* Testes: contrato HTTP (`reabertura.test.js`, dados lidos da fase 1 reenviados como estão, nota igual) e dois testes em Chromium (modo interno e modo individual com chave gerada no navegador e vinculada pela coordenação).

## 7. Rodada 1 de auditoria independente (SHA auditado 7c7d2d7): matriz de encerramento

Fase 1, motor, fórmulas, regulamentos e assinatura: sem nenhuma alteração nesta rodada. Sem merge, deploy nem migração remota.

| Achado | Correção | Regressão |
|---|---|---|
| P2-007-01 corrida no encaminhamento das rotas antigas | `previa`, `classificacoes-demo`, `comprovante` e `comprovantes/verificar` passam sempre pela fase 2; o corpo é lido antes e a versão vigente é escolhida dentro da transação da operação. Mantidos o 403 antes do corpo, a espera de escritor ocupado (1,5 s) e o 503 da fase 1. Sem a decisão prévia "tem reabertura?" | `reabertura.test.js`: requisições com corpo HTTP fragmentado em duas partes, com a reabertura confirmada entre as partes, para prévia, classificação e verificação de código. Falham no código anterior e passam agora |
| P2-007-02 migração interrompida | `importar.sh` verifica o estado completo: as duas tabelas da D3 e as permissões do runtime (SELECT/INSERT nas tabelas e USAGE nas sequências). Migra só se faltarem tabelas; reaplica as permissões (idempotentes) se faltarem. Estado parcial de tabelas é recusado | `importar.e2e.mjs`: roda o `importar.sh` real em PostgreSQL descartável, interrompe entre a migração e as permissões, reinicia, comprova a recuperação, os dados intactos e a ausência de UPDATE/DELETE. Falha com o script anterior |
| P3-007-03 teste de classificação | Corpo válido (etapa, categoria, apresentações): `estado: incompleta`, `ranking: null` e a pendência `reaberta`; depois da reassinatura, classificação 201 que referencia o hash da nova versão e não o da anterior | `reabertura.test.js`, fluxo completo |
| P3-007-04 smoke do deploy | `verificar-no-ar.mjs` exige HTTP 200 e corpo JSON nas rotas do coordenador e inclui `GET /api/fase2/reaberturas` com o formato esperado | `verificar-no-ar.test.js`: aprova com o servidor real e reprova quando o coordenador recebe 403 na rota da D3 |

O deploy já em execução não foi alterado nem reaplicado.

## 8. Rodada 2 de auditoria (SHA auditado e48c149): residual P2-007-01

| Achado | Correção | Regressão |
|---|---|---|
| P2-007-01 residual: o `catch` da primeira leitura de sessão devolvia `false` e a fase 1 assumia uma rota já reaberta | A leitura da sessão passou para dentro do `try` de `assumirRotaFase1`. Depois de reconhecida uma das quatro rotas a requisição nunca mais volta à fase 1: sessão inválida → 401; PostgreSQL indisponível → 503 (mensagem da fase 1); demais erros → 500 "Erro interno" | `reabertura.test.js`: falha injetada só na primeira leitura da sessão nas 4 rotas (status 500, nenhuma classificação gravada, e após a recuperação a resposta usa a versão vigente) e 401 para sessão ausente/inválida. Falham em e48c149 |
| Espera fixa de 120 ms nos testes de corpo fragmentado | Barreira determinística: o teste só segue quando `bytesRead` do socket do servidor alcança `bytesWritten` do cliente (cabeçalhos + 1ª parte do corpo recebidos) | os dois testes de corpo fragmentado |

Efeito colateral declarado: sem sessão, `POST /api/comprovantes/verificar` agora responde 401 antes de validar o formato do código (a fase 1 validava o código primeiro e respondia 400). Os três achados já encerrados, fase 1, motor, fórmulas, assinatura e schema não foram tocados.

## 9. Rodada 2 do PR #9 (SHA auditado 4d8e7d0): matriz de encerramento

Fase 1, motor, fórmulas, regulamentos, schema e protocolo criptográfico: sem alteração. A tela segue somente leitura (sem edição de valores) e sem etapa extra para o avaliador. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado | Correção | Regressão (falha no 4d8e7d0) |
|---|---|---|
| P1-009-01 reconfirmava versão antiga | Rota `GET /api/fase2/reaberturas/:id/ficha` (avaliador designado): revalida a cadeia inteira (original da fase 1, HMAC, hash, vínculo da chave, elo reabertura→versão) e só entrega a versão com exatamente `versao_anterior` e `hash_anterior` da reabertura; nunca devolve assinatura nem payload bruto. A tela guarda a ficha por `reabertura\|versão\|hash_anterior` e reenvia `hash_anterior`, que o servidor confere quando informado | `reabertura.test.js`: v1 → v2 (corrigida) → 2ª reabertura entrega v2; envio da original com `versao_anterior=2` recusado (409) e nada gravado; v3 preserva a nota da v2; ficha adulterada, reassinada, de outro avaliador, da coordenação e sem login. Chromium: 2º ciclo mostra a nota da v2 e grava v3 igual à v2 |
| P2-009-02 conferência parcial | Tabela com as mesmas linhas do comprovante da fase 1 (`linhasComprovante`: ocorrências, descontos, valorização, tradicionalidade, fiscalização de pilcha, instrumento/parte/compasso, descritivos, parecer), sem campos editáveis. Ficha ilegível bloqueia a assinatura | Chromium: tabela completa, A·/B·/C·Tradicionalidade, parecer, zero campos editáveis |
| P2-009-03 repetição idempotente lida como erro | `repeticao: true` em `preparar_assinatura` conclui com sucesso, antes de olhar o modo | Chromium (interno e individual): resposta perdida depois da gravação, reenvio com o mesmo identificador, uma só versão |
| P2-009-04 erro apagado | Erro guardado por reabertura, redesenhado a cada atualização até nova tentativa. Atualização atrasada ou concorrente com a assinatura é descartada | Chromium: chave ausente, chave incompatível, falha de comunicação e recusa do servidor continuam na tela após a atualização de 5 s; atualização durante a assinatura não derruba o estado (esta última também passa no 4d8e7d0: é guarda contra regressão) |
| P3-009-05 dança não identificada | Título com dança · grupo · quesito · versão | Chromium: duas danças reabertas do mesmo avaliador e quesito, com títulos distintos |

## 10. Rodada 3 do PR #9 (SHA auditado 7179f2a): matriz de encerramento

P3-009-05 segue encerrado. Fase 1, motor, fórmulas, regulamentos, schema e protocolo criptográfico: sem alteração. A tela segue somente leitura. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado residual | Correção | Regressão (falha no 7179f2a) |
|---|---|---|
| P2-009-02 ficha ilegível não bloqueava | `public/reconfirmar-ficha.js` (`prepararConferencia`, sem DOM): só é "ok" se todas as linhas e o parecer forem montados. Checkbox e botão dependem desse resultado; o manipulador da assinatura revalida e não envia nada se falhar | Node: os textos assinados dos sete quesitos aparecem na conferência; módulo ausente, exceção, linhas vazias ou inválidas nunca são "ok". Chromium: módulo carregado cuja `linhasComprovante()` lança: caixa e botão bloqueados, e mesmo forçando o clique nenhuma requisição é enviada |
| P2-009-03 recuperação interrompida | O envio possivelmente gravado fica pendente na tela. Quando a lista do servidor mostra a ficha reassinada, a tela repete `preparar_assinatura` com a mesma requisição: `repeticao: true` conclui a operação (nota e versão gravadas), apaga o erro e não grava de novo | Chromium (interna e individual): resposta perdida depois da gravação, sem novo clique, ≥ 2 atualizações: conclusão inequívoca, uma só versão |
| P2-009-04 respostas obsoletas com erro e falha de uma ficha | O `catch` descarta respostas de atualização superada. Cada ficha é lida isoladamente: a inválida mostra o erro no próprio cartão (sem botão) e as demais continuam | Chromium: duas reaberturas, uma com a versão anterior adulterada; atualização atrasada que termina com erro 500 durante a assinatura não altera "● sem conexão" nem a tela |
| P1-009-01 ressalva contratual | Envio com `modo: "reconfirmacao"` (usado pela tela) exige `hash_anterior`, versão e dados idênticos aos da versão anterior verificada (409/400 caso contrário). Sem `modo`, a correção legítima de valores pela API segue permitida. Nenhuma mudança no protocolo de assinatura | Node: sem hash 400, hash errado 409, dados diferentes 409, modo desconhecido 400, nada gravado; reconfirmação correta 200; correção sem `modo` 200 |

Limite declarado: a operação pendente vive na memória da página; se o avaliador recarregar a tela antes da atualização, a ficha aparece em "Já reassinadas" (versão gravada preservada, sem duplicação), sem a nota calculada.

## 11. Rodada 4 do PR #9 (SHA auditado f489277): matriz de encerramento

P2-009-02, P2-009-04 e P3-009-05 seguem encerrados. Fase 1, motor, fórmulas, regulamentos, schema e protocolo criptográfico: sem alteração. A tela segue somente leitura. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3. Nenhuma persistência após recarregar a página foi adicionada (limite declarado na seção 10).

| Achado residual | Correção | Regressão (falha no f489277) |
|---|---|---|
| P3-009-06 repetição idempotente ignorava o contrato | Em `reassinarFicha` (`src/reabertura.js`) a validação de `modo` e `hash_anterior` passou para antes do retorno idempotente: modo desconhecido 400, `reconfirmacao` sem hash 400, hash diferente do da reabertura 409. A repetição legítima (mesmo corpo e mesma requisição) segue devolvendo `repeticao: true`, sem gravar de novo | Node: após uma reconfirmação válida, repetir com a mesma requisição sem `hash_anterior` (400), com hash incorreto (409), com `modo: "outro"` (400) e com hash de tipo inválido (400); uma única versão no banco; a repetição legítima e a repetição com `preparar_assinatura` continuam 200 com `repeticao: true` |
| P2-009-03 falha de reconciliação invisível | `public/reconfirmar.js`: ficha que o servidor já mostra reassinada e cujo envio ainda está pendente deixa de ir para "Já reassinadas" e mostra um cartão `data-confirmacao-pendente` ("Confirmação pendente... não envie outra vez") com o motivo da falha (`data-erro-reabertura`). A recuperação automática continua a cada atualização; quando chega `repeticao: true`, aparecem versão e nota (`data-assinada`) e o aviso e o erro são removidos | Chromium: resposta do envio perdida e reconciliação também recusada (queda de comunicação): cartão de confirmação pendente com a mensagem, sem `data-assinada`, fora de "Já reassinadas", uma só versão; ao voltar a comunicação, `versão 2 · nota` aparece, o aviso some e continua uma só versão |

A contagem de testes passou de 81 para 82 (fase 2), de 12 para 12 (PG) e de 10 para 11 (Chromium da reconfirmação).

## 12. Rodada 5 do PR #9 (SHA auditado ae993e0): matriz de encerramento

Todos os achados anteriores seguem encerrados. Fase 1, motor, fórmulas, regulamentos, schema, hash da requisição e protocolo criptográfico: sem alteração. A tela segue somente leitura. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado residual | Correção | Regressão (falha no ae993e0) |
|---|---|---|
| P3-009-06 identidade dos dados na repetição | Em `reassinarFicha`, no retorno idempotente, quando o modo solicitado é `reconfirmacao` a versão gravada precisa ter os mesmos dados da versão anterior autenticada (`versaoAnteriorDaReabertura`); caso contrário 409. O hash da requisição não muda (continua sem `modo`). A repetição legítima da própria correção (sem `modo`) e a de uma reconfirmação verdadeira seguem 200 com `repeticao: true` | Node: correção gravada sem `modo` (nota 3,4), repetida com `modo: "reconfirmacao"` e hash anterior correto, com e sem `preparar_assinatura`: 409 (era 200); uma única versão; repetição legítima da correção: 200 |
