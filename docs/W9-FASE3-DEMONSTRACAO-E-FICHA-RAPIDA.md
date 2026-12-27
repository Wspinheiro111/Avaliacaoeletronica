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
- Sem internet, o envio espera e sai sozinho quando a rede volta, com a mesma requisição (não duplica).
- A confirmação do envio é anotada no aparelho antes de falar com o servidor. Fechar a página no meio, ou a lista falhar na entrada, não perde o envio. Só a recusa do servidor cancela um envio confirmado; quando ele mostra que a ficha não foi gravada, ela volta a aceitar alteração. Sessão vencida espera entrar de novo; servidor com defeito é tentado de novo, cada vez mais espaçado (até 2 minutos).
- O que autoriza um envio automático é só a anotação gravada no aparelho. A aba lembra apenas quais fichas olhar; o que vai é o que está gravado, lido com a ficha reservada, então outra aba não manda o que já foi cancelado. Recusa e alteração da ficha retiram a anotação; se o banco do aparelho não aceitar a gravação, o cancelamento é anotado à parte, e sem nenhuma das duas a tela avisa para não fechar a página. O intervalo entre tentativas é de cada aba e recomeça ao entrar de novo.
- Só vale como recebimento a resposta que diz o que foi gravado (situação e versão). Resposta vazia ou pela metade mantém a cópia e é tentada de novo.
- Enquanto uma ficha é reenviada ela fica parada (não calcula, não salva, não muda). As outras continuam livres.
- Com uma ficha aberta, o topo tem "Recolher a lista", que dá mais altura à planilha no tablet.

Ficha sem erro, em toques: cerca de 16 na Correção e 27 na Harmonia antes; 4 agora (zero erro, um trecho de parecer, enviar, confirmar).

Limites conhecidos:

- Os trechos prontos precisam do aval da comissão antes de uso oficial.
- "Falar" usa o serviço de voz do navegador: precisa de internet e o áudio passa pelo fornecedor do navegador.
- O envio em espera fica anotado no rascunho cifrado. Se a página for fechada, ele só segue depois que a mesma pessoa entrar de novo no mesmo aparelho. Não vale para assinatura individual.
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
