# W9: design Bandeira nas telas

O Will pediu telas mais quadradas e com as cores do ENART e, entre três opções, escolheu a **A · Bandeira** em 25/12/2026.
Este documento diz o que mudou, o que ficou igual e como conferir.

## O que muda

Só a aparência das telas das fases 1, 2 e 3.

| Antes | Depois |
| --- | --- |
| Cantos arredondados e cartões soltos sobre bege | Cantos retos, folha branca dividida por linhas |
| Verde escuro e dourado | Verde, vermelho e amarelo da bandeira, com texto quase preto |
| Letra do aparelho | Roboto Slab nos títulos e números, Roboto no resto |

- **Avaliador:** a ficha vira uma planilha com linhas numeradas, como a de papel. "Z" fica verde, "Desconto" fica vermelho e o item
  em uso fica amarelo claro. O nome do quesito, o grupo e a dança ficam no topo. A nota, a contagem de itens avaliados, a situação
  da cópia local e o envio ficam em uma barra fixa embaixo (no celular ela acompanha a página). As fichas da pessoa aparecem em
  quadros, com a situação de cada uma; a ficha aberta fica amarela.
- **Coordenação:** cada quesito do mapa é uma célula da cor da situação. O cronômetro fica em destaque sobre fundo escuro.
- **Telão do sorteio:** painel verde com a faixa da bandeira e a ordem em linhas grandes; o último sorteado fica amarelo.
- **Celular:** as telas da coordenação, da inscrição e da portaria deixaram de sair para o lado. Tabela larga rola dentro do bloco.

Cores: verde `#006931`, verde escuro `#00502a`, vermelho `#c8201e`, amarelo `#fce418`, amarelo claro `#fff7c2`, texto `#14211a`.

Situações: verde cheio está pronto, branco com borda verde espera a liberação ou está em curso, amarelo está em andamento, vermelho
pede ação e cinza claro ainda não começou. O texto da situação continua na tela: a cor nunca é a única informação.

## Ajustes para a mesa dos avaliadores

Quem avalia costuma sentar lado a lado. Por isso, na tela `/`:

- **Nota coberta.** Para o avaliador, a nota da ficha começa coberta por uma tarja e só aparece quando a pessoa toca em "Mostrar nota".
  Volta a ficar coberta ao abrir uma ficha. A coordenação continua vendo a nota direto. É só aparência: o cálculo, a prévia e o envio são
  os mesmos, e os itens, descontos e pareceres da ficha continuam à vista. O comprovante e a confirmação da assinatura individual
  também mostram a nota, como antes.
- **Quesito bem grande no topo**, com o grupo e a dança logo abaixo, à vista enquanto a planilha rola.
- **Letra maior.** Botões A− e A+ no alto, em três passos (16, 18 e 20 px). A escolha fica só no aparelho, não entra na ficha e não muda
  a impressão.

## O que não muda

- Motor, fórmulas, regulamentos, notas, descontos, assinatura, banco de dados e rotas de dados.
- Textos, botões e ordem de uso das telas. Entraram só os botões "Mostrar nota", A− e A+. Mudou o lugar de alguns blocos na tela `/`:
  comprovante logo abaixo da ficha, ferramentas de falta de rede depois dela e atalhos da coordenação no alto.
- **A impressão.** Comprovante, relatório geral, ata e crachás usam a folha de estilo anterior, guardada em `media="print"` na tela
  `/` e em `@media print` no fim de `fase2.css` e `fase3.css`.

## Arquivos

- `sistema/fase1/public/fase1.html` e `fase1.js`: estilo novo e classes para pintar a planilha. As funções novas ficam sob o comentário
  "Aparência da tela" e não entram nos dados da ficha, no cálculo nem no envio.
- `sistema/fase1/public/fontes/`: as duas letras e as licenças (`LICENCAS.txt`). O próprio sistema as serve, então funcionam sem internet. Nas folhas de coordenação elas têm nome próprio (`W9 Roboto`, `W9 Roboto Slab`), para a impressão continuar com a letra do aparelho.
- `sistema/fase1/src/server.js`: entrega as duas letras. `sistema/fase1/public/sw.js`: guarda as letras no aparelho; o nome do cache mudou
  para o tablet trocar de versão.
- `sistema/fase2/public/fase2.css` e `sistema/fase3/public/fase3.css`: estilo das outras telas, com as mesmas classes de antes.
- `sistema/fase2/public/coordenacao.js`: classe da situação na célula, no cartão do tablado e na classificação.
- `sistema/fase3/public/portaria.js`, `inscricao.js`, `gestao.js`: saíram as cores antigas escritas no meio do código.

## Como conferir

- Testes automáticos das três fases, testes de navegador das telas e `sistema/fase3/test/design-bandeira.test.js` (letras, falta de rede e
  separação entre tela e impressão).
- Impressão: o mesmo registro impresso com a folha antiga e com a nova gera páginas iguais, ponto por ponto (comprovante, relatório
  geral, ata, crachás e reabertura).
- Todas as telas foram fotografadas em tablet (1280 × 800), computador (1440 × 900) e celular (390 × 844), com dados fictícios, sem erro
  de página e sem conteúdo saindo para o lado.

## Voltar atrás

Não há migração. Basta publicar de novo a versão anterior.
