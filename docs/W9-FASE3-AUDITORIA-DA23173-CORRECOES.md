# Correções da auditoria do `main` `da23173`

Auditoria própria do sistema inteiro no commit `da23173468edd8868f20630548f9755d20f23f14`: 1 achado grave (P1), 4 moderados
(P2) e 8 leves (P3). O Will autorizou em 22/12/2026 corrigir o grave e os quatro moderados em um PR rascunho, sem merge nem
deploy. Os oito P3 continuam abertos.

O GPT auditou o commit `03a9957` no mesmo dia: 8,3, reprovado para merge, com o 05 aberto, um achado novo (P2-DA23-01) e ressalvas
no 02, 03, 04 e na migração. O que mudou por causa disso está na [segunda rodada](#segunda-rodada-reauditoria-do-gpt); as seções
abaixo já descrevem o comportamento atual.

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
registrada; ver "Voltar atrás" em `sistema/fase3/deploy/README.md`. O CHECK do central (`sync-central-migracao-f2.sql`) ganhou o tipo novo e continua
**preparado e não aplicado**.

**Testes.** `fase2/test/tempo.test.js`, `coordenacao.test.js`, `cliente.test.js`, `postgres.e2e.mjs` (migrações, reversão, regras
do banco), `importar.e2e.mjs`, `sync-central.e2e.mjs` e `navegador.e2e.mjs`.

## 05 (P2): um clique encerrava a apresentação sem volta

**Antes.** "Encerrar apresentação" valia no primeiro toque, e depois disso cancelar, reiniciar ou corrigir eram recusados.

**Agora.**

- Encerrar abre uma confirmação com o tempo do toque, e é esse tempo que vale, não o da confirmação nem o da chegada do pedido. A
  tela conta a partir do início e do relógio do servidor e devolve o tempo que mostrava (`tempoMs`). Voltar não para o cronômetro.
- Encerrar e cancelar levam o `ciclo` que a pessoa viu. Se outra tela encerrou e retomou nesse meio-tempo, o servidor recusa com 409
  `W9_FASE2_TEMPO_DESATUALIZADO` e a tela busca a situação atual.
- Com o grupo selecionado no mapa, a coordenação pode **corrigir o tempo**, **retomar o cronômetro** (encerrado antes da hora,
  conta desde o início original) ou **anular** (cronômetro do grupo errado). Sempre com motivo.
- Nada é apagado: o ciclo encerrado é cancelado e um novo ciclo registra o tempo certo; a auditoria guarda o tempo anterior. A
  decisão de TPO pertence ao encerramento antigo, então precisa ser tomada de novo. Sem tabela nem coluna nova.
- API: `encerrar` exige `ciclo` e `tempoMs`, e `cancelar` em curso exige `ciclo`; `acao` aceita `corrigir` (`segundos`) e `retomar`, e `cancelar` vale para apresentação encerrada; os três últimos exigem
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

**Conferido pelo próprio deploy.** O endereço que o Traefik da VPS informa ainda não foi observado (o site publicado não foi
testado). `fase3/deploy/conferir-proxy.mjs` responde isso no fim de cada publicação (ver a segunda rodada).

**Testes.** `fase1/test/limite-login.test.js`, `fase2/test/servidor-integrado.test.js`, `fase3/test/servidor.test.js` e `conferir-proxy.test.js`.

## 03 (P2): o sistema não voltava sozinho depois de queda do PostgreSQL

**Antes.** Perdida a conexão, o processo continuava no ar recusando tudo (500 ou 503) até alguém reiniciá-lo, mesmo com o banco
já de volta.

**Agora.**

- A perda da conexão é percebida na hora, mesmo sem ninguém usando. Os pedidos em curso recebem a resposta de erro, o processo
  sai com código 1 e o Docker (`restart: unless-stopped`, já configurado) ou o supervisor local sobe outro. Vale para os três
  pontos de entrada (`fase1/src/server.js`, `fase2/src/servidor-integrado.js`, `fase3/src/servidor.js`).
- A conexão perdida continua nunca sendo reaberta no mesmo processo, e nenhuma gravação é repetida: uma gravação sem resposta pode
  ou não ter sido feita, e quem gravava confere antes de reenviar. As sessões ficam no banco e continuam valendo.
- Enquanto o processo reinicia quem responde é o Traefik, com 404 ou 502 e sem JSON. As telas mostram "Servidor indisponível no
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
vigente naquele instante (`reconstruido: true`). É um cálculo, **não a prova do valor recebido**, e as telas dizem isso. Um grupo já aprovado com diferença continua aprovado e a diferença aparece na
conferência vigente.

**Banco.** Nenhuma mudança de schema.

**Testes.** `fase3/test/pagamento.test.js` (os sete da primeira rodada falham no `da23173`) e `navegador.e2e.mjs`.

## Segunda rodada: reauditoria do GPT

Cada ponto foi reproduzido no `03a9957` antes de mudar o código. Os oito P3 continuam fora.

### 05: confirmação antiga encerrava o ciclo retomado, e a rede entrava no tempo

**Causa.** O pedido de encerrar não dizia a qual ciclo se referia: com a caixa aberta numa tela, outra coordenação podia encerrar e
retomar, e a confirmação antiga encerrava o ciclo novo. O mesmo valia para cancelar. E o tempo era "agora no servidor menos o tempo
da confirmação", então a demora da rede entrava no tempo do grupo.

**Correção.** Encerrar e cancelar levam o `ciclo` visto, conferido dentro da transação. O tempo gravado é o que a tela mostrava no
toque, nunca maior que o decorrido no servidor. O pedido que chega mais de 60 s depois do toque (30 s de confirmação e 30 s de rede)
é recusado e o cronômetro continua. A auditoria guarda `tempoMs` e `recebidoAposMs`. Uma tela aberta desde antes da atualização recebe
"recarregue a página". A demora do painel até chegar à tela pode deixar o tempo mostrado um pouco menor que o real, nunca maior; vale
o que a pessoa viu, e "corrigir o tempo" continua disponível.

**Testes.** `fase2/test/tempo.test.js`, `coordenacao.test.js`, `rodada2.test.js`, `cliente.test.js`, `postgres.e2e.mjs` e `navegador.e2e.mjs` (duas telas
de verdade, e rede atrasada). Os novos falham no `03a9957`.

### P2-DA23-01: central sem a migração parava a fila

**Causa.** O central com o CHECK antigo recusa `f2_tpo_decidir` só na gravação. O sincronizador tratava como falha de rede e repetia
sem fim: tudo o que vinha depois ficava parado, sem aviso do motivo.

**Correção.** O sincronizador lê no próprio central quais tipos ele aceita. Na ativação, recusa antes de criar o cursor. Em
operação, avisa ao conectar, mesmo antes de o tipo novo aparecer; quando chega nele, para com estado próprio (`central_desatualizada`), sem quarentena e
sem gastar tentativas, e segue do mesmo ponto depois da migração. O que é anterior continua sendo enviado. A ordem está em
`W9-FASE2-FECHAMENTO-FASE1.md`: **central primeiro, servidor local depois**. A sincronização hoje é manual e nenhum deploy a liga; a migração do
central continua preparada e **não aplicada**.

**Testes.** `fase1/test/sync-falha-operacional.test.js`, `fase2/test/sync-central.e2e.mjs` (central com o CHECK antigo, fila parada e retomada) e
o ensaio do CLI com PostgreSQL 17 e TLS (`fase1/scripts/validar-cli-sync-tls.mjs`).

### 02: que endereço o Traefik entrega

Ensaio com o `compose.vps.yml` real e o Traefik 3.8.3 e 3.4.0, inclusive aceitando cabeçalhos de qualquer cliente
(`forwardedHeaders.insecure`): as falhas contaram por quem acessou, e o endereço inventado e o do proxy ficaram em zero. Na versão
`da23173` a mesma conferência dá `FALHA` (todos juntos). `conferir-proxy.mjs` repete a prova na VPS no fim de cada deploy.
**Testes.** `fase3/test/conferir-proxy.test.js` (duas formas certas, quatro configurações erradas e loopback).

### 03: queda real e reinício do Docker

Ensaio com o compose real: `docker restart` do banco, login de volta em 3,4 s; banco parado por 8 s, de volta em 16 s no total; `kill -9` no
PostgreSQL, 14,5 s; reinício do serviço Docker inteiro, 3,9 s. O app foi reerguido pelo Docker todas as vezes. O ensaio mostrou que, com
o container parado, o Traefik responde **404** e não 502, e a tela dizia "Falha 404". Agora toda resposta de erro sem JSON aparece como
"Servidor indisponível no momento". **Testes.** `fase2/test/navegador.e2e.mjs` (404 e 502).

### 04: valor calculado não é comprovante

Onde o valor de um pagamento antigo foi refeito, as telas dizem "Valor pago (calculado)", explicam que não é prova do valor recebido e
pedem para conferir o comprovante antes de cobrar diferença ou aprovar. A gestão mostra quanto do total é calculado, e o botão "Comprovante
conferido: gravar R$ X" registra o valor de verdade. A lista da gestão ganhou `reconstruido`. As regras de aprovação não mudaram.
**Testes.** `fase3/test/pagamento.test.js` e `navegador.e2e.mjs`.

### Migração v2 -> v3 e volta atrás

- `importar.sh` recusa migrar com o app conectado, antes do backup e de novo antes de mudar o schema.
- Com as três fases no banco, o backup é o oficial (dump, inventário e sha256), aceito pela restauração certificada.
- `dados-depois-do-backup.sh` lista o que se perderia ao voltar a um backup. O plano está em "Voltar atrás" no `sistema/fase3/deploy/README.md`.

Ensaio completo com dados: migração, volta sem decisão de TPO (nada perdido), nova migração, volta recusada com decisão, lista do que
se perderia (7 tabelas) e restauração certificada do backup num banco novo com as ferramentas da versão anterior (12/12), sem tocar no banco em uso.
Depois, a versão anterior no ar sobre o banco restaurado (15/15) e a versão nova publicada de novo sobre ele (16/16, com a conferência do proxy).
**Testes.** `fase2/test/importar.e2e.mjs` e `fase3/test/importar-fase3.e2e.mjs`.

### Limpeza dos testes de navegador

Os testes do Chromium da fase 2 às vezes não terminavam: a tela 09 reconecta 1 s depois de cair e abria um fluxo novo no servidor do
teste que já estava fechando. `fecharServidor`, em `fase2/test/apoio.js`, corta o que restar depois de 1 s. Só o ambiente de teste
mudou. Em operação nada espera por esses fluxos: na queda do banco o processo sai em no máximo 3 s (`fase1/src/queda-banco.js`), e o
servidor que tem a tela 09 não usa esse fechamento para desligar.

### O que só a VPS responde

1. A saída de `conferir-proxy.mjs` com o Traefik real (o deploy mostra).
2. Uma queda do banco e um reinício do Docker no servidor de verdade, em horário combinado.
3. A janela da publicação, porque o sistema fica fora do ar durante a migração.

---

`docs/ESPECIFICACAO.md` ainda diz "Desconto de tempo (TPO) automático pelo cronômetro": vale a regra acima.
