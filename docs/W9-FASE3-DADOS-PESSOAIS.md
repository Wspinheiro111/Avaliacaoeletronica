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
- `scripts/inventario-dados-pessoais.mjs`: inventário por evento, só contagens (inscrições por
  situação, pessoas nas listas, autorizações, anexos marcados como removidos mas guardados, linhas, período e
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

## Rodada 3 (reauditoria de `c7de1cc`): técnico feito
- O inventário é de fato SOMENTE LEITURA. A CLI não usa mais `openConfiguredDb` nem `instalarFase3` no SQLite (que
  criavam um arquivo de 450 KB num caminho inexistente): exige que o arquivo exista, abre em `readOnly`, confere tabelas e
  colunas e recusa schema incompleto sem alterar o arquivo (nem `-wal`/`-shm`). No PostgreSQL o runtime abre com os
  manifestos conferidos, o schema `w9_fase3` é só verificado e a leitura roda numa transação de leitura; banco
  inexistente ou sem os schemas é recusado.
- Autorizações de menor separadas: **guardadas** (todas), **vigentes** (presas à identidade de quem está hoje na lista
  vigente, já com substituições aprovadas), **obsoletas** (não removidas, mas de identidade que saiu da lista: dados
  mudaram, substituição ou referência legada) e **removidas** (marcadas pela entidade, arquivo guardado); as anexadas a
  pedidos de substituição aparecem à parte.
- Testes: `test/dados-pessoais.test.js` (SQLite e PG16).

## Proposta de política (rodada 3): retenção, acesso, downloads, descarte e backups
Diretrizes do auditor. **Prazo decidido pelo Will em 13/12/2026: guardar tudo até 31/12 do ano corrente** (o ano do
evento); depois dessa data, descarte ou anonimização com registro. Esse prazo substitui a sugestão de 90 dias que
tinha sido dada. **Nada disto está ativo** e nenhum dado foi apagado: não há descarte automático, nenhum gatilho foi
alterado, e a base legal (LGPD) continua pendente de validação por advogado antes de ativar.

| Categoria | Diretriz | Prazo e regra (prazo decidido pelo Will; implementação pendente) |
|---|---|---|
| Resultados (fichas assinadas, classificações, manifestos, ordem publicada, ata, históricos) | preservados | guardar sem prazo: são o registro oficial e não dependem dos arquivos pessoais |
| Documentos pessoais (cartões, comprovantes, listas com nascimento e documento) | limitados à finalidade | guardar até 31/12 do ano corrente; depois, descarte ou anonimização autorizada e registrada |
| Dados e autorizações de menores | acesso restrito | só a coordenação abre (sugestão, a confirmar); guardar até 31/12 do ano corrente, depois descarte ou anonimização registrada |
| Downloads de documento pessoal | registrados | gravar quem baixou, quando e para quê (finalidade numa lista curta); o próprio registro de downloads, por conter dados pessoais, segue até 31/12 do ano corrente; hoje a leitura não grava nada |
| Descarte | autorizado e auditado | procedimento administrativo do proprietário do banco, com autorização do responsável, que troca o conteúdo por um marcador e grava quem, quando, por quê e o sha256 do que saiu; nunca desligando os gatilhos para os demais caminhos |
| Backups | com expiração | backups com dados pessoais valem até 31/12 do ano corrente e expiram junto (descarte registrado); a rotina diária de 30 dias continua sugestão |
| Base legal | validada juridicamente | finalidade e base legal declaradas à entidade e aos responsáveis, revistas por advogado antes de ativar |

Implementação prevista depois da confirmação (cada item com teste, em PR próprio): registro de download (tabela
append-only `f3_download` e rota que exige finalidade), restrição dos documentos de menores à coordenação, função de
descarte do proprietário com registro, e rotina de expiração de backups em `deploy/`.

## Decisões pendentes do Will (nada disso foi escolhido por conta própria)
1. ~~Prazo de retenção~~ **decidido em 13/12: tudo com dado pessoal até 31/12 do ano corrente** (listas de dançarinos,
   autorizações de menor, comprovantes, cartões, crachás e leituras da portaria, downloads e backups). Falta só implementar.
2. Base legal e finalidade a declarar para a entidade e responsáveis (LGPD), incluindo dados de menores.
3. Ao fim do prazo: descartar (apagar conteúdo) ou anonimizar (trocar nome e documento por pseudônimo estável)?
   O que fica de cada pessoa para a trilha de auditoria (por exemplo, só o hash da identidade)?
4. Quem autoriza o descarte (uma pessoa ou duas) e onde fica o registro administrativo.
5. Backups: por quanto tempo guardar, onde (fora da VPS) e se o descarte deve alcançar backups antigos (expiração).
6. Acesso: a organização inteira vê todos os documentos; restringir download de autorizações e cartões a quem analisa?
   Registrar cada download de documento pessoal (hoje leitura não grava nada)?
