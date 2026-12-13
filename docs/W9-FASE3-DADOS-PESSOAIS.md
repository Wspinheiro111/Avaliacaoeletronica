# W9 fase 3 — dados pessoais: inventário, acesso, preservação e decisões pendentes

Reauditoria de `7e0f170`, achado P2-GERAL-14. Este documento separa o que foi feito agora (técnico, sem decisão de
negócio) do que depende do Will. Nenhum dado real foi usado; nenhum gatilho de imutabilidade foi removido.

## O que a fase 3 guarda (por tabela)

| Tabela | Dado pessoal | Quem lê pela aplicação | Exclusão |
|---|---|---|---|
| `f3_inscricao.dados` | nome, par, nascimento e documento de dançarinos; nome e instrumento de músicos; patrão e instrutor | organização do evento; a própria entidade | bloqueada por gatilho |
| `f3_anexo` | autorizações de menor e comprovantes (arquivo, sha256) | organização; a própria entidade | bloqueada; "remover" só marca `removido_em` e o arquivo fica |
| `f3_documento` | cartão tradicionalista (arquivo), nº no MTG | organização; a própria entidade | bloqueada |
| `f3_documento_situacao` | situação do cartão por identidade (documento~hash) | organização; a própria entidade | bloqueada |
| `f3_substituicao` e `_anexo` | quem sai, quem entra (nome, nascimento, documento), anexos | organização; a própria entidade | bloqueada |
| `f3_cracha`, `f3_portaria_*` | nome e referência da pessoa, leituras e divergências | organização (portaria opera como coordenação nesta base); a própria entidade só imprime os seus crachás | bloqueada |
| `f3_historico` | trilha append-only; pode citar documento, nomes e chaves de identidade | organização | bloqueada |
| `f3_entidade` | nome, cidade e região da entidade (não é pessoa física) | organização; a própria entidade | bloqueada |

Outros perfis (avaliador, revisor, telão) recebem 403 nas rotas de inscrição, documentos, substituição e portaria;
o telão vê só a ordem (nome da entidade, cidade, região, horário). Downloads saem como anexo, com `nosniff` e CSP.

## Feito nesta rodada (técnico)
- `scripts/inventario-dados-pessoais.mjs`: inventário por evento, SOMENTE LEITURA e só contagens (inscrições por
  situação, pessoas nas listas, autorizações vigentes, anexos marcados como removidos mas guardados, linhas, período e
  bytes por tabela). Nunca imprime nome, documento, nascimento ou arquivo. Teste: `test/dados-pessoais.test.js`.
- Backups (P2-GERAL-12) contêm todos esses dados: `fazer-backup.sh` grava pasta 0700 e arquivos 0600; a restauração
  só ocorre em banco novo e não imprime dados.
- P2-GERAL-08 e P3-GERAL-13 reduzem uso indevido: aprovação presa à identidade e conferência histórica gravada sem o
  "onde" dos conflitos.

## Preservação dos resultados x documentos pessoais
Resultados oficiais (fase 1: fichas assinadas, classificações, manifestos; fase 3: ordem publicada e ata) não dependem
dos arquivos pessoais: a ata publicada traz entidade, posição e horário, e as fichas trazem o grupo. Por isso é
possível, tecnicamente, descartar ou anonimizar arquivos e documentos pessoais depois do prazo sem tocar nos
resultados. Como as tabelas têm exclusão bloqueada por gatilho (exigência da auditoria), o descarte exigiria um
procedimento próprio, administrativo e registrado (por exemplo, função de banco executada só pelo proprietário que
substitui o conteúdo por um marcador e grava quem, quando e por quê), sem desligar os gatilhos para os demais
caminhos. Esse procedimento NÃO foi implementado: depende das decisões abaixo.

## Decisões pendentes do Will (nada disso foi escolhido por conta própria)
1. Prazo de retenção de cada categoria: listas de dançarinos, autorizações de menor, comprovantes, cartões, crachás e
   leituras da portaria, histórico.
2. Base legal e finalidade a declarar para a entidade e responsáveis (LGPD), incluindo dados de menores.
3. Ao fim do prazo: descartar (apagar conteúdo) ou anonimizar (trocar nome e documento por pseudônimo estável)?
   O que fica de cada pessoa para a trilha de auditoria (por exemplo, só o hash da identidade)?
4. Quem autoriza o descarte (uma pessoa ou duas) e onde fica o registro administrativo.
5. Backups: por quanto tempo guardar, onde (fora da VPS) e se o descarte deve alcançar backups antigos (expiração).
6. Acesso: a organização inteira vê todos os documentos; restringir download de autorizações e cartões a quem analisa?
   Registrar cada download de documento pessoal (hoje leitura não grava nada)?
