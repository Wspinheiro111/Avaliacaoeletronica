# W9 · Fase 3 · Etapa 3B — Ordem de apresentação (tela 19 e quadro da tela 11)

Segunda etapa da fase 3 (divisão em `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`). Parte da 3A (PR #15): esta branch sai da branch da 3A,
porque a ordem só existe com inscrições aprovadas. Não homologado, sem dados reais, sem deploy.

## O que a 3B entrega

**Organização (perfil coordenador), `/fase3/ordem`** (atalho no topo de `/fase3/inscricoes`):
- Uma ordem por modalidade e categoria, só com inscrições **aprovadas** na 3A. O retrato das aprovadas é tirado ao abrir; se aparecer nova aprovada depois, sortear, importar e publicar são recusados (`W9_FASE3_PARTICIPANTES_MUDARAM`) até a coordenação reiniciar.
- Dois modos, escolhidos ao abrir:
  - **Sorteio (rodeios):** cerimônia ao vivo, posição a posição. "Sortear próximo", "Desfazer último" (motivo obrigatório), "Trocar duas posições" por decisão da coordenação (motivo obrigatório) e "Reiniciar" (motivo obrigatório).
  - **Ordem oficial do MTG (ENART):** o sistema não sorteia. A coordenação cola da planilha ou digita, uma linha por grupo (`1; CTG X`, `1<tab>CTG X` ou só os nomes na ordem). Nome comparado sem acento e sem caixa. Todas as aprovadas exatamente uma vez, senão a importação é recusada com a lista do que não confere.
- Regras configuráveis por ordem (só no sorteio, e só antes do primeiro sorteio):
  - grupos da mesma região em sequência: permitido (padrão nos rodeios, confirmado pelo Will) ou evitado quando houver alternativa;
  - grupos fixos no início ou no fim;
  - pedidos de horário: "até HH:MM" ou "não antes das HH:MM", com motivo. Quem pede "até" e não caberia na próxima posição tem prioridade. Horário antes do início do evento conta como madrugada seguinte.
  - O que não couber fica marcado em vermelho ("decisão da coordenação") e a coordenação resolve com "Trocar".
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

## API (todas sob a sessão da fase 1)

| Método | Rota | Perfil |
|---|---|---|
| GET/POST | `/api/fase3/ordens` | coordenador |
| GET/PUT | `/api/fase3/ordens/:id` | coordenador |
| POST | `/api/fase3/ordens/:id/sortear`, `/desfazer`, `/trocar`, `/reiniciar`, `/importar`, `/publicar` | coordenador |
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
npm test                  # 22 testes (7 da 3B)
npm run test:navegador    # 3 testes em Chromium (1 da 3B: tela 19, ata, telão e posição na tela da entidade)
npm run start:demo        # demo sintética: 7 grupos aprovados para a cerimônia, porta 8093
```

## Fica para depois (precisa de decisão ou de outra etapa)

- **Regras de pedidos de horário e de grupos fixos nos rodeios ainda não confirmadas** pela especificação: a implementação acima é a leitura provável e pode mudar.
- "Entrada/saída depois da dança": exige amarrar a agenda de duas modalidades; fica para quando a regra for confirmada.
- Aviso à entidade por WhatsApp (último item do plano). Hoje a entidade vê a posição ao abrir a tela.
- Levar a ordem publicada para a coordenação ao vivo da fase 2 ("próximo grupo" hoje diz que a ordem é da fase 3): exige mexer na fase 2.
- Sorteio das danças por bloco e escala de avaliadores com conflito de RT (resto da tela 11): fora da 3B.
- PostgreSQL e sincronização com o central.
