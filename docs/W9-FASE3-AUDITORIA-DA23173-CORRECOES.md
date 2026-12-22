# Correções da auditoria do `main` `da23173`

Auditoria própria do sistema inteiro no commit `da23173468edd8868f20630548f9755d20f23f14`: 1 achado grave (P1), 4 moderados
(P2) e 8 leves (P3). O Will autorizou em 22/12/2026 corrigir o grave e os quatro moderados em um PR rascunho, sem merge nem
deploy. Os oito P3 continuam abertos.

No mesmo dia o Will fixou a regra: **"o sistema nunca deve retirar pontos, apenas sugerir"**. O levantamento do código achou um
único lugar em que o sistema descontava sozinho: o TPO da tela 09. Os demais descontos são lançados por uma pessoa (avaliador
na ficha, coordenação na prévia) e não mudaram, como também não mudaram as regras de cálculo do regulamento no motor protegido.

## 01 (P1): TPO errado para danças de 25 minutos e descontado sem decisão humana

**Antes.** O limite era sempre o tempo do evento (20 min). Um grupo com Pau de Fitas, Anu, Meia-canha, Roseira ou Valsa da mão
trocada, que tem 25 min (Regulamento ENART 2026, art. 25, parágrafo único), perdia até 5 pontos dançando dentro do tempo. E o
desconto entrava na classificação ao encerrar o cronômetro, sem ninguém confirmar.

**Agora.**

- O limite é por apresentação: 25 min quando o manifesto tem uma das cinco danças, senão o tempo do evento (`src/tempo.js`). A
  tela 16 permite outro valor para rodeios com regra própria (`regras.tempoEspecialMinutos`); vazio vale 25. Configurações
  existentes continuam com o mesmo conteúdo e o mesmo hash.
- O cronômetro só sugere. A tela 09 mostra "TPO sugerido" com o tempo medido e o limite, e a coordenação **confirma** ou
  **afasta** (afastar e mudar de decisão exigem motivo). Sem confirmação o desconto na classificação é zero e a etapa `tpo` fica
  pendente. O valor é sempre o da regra (`descontoTempo()` da fase 1), nunca digitado.
- Cada decisão é um registro imutável em `f2_tpo_decisao`, preso ao encerramento que a pessoa viu, com tempo, limite, valor,
  motivo e autor; corrigir o cronômetro invalida a decisão. O pedido leva o que estava na tela: se o tempo ou a decisão mudou, o
  servidor recusa com 409 `W9_FASE2_TPO_DESATUALIZADO`. Auditoria `f2_tpo_decidir`, incluída no outbox de sincronização.
- API: `POST /api/fase2/tablado/:id/tpo`. No painel, `tablado.tpo` (número) virou `tablado.tpoSugerido`, e `tablado.tpo` é a
  situação da decisão; a classificação ganhou `tpoSituacao` e `tpoSugerido`.

**Banco.** Schema `w9_fase2` **v3**: uma tabela, uma função, quatro gatilhos e um índice novos, nada alterado. O servidor novo
recusa o banco v2 e o servidor anterior recusa o v3. `deploy/importar.sh` faz backup, migra e confere as permissões, e se
recupera de interrupção em qualquer ponto. **Volta atrás:** `sql/fase2-postgres-v3-reverter.sql`, recusado se houver decisão
registrada; nesse caso, só com o backup. O CHECK do central (`sync-central-migracao-f2.sql`) ganhou o tipo novo e continua
**preparado e não aplicado**.

**Testes.** `fase2/test/tempo.test.js`, `coordenacao.test.js`, `cliente.test.js`, `postgres.e2e.mjs` (migrações, reversão, regras
do banco), `importar.e2e.mjs`, `sync-central.e2e.mjs` e `navegador.e2e.mjs`.

`docs/ESPECIFICACAO.md` ainda diz "Desconto de tempo (TPO) automático pelo cronômetro": vale a regra acima.
