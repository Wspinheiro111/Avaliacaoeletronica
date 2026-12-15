# W9 · Fase 3 · Etapa 3D — Substituição de dançarino (tela 22) e portaria (tela 21)

Quarta etapa da fase 3 (divisão em `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`). Sai da branch da 3C (PR #17), porque a substituição
muda a lista de quem precisa de cartão tradicionalista e a portaria confere essa lista. Não homologado, sem dados reais, sem deploy.

## Decisões que valem aqui

- Will (04/12/2026): a categoria **não** é validada pela idade. A idade só exige a **autorização do responsável** de quem tem menos de 18 anos na data de referência. A substituição segue a mesma regra.
- Will (12/12/2026): o único documento do grupo é o cartão tradicionalista, um por dançarino, com o nº no MTG (3C). Quem entra numa substituição passa a precisar do cartão dele.
- **Atualizado em 13/12/2026:** a fase 1 ganhou o perfil `portaria` (schema v9, escolha do Will). A tela 21 é operada pela conta de portaria ou pela organização; emitir crachás e cuidar das contas segue só com a organização. Detalhes em `docs/W9-FASE3-PERFIL-PORTARIA.md`. (Texto original: não havia perfil de portaria; a organização operava a portaria.)

## Lista vigente do grupo

A inscrição aprovada continua imutável (gatilho da 3A). A lista **vigente** é a da inscrição com as substituições **aprovadas** aplicadas em ordem (`src/vigente.js`): quem sai é trocado, no mesmo lugar, por quem entrou. Ela é usada:
- pelos cartões da 3C (o cartão de quem entrou passa a ser pedido; o de quem saiu deixa de aparecer, mas continua guardado);
- pela conferência de "dançarino em outro grupo da mesma categoria" (3A e 3D): quem saiu deixa de conflitar e quem entrou passa a conflitar;
- pelos crachás da portaria.

## Substituição de dançarino (tela 22)

**Entidade, quadro "Substituição de dançarino" em `/fase3/inscricao`** (só em inscrição aprovada; antes disso a entidade corrige a própria lista):
- Escolhe quem sai (lista vigente), informa quem entra (nome, par, nascimento, documento), o motivo e, se for o caso, a autorização do responsável e um comprovante do motivo (PDF, JPG ou PNG até 1 MB cada).
- Vê os pedidos com a situação: **em análise**, **aguardando entidade** (ajuste pedido, com a mensagem da organização), **aprovada** ou **cancelada**, e o que falta corrigir. Pode cancelar pedido aberto.
- Pedido em "aguardando entidade" é corrigido com um pedido novo para o mesmo dançarino, que cancela o anterior (o pedido é imutável depois de criado).
- Atalho "Crachás para imprimir".

**Organização, `/fase3/substituicoes`:** totais por situação, prazo, limite por grupo (editável), tabela Grupo · Sai · Entra · Motivo · Anexo · Situação e, ao lado, a conferência automática:

| Item | Efeito |
|---|---|
| Quem sai está na lista atual do grupo | bloqueia se já saiu |
| Dados e documento de quem entra | bloqueia se incompletos |
| Quem entra ainda não está neste grupo | bloqueia |
| Mesma função (peão por peão, prenda por prenda) | bloqueia se a modalidade exige pares iguais; senão só avisa |
| Não está em outro grupo da mesma categoria | bloqueia (a organização vê qual grupo; a entidade não) |
| Autorização do responsável (menor de 18) | bloqueia sem o anexo |
| Dentro do prazo (`prazos.substituicao` da configuração da 3A) | fora do prazo o pedido entra marcado e só é aprovado com a justificativa aceita no parecer |
| Substituições do grupo contra o limite | bloqueia ao atingir o limite (vazio = sem limite) |

Ações: **Pedir ajuste** (mensagem obrigatória) e **Aprovar** (só sem bloqueios; parecer opcional, obrigatório fora do prazo).
Ao aprovar: a lista vigente muda, o cartão de quem entrou passa a ser pedido na 3C, os crachás já emitidos são atualizados (quem saiu fica inativo, quem entrou ganha um) e o histórico grava quem saiu, quem entrou, quando e por quem.

## Portaria (tela 21)

**Crachás:** um por pessoa da lista vigente (patrão, instrutor, dançarinos, músicos), com número sequencial no evento e código `W9-CRACHA:0412` em QR. A organização emite em `/fase3/portaria` ("Emitir crachás"); emitir de novo não duplica. A entidade dona e a organização imprimem em `/fase3/crachas?inscricao=…` (QR desenhado na página a partir da matriz que o servidor gera). O QR usa o gerador já empacotado na fase 1 (`fase1/vendor/qr`, licença Apache), só para leitura: é a única importação da fase 3 fora de `src/` das fases 1 e 2, e o teste de isolamento aceita exatamente essas duas linhas em `src/portaria.js`.

**Conferência em `/fase3/portaria`:** lista dos grupos aprovados (conferidos, divergências, liberado). No grupo escolhido:
- "Ler crachá (QR)": leitor que digita o código e Enter, ou o número digitado. Resultado: **conferido**, **já conferido**, ou **não consta na lista** (crachá de quem saiu numa substituição) que abre uma divergência. Crachá de outro grupo é recusado com o nome do grupo.
- Tabela Crachá · Nome · Função · Situação (conferido / aguardando / não consta na lista).
- Cartão de divergência: **Ver substituição**, **Impedir entrada** ou **Liberar com justificativa** (obrigatória). Também dá para registrar divergência à mão (ex.: pessoa sem crachá).
- **Liberar grupo para o tablado**: só sem divergência aberta; se faltar crachá conferido, exige observação. Fica registrado com o resumo (conferidos, ausentes, impedidos, liberados com justificativa) e fecha a portaria do grupo.

## API (todas sob a sessão da fase 1)

| Método | Rota | Perfil |
|---|---|---|
| GET | `/api/fase3/inscricoes/:id/substituicoes` | entidade dona, coordenador |
| POST | `/api/fase3/inscricoes/:id/substituicoes` (`sai`, `entra` {nome, par, nascimento, documento}, `motivo`, `anexos` [{tipo, nome, mime, conteudo}]) | entidade |
| POST | `/api/fase3/substituicoes/:id/cancelar` (`versao`) | entidade |
| POST | `/api/fase3/substituicoes/:id/ajuste` (`versao`, `mensagem`) | coordenador |
| POST | `/api/fase3/substituicoes/:id/aprovar` (`versao`, `mensagem` ou `null`) | coordenador |
| GET | `/api/fase3/substituicoes` | coordenador (painel) |
| GET/PUT | `/api/fase3/substituicoes/config` (`limite` ou `null`, `versao`) | coordenador |
| GET | `/api/fase3/substituicoes/anexos/:anexoId` | entidade dona, coordenador |
| GET | `/api/fase3/portaria` | portaria, coordenador (painel) |
| POST | `/api/fase3/portaria/crachas` (`inscricao_id` ou `null` para todas) | coordenador |
| GET | `/api/fase3/portaria/:inscricaoId` | portaria, coordenador |
| GET | `/api/fase3/portaria/:inscricaoId/crachas` | entidade dona, coordenador (impressão) |
| POST | `/api/fase3/portaria/:inscricaoId/ler` (`codigo`) | portaria, coordenador |
| POST | `/api/fase3/portaria/:inscricaoId/divergencia` (`nome`, `detalhe`) | portaria, coordenador |
| POST | `/api/fase3/portaria/:inscricaoId/divergencias/:id/decidir` (`acao` impedir/liberar, `justificativa`) | portaria, coordenador |
| POST | `/api/fase3/portaria/:inscricaoId/liberar` (`observacao` ou `null`) | portaria, coordenador |

Conflito de versão: 409 `W9_FASE3_CONFLITO`. Regra da substituição: 409/422 `W9_FASE3_SUBSTITUICAO` (422 traz os itens bloqueantes em `detalhes`). Regra da portaria: 409/422 `W9_FASE3_PORTARIA`.

## Dados

Tabelas novas, **somente SQLite** (PostgreSQL continua recusado com `W9_FASE3_PG_PENDENTE`, aguardando alinhamento):
- `f3_substituicao`: pedido (quem sai, quem entra, motivo, situação, fora do prazo, versão, sequência quando aprovado). Conteúdo imutável; decidido (aprovado/cancelado) imutável; sem apagar; versão de 1 em 1.
- `f3_substituicao_anexo`: autorização e comprovante, com sha256; sem alterar nem apagar.
- `f3_substituicao_config`: limite por grupo (vazio = sem limite), com versão.
- `f3_cracha`: crachá por pessoa; identidade imutável; inativado nunca volta nem é apagado; um ativo por pessoa no grupo.
- `f3_portaria_leitura` (só inclusão), `f3_portaria_divergencia` (decidida é imutável), `f3_portaria_liberacao` (imutável).
- Toda ação grava em `f3_historico` (append-only, da 3A): `substituicao_pedida`, `substituicao_ajuste`, `substituicao_cancelada`, `substituicao_aprovada`, `substituicao_limite`, `crachas_atualizados`, `portaria_conferido`, `portaria_divergencia`, `portaria_divergencia_impedida`, `portaria_divergencia_liberada`, `portaria_grupo_liberado`.

Nenhuma tabela das fases 1 e 2 foi alterada. Mudanças em arquivos das etapas anteriores da fase 3:
- `src/documento.js` (3C): a lista de cartões usa a lista vigente.
- `src/inscricao.js` (3A): a conferência de "outro grupo da mesma categoria" usa a lista vigente dos outros grupos; `mapaConflitos`, `somenteEntidade` e `entidadeDe` passaram a ser exportados. Sem substituição aprovada, o resultado é o mesmo de antes.
- `test/servidor.test.js`: a exceção do QR no teste de isolamento.

## Como rodar

```
cd sistema/fase3
npm test                  # 28 testes (4 da 3D)
npm run test:navegador    # 6 testes em Chromium (2 da 3D: substituição com ajuste e aprovação; portaria com divergência, liberação e crachás com QR)
npm run start:demo        # demo sintética com um pedido em análise, um aprovado e crachás emitidos, porta 8093
```

## Fica para depois (precisa de decisão ou de outra etapa)

- Perfil próprio de portaria (ou fiscal) na fase 1, para não usar a conta da organização na entrada.
- Avisar a coordenação ao vivo e o cronômetro da fase 2 quando o grupo é liberado para o tablado.
- Leitura do QR pela câmera do celular (hoje: leitor que digita o código, ou o número digitado).
- Termo de responsabilidade do grupo (saiu da 3C por decisão do Will; se voltar, a substituição deve atualizá-lo).
- PostgreSQL e sincronização com o central.
