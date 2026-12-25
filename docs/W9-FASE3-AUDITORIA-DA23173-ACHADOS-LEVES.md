# Achados leves da auditoria do `main` `da23173`

Os oito achados leves (P3, 06 a 13) da auditoria do commit `da23173468edd8868f20630548f9755d20f23f14` e a ressalva que o GPT deixou na
quarta rodada (P3-DA23-04). O Will autorizou em 24/12/2026 corrigir todos. As três ressalvas do parecer deste trabalho (P3-DA23-05 a 07)
e a do parecer seguinte (08) vieram depois e têm uma seção própria. O achado grave e os quatro moderados estão em
[W9-FASE3-AUDITORIA-DA23173-CORRECOES.md](W9-FASE3-AUDITORIA-DA23173-CORRECOES.md) e já fazem parte do `main` `8f9b0bd`, que é a base
deste trabalho.

**Não mudaram:** o motor de cálculo protegido (`fase1/src/calculo.js`), os três schemas do banco, as permissões e o formato da ficha
assinada. Nenhuma ficha já assinada muda de nota. A regra do Will, "o sistema nunca deve retirar pontos, apenas sugerir", vale também
aqui: nenhuma destas correções desconta ou troca um valor sozinha.

| Nº | O que muda para quem usa |
| --- | --- |
| 06 | Gravar na coordenação ou na revisão com o banco ocupado espera a vez; se não der, a tela pede para tentar de novo |
| 07 | Quem erra o PIN de outra pessoa não trava mais a conta dela |
| 08 | "35 CTG" colado sem numeração é lido como nome |
| 09 | Trocar duas posições avisa quando grupos da mesma região ficam em sequência |
| 10 | Conflito na inscrição não prende mais a tela nem apaga o que foi digitado |
| 11 | A mensagem à entidade não some mais ao confirmar o pagamento |
| 12 | Com desconto de má disposição, a valorização da Harmonia vai até 0,015 |
| 13 | O desconto da pilcha é digitado, de 0,001 a 2,000 |

## 06: a fase 2 respondia "Erro interno" com o banco ocupado

**Antes.** No PostgreSQL só uma conexão grava por vez. Com outra gravação em andamento, as oito rotas de gravação da fase 2
(configuração do rodeio, revisão, reabertura, cronômetro e TPO) respondiam 500 "Erro interno" em 9 ms, como se fosse defeito.

**Agora.**

- A fase 2 espera a vez por até 1,5 s, como as fases 1 e 3. Se o banco continuar ocupado, responde 503 `W9_FASE2_BANCO_OCUPADO` ("nada
  foi gravado, tente de novo em instantes") com `Retry-After: 2`.
- Com o banco fora do ar a resposta também passou de 500 para 503 (`W9_FASE2_BANCO_INDISPONIVEL`), com o aviso das outras fases.
- `escrever()`, em `fase2/src/rotas.js`, é o único caminho de gravação da fase 2: rota nova já nasce com a espera.
- O cronômetro usa a hora em que o pedido chegou ao servidor. Sem isso, a espera atrasaria o início gravado e contaria como demora de quem
  confirma o encerramento.
- O painel ao vivo calculado durante a espera é descartado, para não mostrar por mais dois segundos a situação de antes da gravação.

**Testes.** `fase2/test/escritor-ocupado.test.js` e `postgres.e2e.mjs` (bloqueio real no PostgreSQL, com o tempo mínimo e o máximo da
espera).

## 07: qualquer pessoa podia travar a conta de outra

**Antes.** Cinco PINs errados em um login conhecido, de qualquer lugar, travavam a conta por 10 minutos também para quem sabe o PIN.

**Agora.** São três contadores, só de falhas (`fase1/src/limite-login.js`):

| Contador | Limite | Por quê |
| --- | --- | --- |
| conta naquele endereço | 5 falhas livres; depois espera de 30 s, 1, 2, 5 e 10 min, uma por nova falha | quem erra o PIN de outra pessoa trava o próprio endereço, não a conta |
| conta, somando os endereços | 30 falhas em uma hora, o mesmo ritmo de antes | trocar de endereço não abre tentativas sem fim |
| endereço, de qualquer conta | 100 falhas em 10 minutos, sem mudança | achado 02 |

- O segundo contador não vale para o endereço em que a conta entrou nas últimas 24 horas. Sem essa exceção, quem troca de endereço
  conseguiria travar quem já está usando.
- O 429 diz quanto falta, no texto e em `Retry-After`. Um login certo ou 10 minutos sem errar zeram a espera daquele endereço.
- Reemitir o PIN (`reemitir-pin.js`) ou trocar a chave (`ciclo-chave.js`) libera a conta em todos os endereços.
- A tabela é a mesma (`tentativa_login`), sem mudança de schema.

**Limites.** Quem está na mesma rede divide o endereço e ainda pode atrasar um colega por essa espera. Se alguém errar o PIN de uma conta
a partir de vários endereços, o primeiro login dela em um endereço novo pode esperar até uma hora; reemitir o PIN resolve na hora. O limite
do segundo responsável do sorteio é outro contador (5 falhas em 10 minutos) e não mudou.

**Testes.** `fase1/test/limite-login.test.js` e `fase2/test/postgres.e2e.mjs`, que inclui logins simultâneos em dois servidores. O relógio dos
testes anda recuando a hora das falhas guardadas, sem espera real.

## 08: nome de entidade que começa com número

**Antes.** Ao colar só os nomes da ordem oficial do ENART, "35 CTG" virava a posição 35 da entidade "CTG" e a lista era recusada.

**Agora.** O número é posição quando todas as linhas estão numeradas de 1 a n. Fora disso vale primeiro o nome inteiro da linha, e só depois
"posição e nome". Um nome desconhecido aparece no aviso como foi escrito. As formas que já funcionavam continuam iguais.

**Testes.** `fase3/test/ordem.test.js` (leitura e importação pela rota da tela 19).

## 09: trocar posições perdia o alerta de mesma região

**Antes.** Com a regra "evitar a mesma região", trocar duas posições zerava o alerta das duas e não olhava as vizinhas. Duas entidades da
mesma região ficavam em sequência sem aviso, e textos antigos acompanhavam quem já tinha saído de lá.

**Agora.** Depois da troca, o alerta e o texto da regra são refeitos para as duas posições e para quem vem logo depois de cada uma
("Mesma região do nº 1 depois da troca: decisão da coordenação"). Onde a mesma região é permitida, o texto só informa. O sistema avisa e não
impede: a troca é decisão da coordenação, com motivo na ata. Na ordem oficial do MTG o sistema continua sem conferir região.

**Testes.** `fase3/test/ordem.test.js` (SQLite e PostgreSQL).

## 10: a inscrição ficava presa em conflito

**Antes.** Depois de um conflito com outra sessão, todo salvamento da tela 17 falhava até recarregar a página, e aí o que foi digitado se
perdia.

**Agora.**

- A tela recarrega a inscrição e junta as duas versões por parte (patrão, instrutor, dançarinos, músicos): cada parte fica com quem mexeu nela.
- Se as duas sessões mexeram na mesma parte, as duas versões aparecem lado a lado, e a pessoa escolhe "Ficar com o que digitei" ou "Usar a
  versão salva".
- Se a inscrição não pode mais ser alterada (enviada, aprovada ou com prazo encerrado), o que foi digitado aparece para ser copiado.
- Nada é gravado sem a pessoa salvar de novo, e uma recarga que falha não apaga a tela.

**Limite.** Na lista de dançarinos e na de músicos a escolha é da lista inteira, não linha por linha.

**Testes.** `fase3/test/navegador.e2e.mjs` (duas sessões de verdade).

## 11: a mensagem à entidade se perdia

**Antes.** Confirmar o pagamento, abrir outra inscrição ou receber uma recusa redesenhava a tela 18 e trocava a mensagem que estava sendo
escrita pela sugestão automática.

**Agora.** O texto fica guardado por inscrição e por envio, até a devolução ou o fim da sessão. A caixa em que ninguém escreveu continua
acompanhando a conferência. Se a conferência muda depois do texto, a tela avisa e oferece a sugestão atual. Se outra pessoa devolveu antes, o
texto não enviado aparece para ser copiado. Uma recarga que falha não apaga a tela.

**Limite.** O texto vive na página aberta: recarregar o navegador ou fechar a aba ainda perde o que não foi enviado.

**Testes.** `fase3/test/navegador.e2e.mjs`.

## 12: a Harmonia aceitava a valorização inteira junto com má disposição

**Antes.** Uma ficha com desconto de 0,020 por má disposição e valorização de 0,030 era aceita com nota 2,000.

**A regra oficial.** Painel Técnico 2026 de Harmonia de Conjunto (MTG/RS), "Possibilidades do ganho de nota". São dois ganhos, de 0,005 a
0,015 cada um:

1. formações propostas: "este ganho não existirá na hipótese de haver algum evento de má disposição ou má formação do grupo de danças na
   sala";
2. desenvolvimento e expectativa harmônica: "este ganho não haverá, na hipótese de algum erro individual ou de par nas referidas figuras
   possibilitadas pela dança".

**Agora.**

- Com desconto de má disposição sobra só o segundo ganho, então a valorização vai até 0,015 (`fase1/public/valorizacao-harmonia.js`, a mesma
  regra na tela e no servidor). A tela avisa enquanto a ficha é preenchida, e o servidor recusa valor maior dizendo o motivo.
- O valor nunca é trocado sozinho e a conta da nota é a mesma. Quem avalia reduz a valorização ou revê o desconto.
- No erro individual ou de par há só o aviso, porque a ficha não diz em que figura o erro aconteceu.
- O revisor vê os mesmos textos na pendência "Valorização".
- Uma ficha assinada antes desta versão não muda. Se for reaberta, pode ser reconfirmada como está; valor novo segue o limite.

**Diferença da recomendação do relatório.** O relatório sugeria recusar a valorização inteira. O texto oficial tira só um dos dois ganhos.

**Limite.** A planilha oficial tem uma linha para cada ganho, com mínimo de 0,005, e a ficha tem um campo só, em passos de 0,001. Separar os
dois mudaria o formato da ficha assinada, por isso ficou fora.

**Testes.** `fase1/test/valorizacao-harmonia.test.js`, `fase2/test/reabertura.test.js`, `revisao.test.js` e `navegador.e2e.mjs`.

## 13: o desconto da pilcha não aceitava os valores dos resultados oficiais

**Antes.** A fiscalização só aceitava 0,050, 0,100, 0,200, 0,500 ou 2,000, uma lista que veio do protótipo, e a tela já começava em 0,050. Os
descontos publicados nos resultados das danças tradicionais do 39º ENART (os relatórios de `W9-FASE2-D5-RECALCULO-PUBLICADOS.md`) vão de 0,002 a
0,030: nenhum podia ser lançado.

**A regra oficial.** Regulamento ENART 2026, art. 19: a comissão atua "podendo penalizar com até 2 (dois) pontos da nota final, o participante,
inscrito, que não esteja adequadamente “pilchado”" (§1º), e a nota final conta "os milésimos (três casas após a vírgula)" (§3º). Não achamos
valor por falta em nenhum documento oficial consultado: Regulamento, Notas de Instrução 09/2026 e 10/2026, painéis de Indumentária de
[2025](https://www.mtg.org.br/wp-content/uploads/2025/06/PAINEL-2025-INDUMENTARIA-MTG-RS.pdf) e 2026,
[Diretrizes para a Pilcha Gaúcha](https://www.mtg.org.br/wp-content/uploads/2026/01/Diretrizes-para-a-Pilcha-Gaucha-2025.pdf) e a
[página de planilhas do MTG](https://www.mtg.org.br/planilhas-artistica/), que não traz a de indumentária.

**Agora.**

- Quem avalia digita o desconto de cada ocorrência, de 0,001 a 2,000, em milésimos. O campo começa em branco: o sistema não propõe valor.
- Participante e descrição continuam obrigatórios, e o total da ficha continua limitado a 2.
- Sem o valor, o rascunho guarda o que há como pendente, e o envio diz o que falta.
- A lista antiga segue na configuração, que faz parte de regulamentos já gravados, mas não limita mais o valor.

**Diferença da recomendação do relatório.** O relatório esperava a comissão definir uma escala. O regulamento já define o que o sistema
precisa: o teto e as três casas. O valor de cada falta muda, como o Will respondeu em 25/12/2026: "De acordo com peça, é convencionado ano a
ano". Por isso ele é digitado, e não fica gravado no código.

**Testes.** `fase1/test/complementares.test.js` e `fase2/test/navegador.e2e.mjs`.

## P3-DA23-04: testes de disputa com espera fixa

**O ponto.** O teste da reversão da fase 3 v2 (`fase3/test/restauracao.e2e.mjs`) contava com esperas de 1 s e de 0,7 s para pôr as sessões em
ordem. Numa máquina lenta ele falharia sem defeito nenhum no script.

**Agora.** Cada sessão só segue quando o `pg_locks` mostra que a anterior já está na fila do bloqueio, e quem segura a tabela solta quando o
teste manda (`fase2/test/disputa-pg.js`). A primeira disputa também passou a provar o que dizia: ela rodava num banco que já tinha uma conta,
e a reversão recusava mesmo sem o bloqueio. `trocar-banco.e2e.mjs` tinha uma espera do mesmo tipo e recebeu o mesmo cuidado. Os scripts SQL e
de implantação não mudaram.

**Provas.** Com uma das conexões 1,5 s mais lenta, os testes antigos falham e os novos passam. Tirando do script o `LOCK TABLE`, ou a
conferência da fila, o teste novo falha.

**O mesmo cuidado nos testes de tela.** Na primeira rodada do PR no GitHub o teste do achado 11 falhou: ele esperava aparecer "em análise", que
a inscrição anterior também mostra, e às vezes digitava antes de a certa abrir. Era o teste; a tela estava certa. Os testes de tela dos achados
11, 12 e 13 agora esperam um texto que só a resposta certa escreve. Nos do 12 e do 13 a ficha não chegava a ser reaberta, e agora é. Com as
respostas do servidor atrasadas ao acaso em até 0,9 s, cada um dos quatro testes de tela novos passou nas 13 rodadas. As suítes de tela das
fases 2 e 3 também rodaram inteiras com atraso de até 0,3 s. A única falha foi um teste antigo da tela 08, que cobrava a sessão revogada logo
que o login aparecia, antes de o servidor responder. Ele agora espera o aviso "revogada no servidor".

## P3-DA23-05 a 08: as ressalvas dos pareceres dos PRs 25 e 26

O parecer que aprovou o PR 25 (nota 9,7) deixou três ressalvas leves, e o Will pediu em 25/12/2026 para corrigir. O parecer que aprovou
essas correções, no PR 26 (nota 9,9), deixou mais uma, a 08. O programa não muda: são testes e o procedimento de volta.

**05, tempo máximo da espera (achado 06).** O teste só conferia que o pedido espera pelo menos 1,4 s. Agora confere também que a resposta
chega em até 4 s, com um pedido sozinho e com 12 juntos, porque as esperas não podem se somar. O prazo no programa é de 1,5 s. A resposta
chegou entre 1,51 e 1,71 s; com a máquina sobrecarregada de propósito, em até 1,78 s; numa caixa lenta e também sobrecarregada, em até
2,87 s. O resto é folga para o CI não falhar sem haver defeito.

**06, logins simultâneos no PostgreSQL (achado 07).** Num processo só, os logins não se encontram: o acesso ao PostgreSQL atende um inteiro
antes do seguinte. O teste novo sobe dois servidores de verdade no mesmo banco e manda os pedidos juntos, metade para cada um. Os três
limites param no número exato (5, 30 e 100), e quem acerta o PIN no meio da disputa entra. Com o banco ocupado, os dois servidores esperam,
avisam dentro do tempo e não contam a tentativa que não conferiram. Numa caixa lenta e sobrecarregada, às vezes alguém não tem a vez em
1,5 s e recebe o 503 previsto. Essa rodada não mede os limites: o teste zera tudo e a repete, até cinco vezes.

**07, voltar com descontos de pilcha gravados (achado 13).** Na versão anterior, o rascunho com desconto fora da lista antiga abre com o
campo vazio, e salvar ou enviar é recusado. Ao abrir na tela dela o que esta versão gravou, apareceram dois casos que o parecer não citava.
O rascunho com o desconto **em branco** abre com 0,050 já escolhido, e salvar ou enviar grava esse desconto, que ninguém informou. E a ficha
enviada com desconto fora da lista, se estiver reaberta, não pode ser reconfirmada lá: o grupo fica sem total.

O procedimento de volta (`fase3/deploy/README.md`, "Voltar atrás") agora começa por aí. Antes da volta, quem avalia preenche os descontos em
branco e reconfirma as fichas reabertas. Um comando que só lê o banco lista o que sobrou dos três casos, com o valor original, para o
avaliador conferir; na ficha reaberta, o valor é o da última versão assinada. O procedimento também passou a dizer que, para voltar a uma
versão que usa o mesmo banco, bastam um backup e publicar a anterior, sem reverter nem restaurar nada.

**08, quando a lista não sai (parecer do PR 26).** O procedimento mandava guardar a lista, mas não dizia o que fazer se o comando falhasse.
Com o PostgreSQL parado ou um erro na consulta, dava para seguir sem saber quais descontos conferir. Agora o passo manda parar, avisa que
tela vazia não é o mesmo que `(0 rows)` e diz como religar o sistema. O próprio comando escreve `PARE AQUI` e termina com erro.

**O passo do backup, visto ao corrigir a 08.** Os dois comandos do caminho A eram soltos: colados juntos, a reversão rodava mesmo com o
backup falhando. Nenhum dado se perdia, porque ela recusa se houver decisão de TPO e só tira a tabela vazia, mas a volta seguia sem backup.
Agora o segundo comando só roda se o primeiro terminar bem. Para os três caminhos, o texto diz que linha confirma o backup e manda parar
sem ela. O Will pediu o ajuste em 25/12/2026. Os scripts não mudaram.

**Provas.** Os testes novos perceberam os 19 defeitos colocados de propósito numa cópia, um de cada vez. A volta inteira foi ensaiada com
Docker, as imagens oficiais e o `compose.vps.yml`, com os comandos como estão no procedimento: `da23173`, `8f9b0bd`, `c07deb0`, de volta à
`8f9b0bd` e de novo à `c07deb0`. O valor original dos rascunhos continuou no banco e reapareceu no fim. A ficha reaberta foi recusada na
versão anterior e reconfirmada quando a nova voltou. A ficha enviada conferiu nas duas versões, e a decisão de TPO não se perdeu.

Na 08, os testes perceberam os 7 defeitos colocados de propósito. Com Docker, o comando rodou com o PostgreSQL parado, com erro na consulta
e fora da pasta do projeto, e parou com o aviso nas três vezes. `docker compose start app` religou o sistema, mesmo com o PostgreSQL parado.

No passo do backup, o ensaio com Docker encheu a pasta dos backups. O bloco antigo tirou a tabela sem ter backup e terminou como se tudo
tivesse dado certo; o novo parou no erro, com a tabela no lugar, e também com o PostgreSQL parado. Sem falha, a volta à `da23173` e o retorno
à `c07deb0` funcionaram com o bloco novo.

**Testes.** `fase2/test/postgres.e2e.mjs`, `fase3/test/postgres.e2e.mjs` (roda o comando do procedimento como está escrito) e
`fase3/test/volta.test.js`.

## Os testes vigiam as correções

Cada trecho corrigido foi estragado de propósito numa cópia, um de cada vez, em 68 variações, e em todas o teste do achado reprovou. Antes
de cada rodada os mesmos testes passam sem nada estragado. Sete trechos não tinham teste que os vigiasse e ganharam um: o painel ao vivo lido
durante a espera e o aviso de banco fora do ar (06), a troca da chave (07), o mesmo nome escrito nas duas sessões (10), o texto de um envio
antigo (11), a "má formação" e a cópia que abre sem internet (12).

## Publicar e voltar atrás

Não há migração: o banco continua no mesmo schema e `importar.sh` não tem nada a fazer. Voltar é publicar de novo a versão `8f9b0bd`, sem
restaurar backup. Conferido nos dois sentidos sobre o mesmo arquivo de banco (SQLite, dados sintéticos): cada versão confere a assinatura e
calcula o mesmo total das fichas assinadas pela outra. Um cuidado na volta: as fichas de Indumentária com desconto de pilcha fora da lista
antiga, ou em branco. O que fazer com elas está em `fase3/deploy/README.md`, "Voltar atrás" (ver P3-DA23-07 acima).

Os arquivos da ficha ganharam versão nova de cache (`sw.js` r12). Uma aba que ficou aberta desde antes continua funcionando com a tela antiga
até ser recarregada.

## Vimos e não mudamos

Não fazem parte destes achados. Ficam registrados para decisão.

1. Tela 18, aba "Prazos, taxas e regras": depois de um conflito ela mantém a versão antiga e só salva depois de recarregar.
2. Tela 18, "Cadastrar entidade": um erro no cadastro apaga o que foi digitado.
3. Tela 17, "+ Nova inscrição": troca de inscrição sem perguntar se há texto não salvo.
4. Tela 19: a lista colada do ENART é refeita a cada redesenho da tela (visto no código, não reproduzido).
5. Corrigir valores de uma ficha reaberta só é possível pela API; a tela oferece apenas reconfirmar.
6. O §1º do art. 19 fala do participante, e o sistema limita a 2 o total do grupo. É como já funcionava.
7. Tela 18 com a rede lenta: tocar em uma inscrição e logo em outra pode terminar mostrando a primeira, porque vale a última resposta e não o
   último toque. O nome no alto da análise é sempre o da inscrição em que os botões agem, e o texto digitado fica guardado na inscrição certa.

## Pergunta sobre a pilcha, já respondida

Perguntamos se existe uma tabela de desconto por falta de pilcha. O Will respondeu em 25/12/2026: "De acordo com peça, é convencionado ano a
ano". O valor digitado atende: quem avalia lança o que foi combinado para o ano e descreve a peça. Uma tabela por peça, preenchida a cada ano
na configuração do rodeio, serviria de lista de apoio. Não faz parte destes achados.
