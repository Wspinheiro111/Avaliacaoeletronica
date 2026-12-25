# Correções da auditoria do `main` `da23173`

Auditoria própria do sistema inteiro no commit `da23173468edd8868f20630548f9755d20f23f14`: 1 achado grave (P1), 4 moderados
(P2) e 8 leves (P3). O Will autorizou em 22/12/2026 corrigir o grave e os quatro moderados em um PR rascunho, sem merge nem
deploy. Os oito P3 ficaram para depois e estão em [achados leves](W9-FASE3-AUDITORIA-DA23173-ACHADOS-LEVES.md).

O GPT auditou o commit `03a9957` no mesmo dia: 8,3, reprovado para merge, com o 05 aberto, um achado novo (P2-DA23-01) e ressalvas
no 02, 03, 04 e na migração. O que mudou por causa disso está na [segunda rodada](#segunda-rodada-reauditoria-do-gpt). Em 24/12 ele
auditou o `601045f`: 9,0, reprovado para merge, com o 05 e o P2-DA23-01 parcialmente resolvidos e um achado novo (P3-DA23-02); ver a
[terceira rodada](#terceira-rodada-reauditoria-do-601045f). No mesmo dia, o `ae9fc7e`: 9,3 (provisória), reprovado para merge, com um
caso do 05 e um do P3-DA23-02 ainda abertos e um achado novo (P3-DA23-03); ver a [quarta rodada](#quarta-rodada-reauditoria-do-ae9fc7e).
As seções de cada achado já descrevem o comportamento atual.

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
- O toque também avisa o servidor na hora. O tempo só sai conferido se esse aviso chegou antes da confirmação e até 3 s depois do tempo
  informado, e se a confirmação veio no prazo da tela. Faltando uma dessas coisas ele vale do mesmo jeito, mas fica marcado como **não
  conferido** no mapa, no TPO e na auditoria (ver a terceira e a quarta rodadas).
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
  mudou depois, no achado 07 (ver [achados leves](W9-FASE3-AUDITORIA-DA23173-ACHADOS-LEVES.md)).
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

**Correção** (a leitura do central mudou na terceira rodada). O sincronizador lê no próprio central quais tipos ele aceita. Na ativação, recusa antes de criar o cursor. Em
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

- `importar.sh` recusa migrar com o app no ar, antes do backup e de novo antes de mudar o schema (na segunda rodada ele só via o app
  conectado ao banco; ver a terceira).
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

## Terceira rodada: reauditoria do 601045f

Os três pontos do GPT, e um quarto achado por nós no ensaio com o Docker. Os oito P3 da auditoria original continuam fora.

### 05: até onde o servidor consegue conferir o tempo

**O ponto.** O tempo gravado era o informado pelo aparelho, limitado só pelo teto e por 60 s de folga. Um aparelho com erro ou
adulterado podia informar um tempo até 60 s menor, e isso não aparecia em lugar nenhum.

**Correção.** Ao tocar em "Encerrar", antes da confirmação, a tela 09 manda um aviso curto com o ciclo e o tempo mostrado
(`acao: 'tocar'`). O servidor anota quando ele chegou. Na confirmação:

- o tempo gravado continua sendo o do toque e nunca passa da hora em que o aviso chegou ao servidor;
- se a diferença entre os dois for de até 3 s, o tempo está **conferido**;
- se for maior, se o aviso não chegou ou se a confirmação demorou mais do que a tela permite (30 s, com 3 s de folga), o tempo vale do
  mesmo jeito, com a ressalva "não conferido pelo servidor" no registro do
  encerramento, no mapa, no cartão do TPO e na auditoria (`toqueAposMs`, `conferido`). O coordenador confere e, se for o caso, corrige;
- quem corrige com o mesmo tempo assume esse tempo com motivo, e a ressalva sai.

No `ae9fc7e` o código falhava num caso: aviso que não chegou, com a confirmação em até 3 s, saía conferido. Corrigido na quarta rodada.

**A rede não prejudica o grupo.** Uma rede lenta nunca aumenta o tempo nem impede encerrar: só gera a ressalva. E o tempo sozinho não
tira ponto; o TPO continua sendo sugestão que a coordenação confirma ou afasta.

**Limitação registrada.** Só o aparelho sabe o instante do toque. O servidor sabe quando o aviso chegou, e essa chegada é a melhor prova
que existe de fora. "Conferido" prova quando o toque aconteceu, não que o grupo terminou ali. Sobram dois casos sem ressalva:

- um aparelho adulterado pode informar até 3 s a menos. Baixar esse limite marcaria redes comuns de evento (`CONFERIDO_MAX_MS`, em
  `fase2/src/coordenacao.js`);
- quem toca antes do fim e confirma em até 33 s (30 s da tela e 3 s de folga) grava o tempo do toque, em qualquer aparelho, porque é assim
  que a tela funciona. A auditoria guarda quanto a confirmação demorou (`recebidoAposMs`).

O aviso fica em memória: se o servidor reiniciar entre o toque e a confirmação, o tempo sai com ressalva, não errado.

**Testes.** `fase2/test/tempo.test.js` (quatro novos), `cliente.test.js` e `navegador.e2e.mjs` (aviso que chega, atrasa e se perde).

### P2-DA23-01: contrato da restrição do central, e não só os nomes

**O ponto.** A conferência procurava os nomes dos tipos no texto da regra (CHECK). O nome pode estar lá e a regra recusar mesmo assim:
negada, somada a outra condição ou barrada por uma regra a mais. Reproduzimos no `601045f`: nos quatro casos ele dizia "nada falta".

**Correção.** `fase1/src/sync-contrato-central.js` tem o contrato explícito: as nove regras de `w9_sync.evento`, com o texto exato que o
PostgreSQL 16 e 17 devolvem, e a lista de tipos num formato fechado. Regra faltando, a mais, alterada ou não validada: o central está
**fora do contrato**. O sincronizador recusa ativar, e em operação para antes de gravar com o estado `central_fora_do_contrato` e o nome
das regras diferentes, sem quarentena e sem perder a fila. Se só faltam tipos numa lista correta, continua sendo
`central_desatualizada`, com a ordem "central primeiro". Corrigido o central, segue do mesmo ponto.

Quem mudar o CHECK do central de propósito precisa mudar o contrato junto; o teste com a migração real acusa.

**Testes.** `fase1/test/sync-falha-operacional.test.js`, `fase2/test/sync-central.e2e.mjs` (regra negada, `NOT IN`, condição a mais, não
validada, regra a mais, duas listas, regra faltando e a fila real), `migracao-central.e2e.mjs` e, no PostgreSQL 17 com TLS,
`fase1/scripts/validar-cli-sync-tls.mjs`. A migração do central continua **não aplicada** e a sincronização, desligada.

### P3-DA23-02: troca dos nomes dos bancos na volta atrás

**O ponto.** O passo B.5 mandava dois `ALTER DATABASE` seguidos. Se o primeiro valesse e o segundo não, o sistema ficava sem banco e o
operador, sem instrução. Também não pedia para conferir quem estava conectado.

**Correção.** `fase3/deploy/trocar-banco.sh`:

- faz as duas mudanças numa **transação só**: ou valem as duas, ou nenhuma. O PostgreSQL 16 permite, e o teste derruba a segunda depois
  de a primeira dar certo;
- recusa com o sistema no ar ou com alguém conectado, e diz quem é. Não derruba ninguém;
- `--situacao` só mostra: bancos, versão de cada um, conexões e o próximo passo;
- reconhece uma troca feita à mão que parou no meio, e completa ou volta;
- `--desfazer` volta aos nomes de antes. Funciona também depois de publicada a versão anterior;
- lê o resultado no banco. Se a conexão cair no meio, diz que não sabe (código 2) em vez de supor.

O README ("Trocar os nomes dos bancos") traz os comandos prontos e uma tabela "o que aparece, o que significa, o que fazer". Nesta rodada
o script ainda aceitava qualquer banco com os três schemas, e o README ainda ensinava a trocar os nomes à mão: as duas coisas mudaram na
quarta.

**Testes.** `fase3/test/trocar-banco.e2e.mjs`. Sem a transação, o da segunda mudança que falha reprova.

### Achado nosso: app no ar e sem uso não aparecia como conectado

O ensaio com o compose real mostrou que a guarda que pusemos em `importar.sh` na segunda rodada tinha um furo: o app fecha a conexão com
o PostgreSQL depois de 10 s sem uso e continua atendendo. Nesse estado o script do `601045f` fez o backup e migrou com o sistema no ar.
Numa publicação normal isso não acontece, porque o Compose para o app antes; mas a guarda existe para quando algo sai do normal.

**Correção.** `fase2/deploy/app-no-ar.sh` olha também a porta do app (a de `runtime.env`) na lista de portas da máquina, sem conectar em
nada. `importar.sh` e `trocar-banco.sh` recusam se ela estiver aberta **ou se não der para saber**. **Testes.** `fase2/test/importar.e2e.mjs`
e `trocar-banco.e2e.mjs`.

### Ensaio com o Docker

Com o `compose.vps.yml` real e as imagens oficiais: versão anterior no ar; migração recusada com o app sem uso; publicação da versão nova
com o app antigo no ar (o Compose parou antes; 15/15); backup restaurado (12/12); troca recusada com o sistema no ar e com uma consulta
aberta; troca feita; versão anterior publicada sobre o banco restaurado (15/15); troca desfeita com ela publicada; troca parada no meio,
desfeita; versão nova de volta (15/15). A conferência pelo endereço público não fez parte deste ensaio (foi feita na segunda rodada).

## Quarta rodada: reauditoria do ae9fc7e

Dois pontos do GPT que ainda estavam abertos, um achado novo dele e um nosso, no ensaio com o Docker. O P2-DA23-01 ficou encerrado na
análise dele. Os oito P3 da auditoria original continuam fora.

### 05: sem o aviso do toque o tempo nunca sai conferido

**O ponto.** Quando o aviso do toque não chegava, o servidor usava no lugar dele a chegada da própria confirmação. Quem confirmava em até
3 s gravava o tempo como conferido sem nada que o provasse.

**Correção.** Para sair conferido são precisas as três coisas:

1. o aviso daquele toque chegou antes da confirmação: mesma pessoa, mesmo ciclo e mesmo tempo;
2. ele chegou até 3 s depois do tempo informado;
3. a confirmação veio no prazo da tela (30 s, com 3 s de folga).

Faltando uma, por mais rápida que seja a confirmação, o tempo vale do mesmo jeito, com a ressalva. Nada é descontado do grupo nem
impedido: a coordenação confere e, se for o caso, corrige.

**Quem confirma rápido numa rede lenta não é prejudicado.** Se a pessoa confirma antes de o aviso ser respondido, a tela espera por ele até
4 s depois do toque, para a confirmação não passar na frente. A espera não entra no tempo do grupo, e quem volta enquanto ela dura não
encerra.

**Testes.** `fase2/test/tempo.test.js` (dois novos: sem aviso, de 0 a 3.001 ms; aviso com outro tempo, de outra pessoa, de outro toque, de
outro ciclo; servidor reiniciado; e os mesmos atrasos com o aviso certo) e `navegador.e2e.mjs` (um novo: aviso lento, perdido e sem
resposta, e voltar durante a espera). Os três falham no `ae9fc7e`.

### P3-DA23-02: só entra em operação um banco de origem provada

**O ponto.** A troca conferia que o banco tinha os três schemas. Isso não prova que ele é do evento certo, do backup escolhido ou de uma
restauração conferida. Reproduzimos no `ae9fc7e`, e ele aceitou os quatro: banco de outro evento com o mesmo código e o mesmo nome, banco
que ninguém restaurou, banco restaurado de um backup mais antigo que o escolhido e banco gravado depois de restaurado.

**Correção.** A restauração e a troca passaram a ser ligadas por um certificado:

- `restaurar-backup.sh`, quando termina de conferir tudo, grava no próprio banco (comentário do banco) de qual backup ele veio, o sha256
  do dump e do inventário, a versão que o conferiu e a hora. É o último passo: qualquer falha antes deixa o banco sem certificado. O
  comentário acompanha o banco quando o nome muda e não passa para uma cópia;
- `trocar-banco.sh` exige `--backup w9-<UTC>`, o backup escolhido, e só troca se o banco restaurado tiver o certificado desse backup, com
  o dump e o inventário ainda conferindo com o manifesto; se tiver os mesmos eventos do banco em operação; e se continuar igual ao backup;
- o evento é comparado pelo código dele, pelo do regulamento e pelos das danças, sorteados quando o evento é criado. Dois eventos com o
  mesmo código e o mesmo nome não se confundem;
- "igual ao backup" é conferido na hora, com o sistema já parado: linhas e md5 de cada tabela e os gatilhos são refeitos e comparados com
  o inventário do certificado;
- `--desfazer` só devolve à operação o banco que a troca guardou, reconhecido pelo identificador interno (oid) e não pelo nome;
- há duas exceções, sempre por extenso e gravadas no registro da troca: `--evento` (servidor novo, em que não há com o que comparar) e
  `--decisao` (restauração emergencial, sem o manifesto ou sem o inventário).

`--situacao` diz antes se a troca vai aceitar o banco e, se não, por quê. O caminho à mão (`ALTER DATABASE ... RENAME`) saiu do README,
porque nele nada disso é conferido. Para voltar a uma versão anterior, `restaurar-backup.sh` ganhou `--sistema <pasta>`: as permissões, o
inventário e o runtime da conferência passam a ser os da versão que vai usar o banco.

**Limites.** O certificado evita engano, não fraude: o administrador do banco consegue escrever um comentário à mão, e por isso a troca
confere também os arquivos do backup e o conteúdo. O inventário cobre dados e gatilhos; função ou permissão mudada à mão depois da
restauração não aparece nele, e quem recusa nesse caso é o servidor, que confere o manifesto do schema ao subir. Entre a conferência do
conteúdo e a troca passa um instante, com o sistema parado e ninguém conectado.

**Testes.** `fase3/test/trocar-banco.e2e.mjs` (doze) e dois novos em `restauracao.e2e.mjs`, um deles com a corrente inteira: backup,
restauração, troca, uso e volta. O teste do procedimento à mão saiu junto com o procedimento; nenhum outro foi retirado, pulado ou
afrouxado.

### P3-DA23-03: o comando de volta escolhia o script pela data do arquivo

**O ponto.** O README mandava rodar o `trocar-banco.sh` mais recente do servidor. Se outra versão tivesse sido baixada depois, seria o dela.

**Correção.** O operador informa o SHA da versão publicada (`REV`) e o da anterior (`ANTERIOR`). O comando `w9` do README roda os scripts só
dessa pasta, e em duas camadas: o README traz o sha256 de `volta.sh`, e `volta.sh` traz o dos cinco scripts que podem ser rodados e dos sete
arquivos que eles usam. Tudo é conferido a cada comando, antes de rodar qualquer coisa. SHA errado, versão sem estes scripts, arquivo
diferente ou faltando: recusa e não executa nada. Os outros passos da volta (backup, lista do que se perderia, reversão e restauração),
que o README citava sem dizer de qual versão rodar, ganharam o comando pronto pelo mesmo `w9`.

**Testes.** `fase3/test/volta.test.js` (cinco), que cola o bloco do README como está escrito. Com uma versão mais nova no servidor, o comando
antigo roda o script dela e o novo continua na escolhida. Quem mudar um dos scripts sem refazer os sha256 é avisado pelo teste.

### Achado nosso: a reversão do schema rodava com o sistema no ar

O passo A.2 da volta remove a tabela das decisões de TPO. Do banco não dá para saber se o app está no ar, porque sem uso ele fecha a
conexão. No ensaio, com o app esquecido no ar, a reversão valeu e o painel da tela 09 passou a responder 500 (`42P01`) até publicar a versão
anterior. Nenhum dado se perdeu, porque a reversão recusa se houver decisão.

**Correção.** `volta.sh` recusa a reversão com o sistema no ar, ou se não der para saber se ele parou, com a mesma conferência de porta da
terceira rodada. **Testes.** `fase3/test/volta.test.js`.

### Os testes pegam a falha?

Desligamos uma conferência por vez, numa cópia do código, e rodamos os testes: foram 50, e os testes perceberam as 50. A lista está no
pacote da auditoria.

### Ensaio com o Docker

Com o `compose.vps.yml` real e as imagens oficiais, colando os comandos do README: versão anterior no ar, publicação da nova, os dois
caminhos da volta e as recusas. Foram 43 passos, cada um comparado com o código de saída e o texto esperados, e todos deram o esperado. O
último põe de lado uma pasta de versão mexida e baixa a mesma versão de novo do GitHub. Foi nesta máquina, sem o endereço público; na VPS
ainda não.

### Refazer os testes em partes curtas

Na rodada anterior a reprodução não terminou no tempo do ambiente do GPT, que também não tinha o PostgreSQL. O pacote agora traz
`node reproduzir.mjs`, que divide as suítes em 78 partes curtas, guarda o resultado de cada uma, continua de onde parou e leva o
PostgreSQL 16 junto. Cada parte só vale com saída 0 e com a quantidade exata de testes. O que o ambiente não permite rodar aparece como
"não roda", nunca como aprovado. O pacote traz o placar dos três ambientes em que rodamos: esta máquina; um sandbox sem internet e sem
PostgreSQL; e um container com uma CPU em que tudo é encerrado entre uma chamada e outra.

## O que só a VPS responde

1. A saída de `conferir-proxy.mjs` com o Traefik real (o deploy mostra).
2. Uma queda do banco e um reinício do Docker no servidor de verdade, em horário combinado.
3. A janela da publicação, porque o sistema fica fora do ar durante a migração.
4. O backup oficial copiado para fora do servidor.
5. O bloco "Preparar os comandos" do README e `w9 trocar-banco.sh --situacao w9_demo_volta` rodados uma vez lá, antes de precisar: só leem,
   e provam que o caminho funciona naquela máquina.

---

`docs/ESPECIFICACAO.md` ainda diz "Desconto de tempo (TPO) automático pelo cronômetro": vale a regra acima.
