# Demonstração que convence e avaliador rápido

Escolha do Will em 25/12/2026, depois do parecer de qualidade. Entra sobre o desenho "Bandeira". Nada muda no banco (sem migração) e nada muda no cálculo das notas. Continua tudo demonstração, sem validade oficial.

## Ficha do avaliador

- Peso vira botão: um toque lança o desconto. A fiscalização da indumentária continua digitada.
- "Zero erro em todos os itens" marca só o que ainda falta avaliar. Item com texto escrito não é zerado: a tela pede a decisão.
- "Desfazer" tira o último desconto lançado ou traz de volta os descontos apagados ao trocar a situação do item.
- Trechos prontos e "Falar" (ditado) no descritivo e no parecer. O sistema continua sem descontar sozinho.
- O que falta aparece no próprio item antes de enviar.
- A nota se calcula sozinha, coberta, e há o botão "Próxima ficha".
- A lista começa por quem está dançando (`GET /api/fase2/agora`, só para avaliador, só as próprias fichas).
- Sem internet, a ficha confirmada fica guardada e só vai no toque em "Enviar agora", com a mesma requisição (não duplica). Um aviso no topo lista as fichas sem recebimento do servidor. Nada é enviado sozinho (escolha do Will em 28/12/2026). O envio inicial continua no botão "Enviar ficha", com confirmação. O aviso é montado a partir do que está gravado no aparelho e relido na entrada, a cada ciclo e depois de cada operação; cópia em dúvida ou ilegível aparece como "Abra e confira", sem o botão. Ficha vetada por outra aba também. Ficha com recibo válido (anotado mesmo quando a cópia não pode ser apagada) sai do aviso. Se a lista já a dá como enviada mas o recibo não chegou, o aviso diz "já consta como enviada" e o toque em "Enviar agora" busca o recibo. Quando o aparelho não pode ser consultado, o aviso diz isso e oferece "Verificar de novo".
- A confirmação do envio é anotada no aparelho antes de falar com o servidor. Fechar a página no meio, ou a lista falhar na entrada, não perde o envio. Só a recusa do servidor cancela um envio confirmado; quando ele mostra que a ficha não foi gravada, ela volta a aceitar alteração. Sessão vencida pede entrar de novo; servidor com defeito mantém a ficha para um novo toque.
- O que autoriza um envio da fila é só a anotação gravada no aparelho. A aba lembra apenas quais fichas olhar; o que vai é o que está gravado, lido com a ficha reservada, então outra aba não manda o que já foi cancelado. Recusa e alteração da ficha retiram a anotação; se o banco do aparelho não aceitar a gravação, o cancelamento é anotado à parte, e sem nenhuma das duas a tela avisa para não fechar a página. O ciclo automático só cancela e confere; nunca manda.
- Só vale como recebimento a resposta que identifica a ficha e a versão seguinte (número inteiro) e comprova o conteúdo mandado, pelo resumo dele, também no rascunho; no envio, ainda o pedido, a assinatura e a data. Qualquer outra mantém a cópia e a ficha continua pendente.
- Toda alteração troca na hora, sem esperar a gravação da cópia, uma marca da ficha que todas as abas leem. A confirmação só vale enquanto a marca for a mesma de quando foi feita; ela é conferida antes da preparação e logo antes do envio final, que é o ponto sem volta.
- A consulta só destrava a ficha se vier completa: itens da ficha guardada, regra do quesito de quem avalia e situação coerente com a integridade.
- O que uma aba não consegue gravar (marca de alteração ou cancelamento) ela segura com uma trava do navegador. As outras abas veem a trava e não enviam. A fila também não envia se o aparelho não aceitar gravação.
- Cada confirmação tem identificação própria: uma conferência antiga não mexe numa confirmação nova.
- Enquanto uma ficha é enviada pela fila ela fica parada (não calcula, não salva, não muda). As outras continuam livres.
- Ficha travada por envio em dúvida tem o botão "Conferir situação do envio". Ele só consulta o servidor: não autoriza de novo o que foi cancelado.
- Com uma ficha aberta, o topo tem "Recolher a lista", que dá mais altura à planilha no tablet.

### Estados de um envio confirmado

| Estado | Onde está anotado | Sai daqui quando |
|---|---|---|
| Confirmado | cópia com `naFila` e a marca da confirmação | o toque em "Enviar agora" chama o envio final, a ficha muda, o servidor recusa |
| Cancelamento pendente | só nesta aba, quando o aparelho não grava nada | o cancelamento é gravado, ou a pessoa confirma ou salva de novo e a gravação dá certo |
| Em envio | ficha reservada | o servidor responde ou o prazo acaba |
| Em dúvida | cópia marcada `incerto`, gravada antes do envio final | recibo válido, ou consulta completa mostrando que a ficha não foi enviada |
| Recebido | servidor; a cópia é apagada | fim |

Enquanto há cancelamento pendente, nenhum caminho envia o pedido cancelado: nem a fila, nem "Salvar rascunho", nem a entrada seguinte na mesma aba. A conferência depois de um cancelamento não depende da fila e é repetida até haver resposta.

Ficha sem erro, em toques: cerca de 16 na Correção e 27 na Harmonia antes; 4 agora (zero erro, um trecho de parecer, enviar, confirmar).

Limites conhecidos:

- Os trechos prontos precisam do aval da comissão antes de uso oficial.
- "Falar" usa o serviço de voz do navegador: precisa de internet e o áudio passa pelo fornecedor do navegador.
- O envio em espera fica anotado no rascunho cifrado. Se a página for fechada, a mesma pessoa precisa entrar de novo no mesmo aparelho e tocar em "Enviar agora". Se esquecer de tocar, a ficha não chega. Não vale para assinatura individual.
- Depois de chamado o envio final, uma alteração não o desfaz. Se o servidor recebeu, a ficha fica enviada com o conteúdo confirmado.
- Se o aparelho não aceitar gravar o cancelamento e a aba for fechada, a trava se solta e nada fica anotado. Se depois o aparelho voltar a gravar, a ficha volta a aparecer no aviso e um toque em "Enviar agora" manda o conteúdo confirmado antes. Fechar isso exigiria registrar o cancelamento no servidor.
- Depois de um envio final sem resposta, "Conferir situação do envio" pode destravar antes de um pedido atrasado chegar ao servidor. Se ele chegar depois, grava o conteúdo que foi confirmado.
- "Próxima ficha" segue o tablado; a ordem sorteada ainda não alimenta essa lista.

## Coordenação

- Menu único em todas as telas: Antes do evento, No dia, Depois.
- Um login só: a sessão da coordenação fica na aba (`sessionStorage`), como as telas da fase 2 já faziam. Sair encerra para todas.
- Escala e Resultado abrem como telas próprias, já carregadas, com o nome do grupo no lugar do código.
- Revisão aberta pelo menu começa na Correção e deixa escolher o quesito.
- Textos sem "fase 2", "tela 16" ou "manifesto".

## Rodeio de exemplo

```
cd sistema/fase3
node scripts/rodeio-exemplo.mjs 8093 --catalogo /caminho/catalogo-saneado.json
```

Banco temporário, seis entidades inventadas, ordem sorteada, dois grupos prontos, um no tablado e dois esperando. Sem `--catalogo`, as planilhas são sintéticas. O catálogo real passa antes por `fase1/scripts/sanear-catalogo.py` e não entra no repositório.

## Voltar atrás

Basta publicar de novo o commit anterior: não há migração. O cache do app do avaliador mudou de nome (`w9-static-ficha-r14`) e se renova na primeira abertura com internet.
