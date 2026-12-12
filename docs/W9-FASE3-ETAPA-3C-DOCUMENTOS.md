# W9 · Fase 3 · Etapa 3C — Documentos do grupo (tela 23)

Terceira etapa da fase 3 (divisão em `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`). Sai da branch da 3B (PR #16), que sai da 3A (PR #15),
porque os documentos pertencem a uma inscrição já enviada. Não homologado, sem dados reais, sem deploy.

## O que a 3C entrega

**Entidade (perfil entidade), etapa "4 · Documentos" de `/fase3/inscricao`:** quadro "Documentos do grupo" depois que a inscrição é enviada.
- Uma linha por documento que a modalidade pede, com quem aprova e a situação: **faltando**, **em análise**, **devolvido**, **aprovado** ou **não se aplica**.
- Enviar arquivo (PDF, JPG ou PNG de até 1 MB, conteúdo conferido com o formato). Cada envio é uma versão nova; o novo envio volta para "em análise".
- Documento opcional aceita "Não se aplica" (ex.: grupo sem ritmo fora da lista). Obrigatório não aceita.
- Devolvido mostra "Corrigir: …" com o parecer da comissão. Aprovado fica travado (sem troca).

**Organização (perfil coordenador), `/fase3/documentos`** (atalho no topo de `/fase3/inscricoes`):
- Totais do evento por situação; lista dos grupos com quantos documentos estão em análise e quantos obrigatórios faltam aprovar.
- Tabela do grupo como no protótipo: Documento · Quem aprova · Prazo · Enviado · Situação.
- Ao lado: abrir a versão enviada, **Aprovar** (parecer opcional, fica registrado) ou **Devolver com parecer** (obrigatório, 5 a 2000 caracteres). "Não se aplica" pode ser contestado (devolvido); não é aprovado direto.
- "Fica registrado": todas as versões enviadas (nome, data, baixar) e quem decidiu e quando.

**Avaliador:** `GET /api/fase3/documentos-para-avaliacao` lista os documentos **já aprovados** do seu quesito (indumentária lê as pesquisas; entrada e saída, as propostas; música, letras e pedidos de ritmo) e baixa só a versão aprovada. Mostrar isso dentro das planilhas de avaliação exige mexer nas telas da fase 1 e fica para alinhar.

## Catálogo de documentos (provisório, a confirmar com a comissão)

| Modalidade | Obrigatórios | Opcionais ("se houver") |
|---|---|---|
| Danças tradicionais | Pesquisa de indumentária; Cópia das letras das músicas | Pedido de ritmo ou instrumento fora da lista; Termo de responsabilidade de objetos e alegorias |
| Entrada e saída | Proposta coreográfica da entrada; Proposta coreográfica da saída | Termo de responsabilidade de objetos e alegorias |
| Danças de salão | — | Termo de responsabilidade de objetos e alegorias |

Quem aprova (rótulo da tela): pesquisa → Comissão de indumentária; propostas → Comissão de entrada e saída; letras e ritmo → Comissão musical; termo → Coordenação.
Na versão de hoje quem clica em aprovar ou devolver é a conta de **coordenação** do evento (não existe perfil de comissão na fase 1; criar um exige alinhar).

**Prazo:** o prazo "entrega da pesquisa de indumentária" já configurado na 3A vale para todos os documentos (vazio = sem prazo). Depois do prazo a entidade só reenvia documento **devolvido**, porque a devolução foi da organização (mesma lógica da inscrição devolvida).

**Descontos:** os descontos ligados a documentos que o protótipo cita (letras −0,05; ritmo fora da lista −0,20) **não** são aplicados pela 3C. Continuam com o avaliador na planilha da fase 1. Motor e fórmulas intactos.

## API (todas sob a sessão da fase 1)

| Método | Rota | Perfil |
|---|---|---|
| GET | `/api/fase3/inscricoes/:id/documentos` | entidade dona, coordenador |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo` (`nome`, `mime`, `conteudo` base64, `versao`) | entidade |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo/nao-se-aplica` (`versao`) | entidade |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo/devolver` (`versao`, `parecer`) | coordenador |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo/aprovar` (`versao`, `documento_id`, `parecer` ou `null`) | coordenador |
| GET | `/api/fase3/documentos` | coordenador (painel) |
| GET | `/api/fase3/documentos/:documentoId` | entidade dona, coordenador, avaliador do quesito (só a versão aprovada) |
| GET | `/api/fase3/documentos-para-avaliacao` | avaliador |

Toda escrita informa a `versao` do documento lida (0 quando ainda não há nada; 409 `W9_FASE3_CONFLITO` se mudou). Aprovar também informa o `documento_id` que está na tela: se a entidade mandou outra versão no meio, a aprovação é recusada. Situação inválida: 409 `W9_FASE3_DOCUMENTO_SITUACAO`. Prazo: 409 `W9_FASE3_PRAZO_ENCERRADO`.

## Dados

Tabelas novas, **somente SQLite** (PostgreSQL continua recusado com `W9_FASE3_PG_PENDENTE`, aguardando alinhamento):
- `f3_documento`: cada versão enviada (conteúdo, sha256, tamanho, quem, quando). Gatilhos impedem alterar e apagar.
- `f3_documento_situacao`: situação atual por inscrição e tipo, com versão que avança de 1 em 1; aprovado é imutável por gatilho; o documento apontado precisa ser da mesma inscrição e tipo.
- Cada ação grava em `f3_historico` (append-only, da 3A): `documento_enviado`, `documento_nao_se_aplica`, `documento_devolvido`, `documento_aprovado`.
- O download confere o sha256 do conteúdo antes de entregar (409 `W9_FASE3_DOCUMENTO_INVALIDO` se não bater).

Nenhuma tabela das fases 1 e 2 foi alterada. Em `src/inscricao.js` da 3A só passaram a ser exportados três auxiliares internos (`linha`, `historico`, `exigirConfig`), sem mudar o comportamento.

## Como rodar

```
cd sistema/fase3
npm test                  # 25 testes (4 da 3C)
npm run test:navegador    # 4 testes em Chromium (1 da 3C: envio, devolução, reenvio e aprovação pela tela)
npm run start:demo        # demo sintética com documentos enviados, um devolvido e um aprovado, porta 8093
```

## Fica para depois (precisa de decisão ou de outra etapa)

- Confirmar o catálogo (quais documentos cada modalidade pede, quais são opcionais) e o prazo único com a comissão.
- Perfil próprio para cada comissão aprovar (hoje é a coordenação): mexe nos perfis da fase 1.
- Mostrar a proposta coreográfica e a pesquisa aprovadas dentro das planilhas de avaliação da fase 1.
- "Lembrar por WhatsApp" do protótipo: fica com os avisos (último item do plano).
- Limite de 1 MB por arquivo (igual à 3A); proposta coreográfica com vídeo ou arquivo maior exige outro armazenamento.
- PostgreSQL e sincronização com o central.
