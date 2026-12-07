# W9 fase 2 · D5 — Recálculo dos resultados já publicados

Estado: **PR rascunho, aguardando auditoria**. Decisão do Will em 07/12/2026: recalcular no sistema os resultados oficiais já publicados, com **zero divergência** em pontos e em classificação. Divergência é achado para a comissão; **nenhuma regra é alterada para caber no publicado**. Isto não é homologação (`homologacaoOficial` segue falso).

## 1. Resultado

O motor da fase 1 (`calculo.js` e `classificacao.js`, sem nenhuma alteração) reproduz **todos** os pontos e **todas** as colocações dos relatórios do Sistema Avaliar do 39º ENART 2026 que trazem as notas por avaliador e por dança:

| Relatório publicado | Linhas | Comparações de pontos | Colocações | Divergências |
|---|---|---|---|---|
| Danças Tradicionais Força A, Finalíssima (3 corr., 5 interp. com descarte por dança, 3 harm.) | 20 | 100 (correção, interpretação, harmonia, música e final) | 20 | **0** |
| Danças Tradicionais Força B, Bloco 4 (2 avaliadores por quesito) | 8 | 40 | 8 | **0** |
| Coreografia de Entrada Força A (3 avaliadores, desconto) | 39 | 39 | 39 | **0** |
| Rodeio, Danças Grupo Adulto (1 avaliador por quesito) | 3 (a entidade que não dançou, 0,000, fica fora) | 15 | 3 | **0** |

Total: 194 comparações de pontos ao milésimo e 70 colocações, sem tolerância. Nenhum empate ficou sem resolução. Os testes confirmam que a verificação não é vácua: uma diferença de 0,001 ou a troca de duas colocações gera achado.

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
# 2) recalcula e compara (sai com código 1 se houver divergência)
node validacao/recalcular-publicados.mjs <saida.json>
# 3) teste automático com os números anonimizados versionados
node --test test/publicados.test.js
```

`test/fixtures/publicados-anonimos.json` guarda apenas os números, na ordem publicada, **sem nome de entidade, cidade ou RT**. Os PDFs originais continuam em armazenamento privado.

## 5. Limites

* Cobre só o que tem nota publicada por avaliador (4 relatórios do 39º ENART).
* O mesmo motor produziu o recálculo: a prova é de consistência entre o motor e os relatórios oficiais, não de que o relatório oficial está certo por outro caminho.
* Não há tela nem rota: é ferramenta de auditoria. A homologação oficial (D5 completa) continua aberta.
