# W9 fase 2 · D5 — Recálculo dos resultados já publicados

Estado: **PR rascunho, aguardando auditoria**. Decisão do Will em 07/12/2026: recalcular no sistema os resultados oficiais já publicados, com **zero divergência** em pontos e em classificação. Divergência é achado para a comissão; **nenhuma regra é alterada para caber no publicado**. Isto não é homologação (`homologacaoOficial` segue falso).

## 1. Resultado

O motor da fase 1 (`calculo.js` e `classificacao.js`, sem nenhuma alteração) reproduz **todos** os pontos e **todas** as colocações dos relatórios do Sistema Avaliar do 39º ENART 2026 que trazem as notas por avaliador e por dança:

| Relatório publicado | Linhas | Comparações derivadas do PDF | Colocações | Divergências |
|---|---|---|---|---|
| Danças Tradicionais Força A, Finalíssima (3 corr., 5 interp. com descarte por dança, 3 harm.) | 20 | 100 (correção, interpretação, harmonia, música e final) | 20 | **0** |
| Danças Tradicionais Força B, Bloco 4 (2 avaliadores por quesito) | 8 | 40 | 8 | **0** |
| Coreografia de Entrada Força A (3 avaliadores, desconto) | 39 | 39 | 39 | **0** |
| Rodeio, Danças Grupo Adulto (1 avaliador por quesito) | 3 (1 excluída, ver §1.2) | 12 (correção, interpretação, harmonia e final) | 3 | **0** |

**Contagem separada por origem (rodada 1, P3-008-03).** A soma anterior de "194" misturava dois tipos de verificação:

* **191 comparações derivadas dos PDFs**: campo publicado × campo recalculado, ao milésimo (100 + 40 + 39 + 12).
* **3 verificações internas**: no Rodeio o relatório não traz Música; o sistema confere que o recálculo dá 0 para cada um dos 3 grupos. Não vêm do PDF e não contam como evidência externa.
* **70 comparações de colocação**: posição publicada × posição recalculada (20 + 8 + 39 + 3).

Nenhum empate ficou sem resolução. Os testes confirmam que a verificação não é vácua: uma diferença de 0,001 ou a troca de duas colocações gera achado.

### 1.1 Fontes: SHA-256 e contagens (P3-008-04)

Cada PDF original entra no JSON extraído (`fontes`) com nome, SHA-256, tamanho, registros extraídos e excluídos. Sem identificar entidades:

| Arquivo | SHA-256 | Extraídos | Excluídos |
|---|---|---|---|
| `Geral-Final-DT-ForcaA.pdf` | `7f7281586054a6b106d54b6fa1166bfe437555b8824d7fa0f7c963aa588cf8b9` | 20 | 0 |
| `Geral-Classificatoria-DT-ForcaB-Bloco4.pdf` | `fd9b35391a620b95769ee4553d31e30711c36894042953074d78120e2c380ec0` | 8 | 0 |
| `Geral-Final-Coreografia-Entrada-ForcaA.pdf` | `503506842b24bd8bd0899c6cf4f4f6712257f776c01c5ee0aeb7d1fd34c2677b` | 39 | 0 |
| `Geral-Dancas-Grupo-Adulto.pdf` | `deb50155fcfe89437b6aa48f9fb3fc9572324c23574cf54efc4a54457d5be1bc` | 3 | 1 |

### 1.2 Exclusão justificada

Rodeio: **1** grupo consta no PDF sem nenhuma nota individual (todos os valores publicados 0,000), isto é, não realizou a apresentação. É a única exclusão e é declarada em `fontes.rodeio_adulto.exclusoes`. A extração só aceita uma linha zerada nessa modalidade; em qualquer outra, ou com valores diferentes de zero e colunas faltando, a extração é interrompida.

### 1.3 Rigor da extração e da validação (rodada 1)

* **Estrutura exata** (P2-008-02): cada linha de dados precisa ter exatamente 44 (Força A), 29 (Força B), 5 (Entrada) ou 13 (Rodeio) colunas numéricas. Coluna a mais ou a menos interrompe a extração (`ErroExtracao`).
* **Colocação lida do PDF** (P2-008-02): a colocação é o número publicado na coluna "#", lido do texto do PDF (na linha de dados ou sozinho na linha acima). A extração confere que há uma colocação por linha de dados, que a primeira é 1, que não decrescem e que nenhuma excede a quantidade de linhas anteriores + 1. O comparativo de colocação deixou de depender da ordem das linhas.
* **Validação antes do recálculo** (P2-008-01): `recalcular-publicados.mjs` valida cada modalidade (presente, não vazia, campos obrigatórios, dimensões exatas, números finitos, colocações coerentes) e a coerência com as fontes (SHA-256 e contagem). Faltou algo ou não bateu com o manifesto de referência (§7): `ErroValidacao`, código de saída 3, e nunca "zero divergência". O comando também recusa terminar com sucesso sem nenhuma comparação.
* Limite: a extração depende do layout de texto do `pdftotext`. Uma mudança de layout interrompe a extração em vez de produzir dados parciais.

O recálculo parte das notas publicadas de cada avaliador. Ele valida a fórmula, o descarte por dança, a soma, os descontos (IND, TPO e REG), o arredondamento em três casas e o critério de desempate. Não valida o que cada avaliador lançou na planilha.

## 2. Achado principal: os outros PDFs não permitem recalcular

Os arquivos que o pedido citava **não trazem notas**:

1. `Resultados-ENART-2025.pdf` (38º ENART): só a premiação por colocação (1º, 2º, 3º lugar por categoria). Não há nota de avaliador, de quesito nem total.
2. `InterRegional-{Fronteira,Litoral,Serra}-2026.pdf`: são as listas de concorrentes por modalidade, com número de ordem e blocos de apresentação. Não há nota, total nem classificação.

Sem as notas por avaliador não existe recálculo possível, e nenhum número foi inventado para preencher essa lacuna. **O que a comissão precisa fornecer**, para estender a D5: a exportação do Sistema Avaliar com as notas por avaliador e por dança (e IND, TPO, REG) do 38º ENART e das três Inter-regionais, em planilha ou PDF "Geral". Com isso basta rodar o mesmo script.

## 3. Observações para a comissão (não são divergências)

* **Música** chega ao relatório já consolidada, uma nota por dança. Os PDFs não dizem se é média de vários avaliadores ou nota de um só. O sistema aceita um valor por dança; a regra de consolidação continua pendente de definição oficial.
* **IND** aparece em milésimos nos relatórios (por exemplo 0,003), muito abaixo do teto do Regulamento. O sistema só subtrai o valor informado e não tem como conferir o motivo do desconto.
* **Descarte** confirmado nos números: maior e menor de Interpretação, por dança, quando há mais de 3 avaliadores.
* **Desempate** (total, correção, interpretação, harmonia, música): usado como na fase 1; nenhum dos relatórios exigiu desempate para fechar a ordem publicada.

## 4. Como reproduzir

```
cd sistema/fase2
# 1) extrai só os números dos PDFs (ficam fora do repositório; exige pdftotext)
node validacao/extrair-publicados.mjs <pasta-dos-pdfs> <saida.json>
# 2) valida a estrutura, recalcula e compara (1 = divergência; 3 = entrada inválida ou vazia)
node validacao/recalcular-publicados.mjs <saida.json>
# 3) teste automático com os números anonimizados versionados
node --test test/publicados.test.js
# 4) opcional: com os 4 PDFs originais, reextrai e compara com a fixture e os SHA-256
W9_D5_PDFS=<pasta-dos-pdfs> node --test test/publicados.test.js
```

`test/fixtures/publicados-anonimos.json` guarda apenas os números, na ordem publicada, **sem nome de entidade, cidade ou RT**. Os PDFs originais continuam em armazenamento privado.

## 5. Limites

* Cobre só o que tem nota publicada por avaliador (4 relatórios do 39º ENART).
* O mesmo motor produziu o recálculo: a prova é de consistência entre o motor e os relatórios oficiais, não de que o relatório oficial está certo por outro caminho.
* Não há tela nem rota: é ferramenta de auditoria. A homologação oficial (D5 completa) continua aberta.

## 6. Rodada 1 de auditoria independente (SHA auditado 8387b62): matriz de encerramento

Motor, fórmulas, regulamentos e fase 1: sem alteração. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado | Correção | Regressão |
|---|---|---|
| P2-008-01 validação aprovava dados incompletos | Esquema por modalidade validado antes do recálculo; modalidade vazia/ausente, campo faltando, dimensão errada ou fonte sem SHA/contagem viram `ErroValidacao`; o comando recusa terminar com 0 comparações | `publicados.test.js`: entrada vazia, modalidade vazia/ausente, 14 campos/estruturas quebrados, fontes, código de saída do comando. Código anterior aprovava: `logs/prova-defeitos-codigo-anterior.log` |
| P2-008-02 colocação deduzida e colunas extras | Colocação lida do PDF e conferida; Força A exatamente 44 e Força B exatamente 29 colunas (e 5 e 13); exclusão apenas do grupo zerado do Rodeio, declarada | extrator: coluna a mais/menos, colocação ausente/fora de ordem/salto, texto vazio, linha estranha |
| P3-008-03 "194" superestimava a evidência externa | Relatório separa 191 comparações derivadas do PDF, 3 verificações internas (música não aplicável) e 70 colocações | teste de contagens e saída do comando |
| P3-008-04 fontes sem identificação | `fontes` com nome, SHA-256, tamanho, extraídos e excluídos por PDF (§1.1 e §1.2); PDFs originais entregues à parte, fora do repositório público | teste da fixture; reextração opcional com `W9_D5_PDFS` |

## 7. Rodada 2 de auditoria (SHA auditado a88af74): matriz de encerramento

P3-008-03 segue encerrado. Motor, fórmulas, regulamentos, fase 1 e assinatura: sem alteração. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado residual | Correção | Regressão (aceita no a88af74, recusada agora) |
|---|---|---|
| P2-008-01 completude vinda do próprio JSON | `validacao/manifesto-referencia-d5.json`, versionado à parte, fixa por relatório nome, SHA-256, tamanho e quantidades de registros e exclusões. O validador exige que entrada e metadados batam com o manifesto, não com o que o JSON declara | remover o último grupo da Entrada, reduzir `registros_extraidos` para 38 e manter o SHA: `ErroValidacao`, comando sai com 3. Idem para as outras modalidades e para excesso |
| P2-008-02 exclusão e sinal | A desistência do Rodeio só é exclusão no formato exato: 4 valores, todos 0,000, sem colocação, e exatamente 1 por relatório. Outra linha zerada (1, 2, 3 ou 13 valores, com colocação, ou em outra modalidade) interrompe. Valor com sinal negativo (hífen, menos ou travessão) interrompe a extração; o validador também recusa negativos | duas linhas com um único 0,000 no Rodeio; 0 ou 2 desistências; `-0,100` |
| P3-008-04 metadados | `validarFonte`: nome (.pdf), SHA-256, tamanho positivo, extraídos inteiro positivo, excluídos inteiro não negativo, lista de justificativas com motivo e quantidade, soma igual a `registros_excluidos`, e tudo igual ao manifesto | sem nome, sem justificativas, `registros_excluidos = -7`, tamanho 0, soma divergente |

Limite: o manifesto vale para este corpus (4 relatórios do 39º ENART). Outro corpus exige outro manifesto, definido por quem audita, antes de rodar a validação.

## 8. Rodada 3 de auditoria (SHA auditado 88ac6d4): matriz de encerramento

P2-008-01, P3-008-04 e P3-008-03 seguem encerrados. Motor, fórmulas, regulamentos, fase 1 e assinatura: sem alteração. `homologacaoOficial` segue falso. Sem merge, deploy, migração central nem fase 3.

| Achado residual | Correção | Regressão (aceita no 88ac6d4, recusada agora) |
|---|---|---|
| P2-008-02 sinal negativo vazava como positivo | `NEGATIVO` passa a `/(?<![\w])[-‐-―−﹣－]\s*\d+[.,]\d{3}/`: qualquer traço Unicode (inclui U+2013 e U+2014), menos U+2212 e variantes, seguido de qualquer quantidade de espaços ou tabulações antes do número, com ponto ou vírgula decimal | `publicados.test.js`: 10 sinais × 8 espaçamentos (nenhum, 1 e 2 espaços, tabs, espaço+tab, NBSP) × 2 separadores, no extrator completo (`entrada`, `dtForcaA`, `rodeio`), cada caso exigindo `ErroExtracao` "negativo"; hífen dentro de nome continua válido |

Reextração dos 4 PDFs originais: idêntica, byte a byte, à fixture (191 comparações + 3 verificações internas + 70 colocações, 0 divergência).
