# W9 Avaliação Eletrônica

# Plano do sistema de avaliação eletrônica (ENART e rodeios)

Telas de referência: `06-prototipos/` (01 a 26). Funções detalhadas: `06-prototipos/ESPECIFICACAO-funcionalidades.md`.
Decisões do Will até aqui: soma das notas (sem média); descritivo em Interpretação e Harmonia; revisor por quesito vê só seus avaliadores; coordenador geral em tempo real; inscrição e sorteio no sistema; rodeios podem ter grupos da mesma RT em sequência; no ENART o sorteio é do MTG (só importar); **WhatsApp fica para o fim**.

## Módulos
| # | Módulo | Telas | Fase |
|---|---|---|---|
| A | Núcleo de avaliação: planilhas do avaliador (Correção, Harmonia, Interpretação, Música, Entrada/Saída, Indumentária) | 01–06 | 1 |
| B | Cálculo e apuração: soma, descarte por dança, descontos, desempate, PDF no layout atual | 07 | 1 |
| C | Banco das danças e regras (faixas de desconto por painel) | 15 | 1 |
| D | Acesso por perfil e logs | 10 | 1 |
| E | Revisor por quesito | 08 | 2 |
| F | Coordenação geral em tempo real | 09 | 2 |
| G | Modo rodeio (configuração do evento) | 16 | 2 |
| H | Inscrição das entidades e gestão das inscrições | 17, 18 | 3 |
| I | Sorteio da ordem (rodeios) e importação da ordem do MTG | 11, 19 | 3 |
| J | Documentos do grupo (pesquisa, proposta, termo, letras) | 23 | 3 |
| K | Substituição de dançarino e portaria | 22, 21 | 3 |
| L | Telão, ficha da entidade e recurso | 12, 13 | 4 |
| M | Gravação oficial ligada ao grupo | 24 | 4 |
| N | Histórico de avaliadores e relatório pós-evento | 14, 26 | 5 |
| O | Calendário e classificação do circuito | 25 | 5 |
| P | Avisos e chamada dos grupos (WhatsApp) | 20 | **6, por último** |

## Fases
1. **Núcleo (MVP de avaliação):** A, B, C, D. Já permite fazer um rodeio pequeno do início ao fim com notas e resultado em PDF.
2. **Revisão e controle:** E, F, G. Revisor, coordenação em tempo real e rodeio configurável.
3. **Antes do evento:** H, I, J, K. Inscrição, sorteio, documentos, substituição e portaria.
4. **Depois da apresentação:** L, M. Telão, ficha, recurso e vídeo.
5. **Gestão:** N, O. Histórico, relatório e circuito.
6. **Comunicação:** P. WhatsApp e demais avisos.

## Entidades principais (modelo de dados)
Evento · Etapa/Modalidade/Categoria · Entidade (RT, patrão, instrutor) · Inscrição · Dançarino · Músico · Grupo · Dança (versão do painel, itens, faixas) · Sorteio/Ordem · Avaliador · Escala · Planilha (por quesito, grupo e dança) · Lançamento (item, valor, descritivo, minuto do vídeo) · Nota (calculada, válida ou descartada) · Revisão (pendência, comentário, decisão) · Desconto de grupo (IND, TPO, REG) · Resultado · Recurso · Documento · Vídeo · Log de auditoria.

## Regras de cálculo a implementar e testar
- Nota da dança = Correção (3,00 − descontos) + Harmonia (2,00 − descontos + bônus, teto 2,00) + Interpretação ((A + B) ÷ 4 − C) + Música (1,00 − descontos).
- Nota final = soma de todas as notas válidas dos avaliadores nas 3 danças + música − IND − TPO − REG. Interpretação com 5 avaliadores descarta a maior e a menor por dança.
- Entrada/saída: soma de 3 avaliadores − D.Ind (máx. 30).
- Desempate: correção, interpretação, harmonia, música. Notas com 3 decimais.
- Testes automáticos com os 4 PDFs de resultado como gabarito (05-modelos-resultados).

## Tecnologia recomendada
- **App web instalável (PWA)** para tablet, funcionando offline, com sincronização para um servidor local no notebook da coordenação e cópia na nuvem.
- Backend com banco relacional (PostgreSQL) e atualização em tempo real para revisor e coordenador.
- Painéis de revisão, coordenação, inscrição e sorteio no mesmo sistema, por perfil.
- Exportação PDF e Excel no layout atual do Sistema Avaliar.

## Riscos e cuidados
- Internet instável no evento: por isso offline-first e servidor local.
- Regras que mudam todo ano: banco das danças e versão de painel, sem mexer em código.
- Confiança dos avaliadores: notas cegas, histórico de alterações e nada some.
- Dados pessoais (dançarinos, menores): acesso por perfil e LGPD.
- Gravações: tamanho dos arquivos e prazo de guarda.

## Pontos a confirmar com o MTG ou o Will
1. Nota de música: um avaliador ou média de vários?
2. Regras e prazo de recurso, e quem decide.
3. Descritivo obrigatório em todos os itens ou só onde há desconto.
4. Entidade pode ver o nome dos avaliadores?
5. Taxas, elegibilidade e limites de substituição de dançarino.
6. Pedidos de horário e grupos fixos no início/fim nos rodeios.
7. Regra real do circuito (pontos e vagas).

## Primeiro passo
Construir a fase 1: banco das danças com as danças sorteadas de 2026, planilha do avaliador (Correção primeiro) e o cálculo da nota, validando contra os resultados oficiais.
