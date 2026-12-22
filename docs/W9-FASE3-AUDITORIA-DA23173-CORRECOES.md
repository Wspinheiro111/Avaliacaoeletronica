# Correções da auditoria do `main` `da23173`

Auditoria própria do sistema inteiro no commit `da23173468edd8868f20630548f9755d20f23f14`: 1 achado grave (P1), 4 moderados
(P2) e 8 leves (P3). O Will autorizou em 22/12/2026 corrigir o grave e os quatro moderados em um PR rascunho, sem merge nem
deploy. Os oito P3 continuam abertos.

No mesmo dia o Will fixou a regra: **"o sistema nunca deve retirar pontos, apenas sugerir"**. O levantamento do código achou um
único lugar em que o sistema descontava sozinho: o TPO da tela 09. Os demais descontos são lançados por uma pessoa (avaliador
na ficha, coordenação na prévia) e não mudaram, como também não mudaram as regras de cálculo do regulamento no motor protegido.

## 01 (P1): TPO errado para danças de 25 minutos e descontado sem decisão humana

**Antes.** O limite era sempre o tempo do evento (20 min). Um grupo com Pau de Fitas, Anu, Meia-canha, Roseira ou Valsa da mão
trocada, que tem 25 min (Regulamento ENART 2026, art. 25, parágrafo único), perdia até 5 pontos dançando dentro do tempo. E o
desconto entrava na classificação ao encerrar o cronômetro, sem ninguém confirmar.

**Agora.**

- O limite é por apresentação: 25 min quando o manifesto tem uma das cinco danças, senão o tempo do evento (`src/tempo.js`). A
  tela 16 permite outro valor para rodeios com regra própria (`regras.tempoEspecialMinutos`); vazio vale 25, ou o tempo do evento se for maior. Configurações
  existentes continuam com o mesmo conteúdo e o mesmo hash.
- O cronômetro só sugere. A tela 09 mostra "TPO sugerido" com o tempo medido e o limite, e a coordenação **confirma** ou
  **afasta** (afastar e mudar de decisão exigem motivo). Sem confirmação o desconto na classificação é zero e a etapa `tpo` fica
  pendente. O valor é sempre o da regra (`descontoTempo()` da fase 1), nunca digitado.
- Cada decisão é um registro imutável em `f2_tpo_decisao`, preso ao encerramento que a pessoa viu, com tempo, limite, valor,
  motivo e autor; corrigir o cronômetro invalida a decisão. O pedido leva o que estava na tela: se o tempo ou a decisão mudou, o
  servidor recusa com 409 `W9_FASE2_TEMPO_DESATUALIZADO`. Auditoria `f2_tpo_decidir`, incluída no outbox de sincronização.
- API: `POST /api/fase2/tablado/:id/tpo`. No painel, `tablado.tpo` (número) virou `tablado.tpoSugerido`, e `tablado.tpo` é a
  situação da decisão; a classificação ganhou `tpoSituacao` e `tpoSugerido`.

**Banco.** Schema `w9_fase2` **v3**: uma tabela, uma função, quatro gatilhos e um índice novos, nada alterado. O servidor novo
recusa o banco v2 e o servidor anterior recusa o v3. `deploy/importar.sh` faz backup, migra e confere as permissões, e se
recupera de interrupção em qualquer ponto. **Volta atrás:** `sql/fase2-postgres-v3-reverter.sql`, recusado se houver decisão
registrada; nesse caso, só com o backup. O CHECK do central (`sync-central-migracao-f2.sql`) ganhou o tipo novo e continua
**preparado e não aplicado**.

**Testes.** `fase2/test/tempo.test.js`, `coordenacao.test.js`, `cliente.test.js`, `postgres.e2e.mjs` (migrações, reversão, regras
do banco), `importar.e2e.mjs`, `sync-central.e2e.mjs` e `navegador.e2e.mjs`.

## 05 (P2): um clique encerrava a apresentação sem volta

**Antes.** "Encerrar apresentação" valia no primeiro toque, e depois disso cancelar, reiniciar ou corrigir eram recusados.

**Agora.**

- Encerrar abre uma confirmação com o tempo do toque, e é esse tempo que vale, não o da confirmação. O navegador manda só
  quantos milissegundos se passaram (`confirmadoAposMs`, até 30 s); o relógio continua sendo o do servidor. Voltar não para o
  cronômetro.
- Com o grupo selecionado no mapa, a coordenação pode **corrigir o tempo**, **retomar o cronômetro** (encerrado antes da hora,
  conta desde o início original) ou **anular** (cronômetro do grupo errado). Sempre com motivo.
- Nada é apagado: o ciclo encerrado é cancelado e um novo ciclo registra o tempo certo; a auditoria guarda o tempo anterior. A
  decisão de TPO pertence ao encerramento antigo, então precisa ser tomada de novo. Sem tabela nem coluna nova.
- API: `acao` aceita `corrigir` (`segundos`) e `retomar`, e `cancelar` vale para apresentação encerrada; os três exigem
  `justificativa` e o `encerramento` visto (409 `W9_FASE2_TEMPO_DESATUALIZADO` se mudou).

**Diferença da recomendação do relatório.** O segundo responsável não foi criado: muitos eventos têm uma só conta de
coordenação e a correção não tira pontos por si (o TPO volta a depender de confirmação).

**Testes.** `fase2/test/tempo.test.js`, `postgres.e2e.mjs` e `navegador.e2e.mjs`.

## 02 (P2): 30 logins em 10 minutos bloqueavam a entrada de todos

**Antes.** O login contava toda tentativa, certa ou errada, por endereço da conexão. Atrás do Traefik todas as conexões vêm da
própria máquina, então o limite de 30 era do evento inteiro.

**Agora.**

- Só falha conta. A tentativa é registrada antes de conferir o PIN, para pedidos simultâneos não passarem do limite, e devolvida
  ao endereço quando o login dá certo. Um login certo não apaga as falhas anteriores do endereço.
- Insistir numa conta já travada não confere PIN e também não gasta o limite do endereço.
- Limite por endereço: 100 falhas em 10 minutos, porque a rede do evento costuma sair por um endereço só. O limite por conta
  continua em 5 falhas (o achado 07, P3, continua aberto).
- Com `W9_PROXY_CONFIAVEL=1` o endereço é a última entrada de `X-Forwarded-For`, a que o proxy escreve. O cabeçalho só vale em
  conexão vinda da própria máquina, e a opção é recusada se o servidor escutar fora de loopback. Os dois `compose.vps.yml` ligam
  a opção; sem ela nada muda. IPv6 conta pelo prefixo /64.

**A conferir no deploy.** O endereço que o Traefik da VPS informa não foi observado (o site publicado não foi testado). Se houver
outro proxy ou CDN na frente, o endereço será o dele, e o efeito é só um limite compartilhado de falhas, nunca de logins certos.

**Testes.** `fase1/test/limite-login.test.js`, `fase2/test/servidor-integrado.test.js` e `fase3/test/servidor.test.js`.

## 03 (P2): o sistema não voltava sozinho depois de queda do PostgreSQL

**Antes.** Perdida a conexão, o processo continuava no ar recusando tudo (500 ou 503) até alguém reiniciá-lo, mesmo com o banco
já de volta.

**Agora.**

- A perda da conexão é percebida na hora, mesmo sem ninguém usando. Os pedidos em curso recebem a resposta de erro, o processo
  sai com código 1 e o Docker (`restart: unless-stopped`, já configurado) ou o supervisor local sobe outro. Vale para os três
  pontos de entrada (`fase1/src/server.js`, `fase2/src/servidor-integrado.js`, `fase3/src/servidor.js`).
- A conexão perdida continua nunca sendo reaberta no mesmo processo, e nenhuma gravação é repetida: uma gravação sem resposta pode
  ou não ter sido feita, e quem gravava confere antes de reenviar. As sessões ficam no banco e continuam valendo.
- Enquanto o processo reinicia quem responde é o Traefik, com uma página em vez de JSON. As telas mostram "Servidor indisponível no
  momento" no lugar de um erro técnico. A regra da fase 1 não mudou: resposta HTTP, mesmo de erro, não abre a cópia offline.

**Ensaio local** com o cluster PostgreSQL 16 parado por 7 s: o processo saiu 0,1 s depois da parada e o login voltou a
funcionar 0,7 s depois de o banco voltar. No Docker o intervalo entre tentativas cresce até cerca de 1 minuto em quedas longas.

**Diferença da recomendação do relatório.** A verificação de saúde no compose não foi criada: o Docker não reinicia um container
só por estar "unhealthy", e o Traefik deixa de encaminhar para ele. Quem cobre o caso é o aviso de perda e o prazo de 6,5 s por
operação, que também encerra o processo quando o banco trava sem cair.

**Testes.** `fase1/test/queda-banco.test.js`; queda de conexão real nos dois `postgres.e2e.mjs` (ensaio em
`fase2/test/queda-pg.js`: sem uso e no meio de uma gravação); `fase2/test/navegador.e2e.mjs`.

## 04 (P2): valor pago não era gravado e mudava com a taxa

**Antes.** Confirmar o pagamento guardava só a situação "pago". Os totais eram recalculados pela taxa do dia: um grupo que pagou
R$ 380,00 passava a constar com R$ 620,00 quando a tabela mudava. E quem pagou por 4 dançarinos, foi devolvido e voltou com 8
(taxa de R$ 460,00) era aprovado sem ninguém ver que faltavam R$ 80,00.

**Agora.**

- Confirmar grava o valor em centavos, a taxa que o formou, o valor anterior e a versão da configuração, no registro
  `pagamento` do `f3_historico` (que só aceita inclusão). "Valor pago" nos totais e nas telas é sempre esse valor.
- Se a taxa devida ficar maior que o valor pago (grupo cresceu ou tabela subiu), o item "Pagamento" da conferência vira
  **pendência** com a conta ("pago R$ 380,00 de R$ 460,00, falta R$ 80,00"). A entidade ainda pode enviar; a organização só aprova
  depois de **confirmar a diferença** ou isentar. As telas 17 e 18 mostram o valor pago e o que falta.
- Se a taxa ficar menor, a tela mostra quanto foi pago a mais e nada bloqueia. O sistema não calcula devolução.
- **Inscrição aprovada não muda.** Ela fica com a taxa da configuração com que foi aprovada, então mudar a tabela depois não gera
  cobrança nova.
- A tela manda o valor que a pessoa viu ao confirmar. Se a taxa mudou nesse meio-tempo, o servidor recusa com 409
  `W9_FASE3_CONFLITO` e a tela recarrega com o valor novo.
- API: `POST /api/fase3/inscricoes/:id/pagamento` exige `valor` (centavos) com `confirmado` e só nele; a inscrição ganhou `quitacao`
  (`devido`, `pago`, `falta`, `aMais`, `confirmado_em`, `reconstruido`) e a lista da gestão ganhou `pago` e `falta`.

**Pagamentos já confirmados.** Os registros antigos não têm o valor. Ele é refeito pelo que valia na hora da confirmação, com
dados que também só aceitam inclusão: o número de dançarinos do último rascunho salvo antes dela e a versão da configuração
vigente naquele instante (`reconstruido: true`). Um grupo já aprovado com diferença continua aprovado e a diferença aparece na
conferência vigente.

**Banco.** Nenhuma mudança de schema.

**Testes.** `fase3/test/pagamento.test.js` (os sete falham no `da23173`) e `navegador.e2e.mjs`.

---

`docs/ESPECIFICACAO.md` ainda diz "Desconto de tempo (TPO) automático pelo cronômetro": vale a regra acima.
