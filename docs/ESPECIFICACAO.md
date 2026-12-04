# W9 Avaliação Eletrônica

# Sistema de avaliação eletrônica ENART / Rodeios — funcionalidades (rascunho para revisão)

Telas de referência: pasta `06-prototipos/` (01 a 16). Valores nas telas são exemplos.

## 1. Perfis e acesso (tela 10)
- Perfis: avaliador, revisor, coordenador geral, entidade, telão.
- Avaliador: entra com código pessoal de 6 dígitos ou QR do crachá, válido só no evento. Vê só o quesito e a etapa da escala. **Notas cegas**: não vê as notas dos colegas até enviar a sua.
- Revisor: vê só os avaliadores do seu quesito (tela 08).
- Coordenador: vê tudo, homologa (tela 09).
- Entidade: só vê a própria ficha, depois da homologação (tela 13).
- Telão: só resultado homologado (tela 12).
- Toda ação (entrada, lançamento, alteração, devolução, homologação) vai para o histórico com quem, quando e valor anterior.

## 2. Preparação do evento
- **Banco das danças (tela 15):** cadastro único de cada dança: ciclo, tipo, tempo (20 ou 25 min), nº mínimo de vezes, itens da transcrição, quem erra, faixa de desconto e valores fixos. Versionado por painel técnico; eventos encerrados mantêm a versão usada. As planilhas dos tablets se atualizam sozinhas.
- **Sorteio e escala (tela 11):** sorteio das danças por bloco com ata (data, hora, PDF), ordem de apresentação e escala de avaliadores por quesito. Alerta de conflito (avaliador da mesma RT do grupo) com sugestão de substituto. Cada avaliador recebe só o próprio quesito.
- **Modo rodeio (tela 16):** mesma base, configurável: modalidades, categorias, nº de avaliadores por quesito, revisor ligado/desligado, tempo por grupo, notas cegas, telão, recurso. O descarte da maior e menor nota liga sozinho com mais de 3 avaliadores. Pode duplicar a configuração de um rodeio anterior.

## 3. Planilhas do avaliador (telas 01 a 06)
- Correção: Z (zero erro) ou desconto por item, com quem errou, gravidade e valor fixo quando houver. Parecer obrigatório.
- Harmonia: descontos em milésimos por item e figura; bônus de valorização até +0,030, com teto de 2,000. Descritivo em cada desconto e parecer da dança montado a partir deles (editável).
- Interpretação: 9 itens (0 a 4), cálculo (A + B) ÷ 4 − C automático, descritivo por item e parecer obrigatório. Nota máxima pede justificativa.
- Música: CM, HC e EM com instrumento, parte e compasso. Checagens automáticas de letra, instrumentos e ritmo.
- Entrada e saída: 4 itens de 0 a 10 com média, proposta coreográfica na tela e conferência de regulamento.
- Indumentária: 4 quesitos (3, 2, 3, 2) e fiscalização de pilcha com foto (até −2,00 na nota final).
- Em todas: trava de valores fora da faixa, funciona sem internet, salva no tablet.

## 4. Revisão e coordenação (telas 08 e 09)
- Revisor: tabela com os avaliadores do quesito (nota, A/B/C, desvio da média, descritivos, vídeo); fila de pendências (desvio alto, nota máxima sem justificativa, desconto a conferir); comenta, mantém ou devolve ao avaliador. Só libera o quesito do grupo quando não há pendência.
- Coordenador: números do evento, mapa grupo × quesito, classificação ao vivo ("parcial" ou "final"), grupo no tablado com cronômetro, alertas, situação dos revisores e homologação.
- Desconto de tempo (TPO) automático pelo cronômetro (−1,00 por minuto ou fração).

## 5. Cálculo do resultado
- Soma de todas as notas válidas de todos os avaliadores nas 3 danças (correção + interpretação + harmonia) + música − IND − TPO − REG. Sem média.
- Interpretação com 5 avaliadores: descarta a maior e a menor **por dança**.
- Desempate: correção, interpretação, harmonia, música. Notas com 3 decimais.
- Entrada/saída: concurso separado, soma de 3 avaliadores − D.Ind (máx. 30).
- Resultado exportável em PDF no layout atual do Sistema Avaliar, Excel e ficha por entidade.

## 6. Pós-resultado (telas 12 a 14)
- Telão público com resultados homologados.
- Ficha da entidade com notas por dança, pareceres (avaliadores como Av.1, Av.2…) e QR.
- Recurso da entidade dentro do prazo, com trecho do vídeo; o revisor responde no sistema.
- Histórico do avaliador: desvio médio, consistência, descritivos, recursos aceitos; filtros mínimos para a escala.

## 7. Infraestrutura
- Tablet offline-first; notebook da coordenação como servidor local na rede do evento; cópia na nuvem quando houver internet.
- Relógio sincronizado; bateria e conexão visíveis.

## 8. Inscrição nos eventos (telas 17 e 18)
- **Portal da entidade** em 6 etapas: entidade, modalidades, grupo e dançarinos, documentos, pagamento e conferência.
- Cadastro do grupo: dançarinos (nome, par peão/prenda, nascimento, documento), músicos, patrão e instrutor. Importa planilha ou copia do evento anterior.
- **Conferência automática do regulamento:** nº mínimo e máximo de dançarinos, peões e prendas em número igual, nº de músicos, dançarino em dois grupos da mesma categoria, categoria pela idade em uma data de corte, autorização de menores, entidade em dia.
- Taxas e pagamento configuráveis por evento; comprovante anexado ou baixa automática.
- **Painel da organização:** inscrições por situação (aprovado, em análise, pendência), análise com mensagem de devolução à entidade, aprovação, prazos (inscrição, substituição de dançarino, entrega da pesquisa de indumentária, sorteio).
- Só inscrição aprovada entra no sorteio.

## 9. Sorteio da ordem de apresentação (tela 19)
- Cerimônia ao vivo, transmitida no telão: o sistema sorteia a posição de cada grupo aprovado, com opção de desfazer o último.
- **Regras configuráveis** por evento: **rodeios:** grupos da mesma RT podem ficar em sequência (confirmado pelo Will); entrada/saída depois da dança, pedidos de horário (viagem, menores), grupos fixos no início ou no fim. O que não couber nas regras vai para decisão da coordenação.
- Horário previsto de cada grupo calculado pelo tempo da dança (20 ou 25 min) mais troca de grupo.
- Auditoria: semente do sorteio, representantes presentes, ata em PDF. A ordem fica travada ao publicar e cada entidade recebe a posição no celular.
- **ENART:** o sorteio da ordem é feito pelo MTG. O sistema não sorteia: a coordenação importa a ordem oficial (planilha ou digitação) e o resto segue igual (horário previsto, publicação, aviso à entidade).
- Falta confirmar as regras de pedidos de horário e de grupos fixos no início ou no fim nos rodeios.

## 10. Mais ideias (a validar)
- Chamada do grupo ao tablado: aviso no celular da entidade quando faltam 3 grupos.
- Controle de portaria: conferência de crachá e do dançarino contra a lista da inscrição, no dia do evento.
- Substituição de dançarino pelo sistema, com prazo e justificativa registrados.
- Pesquisa de indumentária, proposta coreográfica e termo de objetos enviados no sistema, com prazo e aprovação.
- Gravação oficial de cada apresentação ligada ao grupo e ao horário, para o revisor e o recurso.
- Calendário do circuito: pontos de cada rodeio classificam para as fases (Inter-Regional, Final, Finalíssima).
- Relatório pós-evento da organização: tempos, atrasos, pendências, desempenho da comissão.
- Aviso por WhatsApp para entidades (inscrição aprovada, ordem sorteada, resultado homologado).

## Pontos a confirmar
- A nota de música no ENART é de um avaliador ou média de vários?
- Prazo e regras reais de recurso e quem decide.
- Se o descritivo deve ser obrigatório em todos os itens ou só onde há desconto.
- Se o nome dos avaliadores pode aparecer à entidade ou só Av.1, Av.2…
- Regras dos pedidos de horário e de grupos fixos no início/fim nos rodeios.
- Valores e regras de taxas de inscrição, elegibilidade e substituição de dançarino.

## Decisões confirmadas pelo Will (04/12/2026)
- Bônus só onde existe na planilha oficial: a valorização harmônica (até +0,030) fica na Harmonia; nenhum outro quesito tem bônus.
- Por evento e por quesito: somar as notas dos avaliadores ou fazer a média pela quantidade deles; sempre 3 casas decimais.
- Descritivo obrigatório em todas as planilhas, em geral em cada desconto. Na Harmonia costuma ficar vazio, mas o campo existe. Pré-opções, digitação e ditado por áudio com transcrição.
- A entidade vê o nome real dos avaliadores (nada de Av.1, Av.2).
- Recurso é na hora, sem prazo.
- Pedido de horário existe, em geral para dançar antes; depende do regulamento do evento, então é configurável.
- Inscrição: só a lista de categorias (mirim, juvenil, adulta, chiru, veterana, vaqueano), sem validar idade; a coordenação do evento confere. Validação de idade fica para uma fase posterior. Taxas configuráveis por evento.
- Secretaria do CTG: só vê resultados, imprime e acessa uma pasta com as planilhas abertas, onde dá o "ok". O resto é a equipe: avaliadores e coordenador de avaliação.
- Hospedagem provável: Hostinger. Primeira versão pronta no máximo em janeiro/2027.
- Em aberto: regras de sorteio do rodeio.
- Entidade: nome, cidade, região e estado em todo cadastro e em toda planilha. Objetivo do Will: vender o sistema em nível Brasil, então região e estado são genéricos (não só as RTs do RS) e o modelo de dados é multi-organização (MTG-RS e outros movimentos, cada um com seu regulamento).
- Cabeçalho de toda planilha traz também o evento: nome, entidade promotora, cidade, região, MTG e estado (ex.: MTG-RS, MTG-SC). Evento pertence a uma organização/MTG com estado.
- Primeira versão inclui: (1) planilha impressa idêntica ao modelo oficial do MTG, com QR de autenticidade que confere se a nota foi alterada; (2) assinatura digital do avaliador, que trava a nota ao enviar, com nome e horário. Descontos sem descritivo bloqueiam a assinatura.
- Modelo de dados preparado para regulamento versionado por organização (cada evento aponta para uma versão), ainda sem uso.
- Repositório é público: sem dados reais de grupos e sem imagens.
