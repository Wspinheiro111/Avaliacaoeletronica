# W9 fase 3 — perfil de portaria

Decisão do Will em 13/12/2026 (cartão "Qual caminho usar para o perfil de portaria?" → **Perfil novo na fase 1**): a fase 1
ganha o perfil `portaria`, com migração do banco e manifesto novo, e a tela 21 da fase 3 passa a ser operada por essa conta.
Entregue em PR rascunho próprio; **só vai para a VPS depois da auditoria do GPT**.

Motor, fórmulas, regulamentos e assinatura **não mudam**. A única mudança de banco na fase 1 é a lista do CHECK de perfil.

## Fase 1 — schema v9
| Onde | O quê |
|---|---|
| `src/fase1-db.js` | Migração v9 ao abrir o banco: recria `usuario` (12 passos do SQLite) com o mesmo texto e `'portaria'` no CHECK; copia as linhas, recria gatilhos e índices dela com o texto original, confere contagem e `foreign_key_check`, `user_version=9`. Recusa tabela `usuario` diferente da v8. Banco com versão > 9 continua recusado. |
| `sql/migracao-v9-perfil-portaria.sql` | Mesmo passo no PostgreSQL já publicado: confere que o CHECK é exatamente o da v8 e o troca pelo da v9. |
| `sql/migracao-v9-reverter.sql` | Volta ao CHECK da v8; recusa se houver conta de portaria ou se o CHECK não for o da v9. |
| `sql/schema-postgres-v9.json` | Manifesto novo (substitui o v8). Só o hash `restricoes` muda. |
| `src/postgres-schema.js`, `src/exportar-postgres.js`, `scripts/gerar-manifesto-postgres.mjs` | Apontam para v9. |

Na fase 1 a conta `portaria` entra (login comum) mas não acessa nenhuma rota: todas as verificações de perfil da fase 1 e da
fase 2 são listas fechadas (`avaliador`, `coordenador`, `revisor`). Teste: `test/perfil-portaria.test.js`.

O teste de isolamento da fase 2 (`sistema/fase2/test/contrato-fase1.test.js`) lista cada arquivo da fase 1 tocado. O único
arquivo com "assinatura" no nome, `test/assinatura-individual.test.js`, entra por uma exceção fechada: só pode mudar a versão
final esperada do schema (`user_version,8)` → `user_version,9)`); qualquer outra linha alterada reprova.

## Fase 3 — tela 21 com o perfil novo
- A conta `portaria` opera a tela 21: painel, grupo, ler e confirmar crachá, registrar divergência, **decidir divergência** (impedir ou
  liberar com justificativa) e liberar o grupo. A organização (`coordenador`) continua podendo fazer tudo isso.
- Só a organização: emitir crachás, criar conta de portaria e gerar novo PIN.
- **Imprimir crachás** (`GET /api/fase3/portaria/:grupo/crachas`, página `/fase3/crachas`): organização **e entidade dona
  do grupo**, como na etapa 3D (`docs/W9-FASE3-ETAPA-3D-SUBSTITUICAO-PORTARIA.md`); a conta de portaria e as outras
  entidades não imprimem. Este PR não mudou essa regra (reauditoria do PR #20, P3-020-02: a versão anterior deste texto
  dizia "só a organização", o que não corresponde ao código). Se o Will quiser impressão só pela organização, é uma regra
  de negócio nova, que tira uma permissão que a entidade já tem: precisa da decisão dele antes de mudar.
- **Lista fechada de rotas** (reauditoria do PR #20, P2-020-01): antes de qualquer rota da fase 3, `src/rotas.js`
  (`rotaDaPortaria`) confere se a conta `portaria` está numa das rotas da tela 21: `GET /api/fase3/portaria`,
  `GET /api/fase3/portaria/:grupo`, `POST .../:grupo/ler|confirmar|divergencia|liberar` e
  `POST .../:grupo/divergencias/:id/decidir`. Qualquer outra rota da fase 3 (inclusive `GET /api/fase3/substituicoes/config`,
  URLs diretas, métodos trocados e rotas inexistentes) devolve 403 `W9_FASE3_PORTARIA_FORA_DA_TELA` sem executar nada.
  As verificações internas continuam: grupo de outro evento ou inexistente segue recusado pela própria função (404).
  Os demais perfis não mudam. Testes em SQLite e PostgreSQL: `test/portaria-perfil.test.js`.
- Contas: `GET/POST /api/fase3/portaria/contas` (`nome`, `login`) e `POST /api/fase3/portaria/contas/:id/pin`. O PIN volta uma
  vez e não é guardado; o novo PIN derruba as sessões abertas da conta. Criação e novo PIN vão para o histórico.
- Tela: a organização vê o cartão "Contas da portaria"; a conta de portaria não vê emitir/imprimir crachás, contas nem os
  atalhos de inscrições e substituições.
  Grupo sem crachás (reauditoria do PR #20, P3-020-01): a organização vê "Emitir crachás deste grupo"; a portaria não vê
  o botão e recebe o aviso "Peça à organização do evento que emita os crachás deste grupo antes de conferir"
  (teste Chromium "Tela 21, grupo sem crachás").
- PostgreSQL: o papel de runtime não tem INSERT em `w9_avaliacao.usuario`. A conta é criada por
  `w9_fase3.f3_criar_conta_portaria` (SECURITY DEFINER, `search_path=pg_catalog`, só perfil `portaria`, sem quesito, evento
  existente), em `sql/fase3-postgres-v2.sql`, que exige a fase 1 v9. Manifesto `sql/schema-fase3-postgres-v2.json`
  (mudam `funcoes` e `privilegios_funcoes`). Reversão: `sql/fase3-postgres-v2-reverter.sql`.

## Deploy (só depois da auditoria)
`deploy/importar-fase3.sh` agora aplica, só o que faltar e com backup antes: fase 1 v9 → `w9_fase3` → `w9_fase3` v2 →
permissões. Com tudo aplicado, não faz nada. Ensaio local no mesmo estado da VPS (fase 1 v8 + `w9_fase3` v1): backup, v9, v2,
permissões; segunda execução sem efeito; servidor sobe e a verificação passa 9/9 + 15/15; conta de portaria criada, entra,
vê a portaria e recebe 403 na avaliação e na gestão.

### Reversão (reauditoria do PR #20, P2-020-02)
**Contas de portaria nunca são apagadas nem trocadas de perfil.** Desde a criação, a conta é citada no histórico
(`f3_historico.detalhe.usuario_id`) e, com o uso, em `f3_portaria_leitura`, `f3_portaria_divergencia` (`criado_por`,
`decidido_por`), `f3_portaria_liberacao`, `f3_historico.usuario_id` e na auditoria da fase 1 (login/logout). No PostgreSQL
parte dessas referências é conferida só na inclusão (gatilho), então apagar a conta deixaria registros sem operador.

Primeiro passo, sempre: o relatório só de leitura `sistema/fase3/sql/portaria-uso-operacional.sql`
(`psql -X -v ON_ERROR_STOP=1 -qAt -F '|' -f ...`). Ele lista cada conta de portaria com quantos registros a citam e
termina com o estado:

- **Estado A — nenhuma conta de portaria criada** (`resumo|0|0|A: ...`). Reversão estrutural permitida, nesta ordem:
  `sistema/fase3/sql/fase3-postgres-v2-reverter.sql`, `sistema/fase1/sql/migracao-v9-reverter.sql` e
  o projeto de volta ao `W9_REF` anterior. **As duas reversões conferem isso sozinhas**: ambas recusam se existir qualquer
  conta de portaria, usada ou não, e a da v2 recusa ANTES de remover a função (rodada 3, P2-020-R2-01). Cada uma faz a
  verificação e a alteração na mesma transação, depois de `LOCK TABLE w9_avaliacao.usuario IN SHARE ROW EXCLUSIVE MODE`
  (espera as escritas em andamento e bloqueia novas, com `lock_timeout` de 15 s); se houver uma escrita pendente na fila
  desse lock, também recusam. Mesmo assim, **a reversão conjunta das fases exige parar o servidor (as escritas) antes**: o
  lock protege a verificação, não substitui a parada.
- **Estado B — existe conta de portaria, usada ou não.** Não há reversão estrutural (as reversões da v2 e da v9 recusam, sem efeito). Dois
  caminhos, decididos pelo Will:
  1. **Correção progressiva (preferida).** O banco fica na v9 + v2; o problema é corrigido numa versão nova do código.
     Para tirar o acesso de uma conta enquanto isso: "Gerar novo PIN" pela organização e não entregar o PIN (as sessões
     abertas caem na hora). Leituras, divergências, decisões, liberações e histórico ficam intactos e continuam
     identificando o operador.
  2. **Restauração integral controlada** do backup feito antes do uso (o `importar-fase3.sh` faz um antes de aplicar a
     v9). Antes, guardar o estado atual como evidência com `deploy/fazer-backup.sh` e o relatório de uso; restaurar com
     `deploy/restaurar-backup.sh` num banco NOVO. **Perde tudo o que foi gravado depois do backup, em todas as fases**
     (não só a portaria): a perda tem de ser comparada e registrada antes de liberar, e o backup de evidência é preservado.

Nenhum caminho apaga registro de auditoria nem desliga gatilho de imutabilidade. SQLite (uso local) não tem reversão da
v9: vale o mesmo critério, com cópia do arquivo do banco no lugar do backup.

Demonstração em PostgreSQL 16 com registros de teste reais (leitura, confirmação, divergência, decisão e liberação feitas
pela conta de portaria): `test/restauracao.e2e.mjs`, teste "P2-020-02". O relatório acusa o estado B com as contagens; a
reversão da v9 é recusada e nada muda; os operadores continuam identificados; novo PIN derruba a sessão sem tocar nos
registros; restaurar o backup anterior ao uso perde explicitamente o uso da portaria e o histórico posterior, enquanto a
evidência restaurada guarda o estado completo.

## Testes
- Fase 1: `npm test` 167/167 (4 novos); `scripts/validar-postgres.mjs` passa; `scripts/validar-migracao-v9-postgres.mjs`
  (novo): v9 → v8 → v9 com manifestos exatos, linhas preservadas, recusas sem efeito, runtime abre e a portaria entra sem acesso.
- Fase 2: `npm test` 105 passam + 1 ignorado; `npm run test:postgres` 12/12.
- Fase 3: `npm test` 30/30; `npm run test:postgres` 33/33 (inclui a atualização v1 → v2 com reversão exata);
  `npm run test:navegador` 7/7 (novo: organização cria a conta pela tela, portaria confere e libera).
- Raiz: `npm test` 27/27.

## Pontos para a auditoria
1. Migração SQLite v9 (`migrarPerfilPortariaV9`): recriação da tabela com `legacy_alter_table`, recriação de gatilhos e
   índices, recusa de schema inesperado, idempotência quando a versão é rebaixada à mão.
2. Migração PG v9 e reversão: igualdade exata com os manifestos v8 e v9.
3. `f3_criar_conta_portaria`: SECURITY DEFINER, sem EXECUTE para PUBLIC nem papéis da Data API.
4. Escopo do perfil: a portaria decide divergências (escolha feita aqui; dá para restringir à organização se o Will preferir).
5. Exceção fechada do teste de isolamento para `assinatura-individual.test.js`.

## Adaptação à main depois da auditoria geral (13/12/2026)
O PR #21 (auditoria geral, aprovado pelo GPT na rodada 4) entrou na main (`0b05da9`) e mudou a tela 21. Com o OK do Will,
a main foi mesclada neste PR (merge `d508d44`, sem reescrever o histórico) e os 9 conflitos foram resolvidos assim:
- **Ler + confirmar** (P3-GERAL-11 da main): ler o crachá só identifica a pessoa; a entrada vale quando o operador confirma
  pessoa e documento (`POST .../confirmar` com `identidade: "confere"`). A conta `portaria` faz as duas coisas, como a
  organização. QR com etiqueta HMAC e origem (`qr`, `digitado`, `legado_nao_identificado`) valem igual para os dois perfis.
- `operaPortaria` (portaria ou coordenador) protege painel, grupo, ler, confirmar, divergência, decidir e liberar; emitir e
  imprimir crachás seguem fora da portaria (emitir, contas e PIN só com a organização; imprimir com a organização e a
  entidade dona, regra da etapa 3D).
- `deploy/importar-fase3.sh`: estrutura recuperável da main (P2-GERAL-04: backup antes de qualquer mudança, cada etapa só
  se faltar, permissões conferidas antes de gravar os marcadores) com as etapas deste PR (fase 1 v9 e `w9_fase3` v2).
  `sql/fase3-permissoes-conferir.sql` passou a conferir também `EXECUTE` em `f3_criar_conta_portaria`.
- Testes do perfil (`test/portaria-perfil.test.js` e o Chromium da tela 21 com a conta de portaria) usam o fluxo ler + confirmar.
