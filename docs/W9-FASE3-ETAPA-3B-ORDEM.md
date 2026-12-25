# W9 · Fase 3 · Etapa 3B — Ordem de apresentação (tela 19 e quadro da tela 11)

Segunda etapa da fase 3 (divisão em `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`). Parte da 3A (PR #15): esta branch sai da branch da 3A,
porque a ordem só existe com inscrições aprovadas. Não homologado, sem dados reais, sem deploy.

## O que a 3B entrega

**Organização (perfil coordenador), `/fase3/ordem`** (atalho no topo de `/fase3/inscricoes`):
- Uma ordem por modalidade e categoria, só com inscrições **aprovadas** na 3A. O retrato das aprovadas é tirado ao abrir; se aparecer nova aprovada depois, sortear, importar e publicar são recusados (`W9_FASE3_PARTICIPANTES_MUDARAM`) até a coordenação reiniciar.
- Dois modos, escolhidos ao abrir:
  - **Sorteio (rodeios):** cerimônia ao vivo, posição a posição. "Sortear próximo", "Desfazer último" (motivo obrigatório), "Trocar duas posições" por decisão da coordenação (motivo obrigatório) e "Reiniciar" (motivo obrigatório).
  - **Ordem oficial do MTG (ENART):** o sistema não sorteia. A coordenação cola da planilha ou digita, uma linha por grupo (`1; CTG X`, `1<tab>CTG X` ou só os nomes na ordem). Nome comparado sem acento e sem caixa. Todas as aprovadas exatamente uma vez, senão a importação é recusada com a lista do que não confere.
- Regra configurável por ordem (só no sorteio, e só antes do primeiro sorteio): grupos da mesma região em sequência **permitido** (padrão nos rodeios, confirmado pelo Will) ou **evitado** quando houver alternativa. Sem alternativa, a posição fica em vermelho para decisão da coordenação. Trocar duas posições refaz esse alerta (e o texto da regra) para as duas e para quem vem logo depois delas.
- **Pedidos de horário e grupos fixos no início/fim não são regra do sistema** (Will, 12/12/2026): são combinados antes e a ordem chega pronta. Se algo combinado precisar ser respeitado depois do sorteio, a coordenação usa "Trocar duas posições", com o motivo na ata.
- Horário previsto de cada posição: início + (posição − 1) × (tempo do grupo + troca), no fuso do início. Tempo e troca são informados ao abrir (ex.: 25 + 5 min).
- Representantes presentes (marcados na tela, contados na ata).
- **Publicar** exige todas as posições, grava o retrato da ordem com resumo SHA-256 e trava ordem e posições por gatilho no banco.
- **Ata** (`/fase3/ata?id=…`): evento, regras, presentes, ordem final com horários, cada passo da cerimônia (quem, quando, candidatos, índice sorteado, motivos), semente e resumo SHA-256. Sai em PDF pelo "Imprimir → Salvar como PDF" do navegador (sem biblioteca nova).

**Entidade (perfil entidade), `/fase3/inscricao`:** quadro "Ordem de apresentação" com a posição, o total e o horário previsto de cada inscrição aprovada depois da publicação; antes disso, "sorteio em andamento" ou "aguardando a ordem oficial do MTG".

**Telão (perfil telão ou organização), `/fase3/telao-ordem`:** posições já definidas, atualizadas a cada 3 s, sem a semente.

## Auditoria do sorteio

- Ao abrir, o servidor gera a semente (16 bytes aleatórios) e mostra só o **compromisso** SHA-256(semente). A semente é revelada ao publicar.
- O n-ésimo sorteio escolhe o índice `HMAC-SHA256(semente, "<id da ordem>|n") mod (nº de candidatos)`, com os candidatos (já filtrados pelas regras) em ordem crescente de id. A ata guarda n, os candidatos e o índice de cada sorteio, então qualquer pessoa refaz o sorteio com a semente revelada.
- O contador n nunca volta: depois de desfazer, o próximo sorteio usa outro n, e o desfazer (com motivo) fica na ata.
- Reiniciar troca a semente e revela a anterior na ata.
- Registro `f3_ordem_registro` só aceita inclusão.
- **Dupla autorização (reauditoria P2-GERAL-09, decisão do Will em 13/12):** desfazer, trocar posições e reiniciar só valem com um **segundo responsável**, outro coordenador do mesmo evento, que digita o próprio login e PIN na tela (quadro "Segundo responsável"), além da justificativa (3 a 500 caracteres). O servidor confere o PIN com a mesma função do login da fase 1, numa transação própria limitada a 5 tentativas por login a cada 10 minutos (tabela `tentativa_login`, chave `f3-segundo:`; a tentativa errada fica contada), e reconfere a conta (mesmo perfil, mesmo PIN, outra pessoa) dentro da transação da ação. Recusas: 400/422/429/409 com `W9_FASE3_SEGUNDO_RESPONSAVEL`. A ata e o retrato publicado guardam quem autorizou (id e nome, nunca o PIN). Não há limite fixo de reinícios. Sortear e publicar seguem só com o coordenador logado; a importação do MTG não muda; a ordem publicada continua travada.
- **Operação:** o evento precisa de pelo menos **duas contas de coordenador** (o `provisionar` da fase 1 já aceita várias). A demonstração na VPS tem só `coord`: sem uma segunda conta, desfazer, trocar e reiniciar ficam indisponíveis lá.
- O retrato publicado (coberto pelo SHA-256) traz `cerimonia`: a sequência completa de sorteios (n, posição, candidatos, índice, regra, alerta, `vigente` falso para os descartados), desfazeres, trocas e reinícios, na ordem em que aconteceram. Com as sementes reveladas (a anterior em cada reinício, a última na publicação) a cerimônia inteira pode ser refeita. **Rodada 4 (P3-GERAL-18):** a sequência começa na abertura (compromisso inicial, participantes com a região usada pela regra, regras) e inclui cada ajuste (regras, horários, presentes); cada reinício guarda os participantes da nova rodada. `reconstruirCerimonia` (`src/sorteio.js`) e `node scripts/reconstruir-ordem.mjs <retrato.json>` refazem candidatos, índices, sorteados e a ordem final só a partir do retrato, conferindo cada compromisso com a semente revelada. Ordens abertas antes desta versão usam `participantesDados` do retrato (região na publicação) como referência.

## API (todas sob a sessão da fase 1)

| Método | Rota | Perfil |
|---|---|---|
| GET/POST | `/api/fase3/ordens` | coordenador |
| GET/PUT | `/api/fase3/ordens/:id` | coordenador |
| POST | `/api/fase3/ordens/:id/sortear`, `/importar`, `/publicar` | coordenador |
| POST | `/api/fase3/ordens/:id/desfazer`, `/trocar`, `/reiniciar` | coordenador + `segundo: { login, pin }` de outro coordenador, e `motivo` |
| GET | `/api/fase3/minha-ordem` | entidade |
| GET | `/api/fase3/telao/ordens` | telão, coordenador |

Toda escrita informa a `versao` lida (409 `W9_FASE3_CONFLITO` se mudou) e relê a sessão dentro da transação, como na 3A.

## Dados

Tabelas novas, **somente SQLite** (PostgreSQL continua recusado com `W9_FASE3_PG_PENDENTE`, aguardando alinhamento):
`f3_ordem` (uma por evento, modalidade e categoria; publicada é imutável), `f3_ordem_posicao` (gatilhos travam inclusão, alteração e exclusão depois de publicar), `f3_ordem_registro` (append-only).
Nenhuma tabela das fases 1 e 2 foi alterada. Motor, fórmulas, regulamentos, assinatura, PostgreSQL e Supabase intactos (`MOTOR.sha256` confere).

## Como rodar

```
cd sistema/fase3
npm test                  # 21 testes (6 da 3B)
npm run test:navegador    # 3 testes em Chromium (1 da 3B: tela 19, ata, telão e posição na tela da entidade)
npm run start:demo        # demo sintética: 7 grupos aprovados para a cerimônia, porta 8093
```

## Fica para depois (precisa de decisão ou de outra etapa)

- "Entrada/saída depois da dança": exige amarrar a agenda de duas modalidades; fica para quando a regra for confirmada.
- Aviso à entidade por WhatsApp (último item do plano). Hoje a entidade vê a posição ao abrir a tela.
- Levar a ordem publicada para a coordenação ao vivo da fase 2 ("próximo grupo" hoje diz que a ordem é da fase 3): exige mexer na fase 2.
- Sorteio das danças por bloco e escala de avaliadores com conflito de RT (resto da tela 11): fora da 3B.
- PostgreSQL e sincronização com o central.
