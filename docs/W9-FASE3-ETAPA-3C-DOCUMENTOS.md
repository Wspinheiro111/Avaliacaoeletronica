# W9 · Fase 3 · Etapa 3C — Documentos do grupo (tela 23)

Terceira etapa da fase 3 (divisão em `docs/W9-FASE3-ETAPA-3A-INSCRICAO.md`). Sai da branch da 3B (PR #16), que sai da 3A (PR #15),
porque os documentos pertencem a uma inscrição já enviada. Não homologado, sem dados reais, sem deploy.

## Decisão do Will (12/12/2026)

- O único documento no sistema por enquanto é o **cartão tradicionalista**.
- A pesquisa de indumentária é só do ENART e **não entra no sistema agora** (propostas, letras, pedido de ritmo e termo também ficaram de fora).
- A **coordenação** aprova.

Leitura adotada: um arquivo por inscrição com os cartões de todos os integrantes (PDF, JPG ou PNG até 1 MB), obrigatório em todas as modalidades.
Se for um cartão por dançarino, é preciso trocar para envio por integrante (como a autorização de menor da 3A).

## O que a 3C entrega

**Entidade (perfil entidade), etapa "4 · Documentos" de `/fase3/inscricao`:** quadro "Documentos do grupo" depois que a inscrição é enviada.
- Linha do cartão tradicionalista com quem aprova e a situação: **faltando**, **em análise**, **devolvido** ou **aprovado**.
- Enviar arquivo (conteúdo conferido com o formato). Cada envio é uma versão nova e volta para "em análise".
- Devolvido mostra "Corrigir: …" com o parecer da coordenação. Aprovado fica travado (sem troca).

**Organização (perfil coordenador), `/fase3/documentos`** (atalho no topo de `/fase3/inscricoes`):
- Totais do evento por situação; lista dos grupos enviados com quantos documentos estão em análise e quantos obrigatórios faltam aprovar.
- Tabela do grupo: Documento · Quem aprova · Enviado · Situação.
- Ao lado: abrir a versão enviada, **Aprovar** (parecer opcional, fica registrado) ou **Devolver com parecer** (obrigatório, 5 a 2000 caracteres).
- "Fica registrado": todas as versões enviadas (nome, data, baixar) e quem decidiu e quando.

Sem prazo próprio: a coordenação controla pela aprovação. O catálogo é uma tabela em `src/documento.js` (`TIPOS` e `CATALOGO`): incluir outro documento no futuro não muda o fluxo.

## API (todas sob a sessão da fase 1)

| Método | Rota | Perfil |
|---|---|---|
| GET | `/api/fase3/inscricoes/:id/documentos` | entidade dona, coordenador |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo` (`nome`, `mime`, `conteudo` base64, `versao`) | entidade |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo/devolver` (`versao`, `parecer`) | coordenador |
| POST | `/api/fase3/inscricoes/:id/documentos/:tipo/aprovar` (`versao`, `documento_id`, `parecer` ou `null`) | coordenador |
| GET | `/api/fase3/documentos` | coordenador (painel) |
| GET | `/api/fase3/documentos/:documentoId` | entidade dona, coordenador |

Toda escrita informa a `versao` do documento lida (0 quando ainda não há nada; 409 `W9_FASE3_CONFLITO` se mudou). Aprovar também informa o `documento_id` que está na tela: se a entidade mandou outra versão no meio, a aprovação é recusada. Situação inválida: 409 `W9_FASE3_DOCUMENTO_SITUACAO`.

## Dados

Tabelas novas, **somente SQLite** (PostgreSQL continua recusado com `W9_FASE3_PG_PENDENTE`, aguardando alinhamento):
- `f3_documento`: cada versão enviada (conteúdo, sha256, tamanho, quem, quando). Gatilhos impedem alterar e apagar.
- `f3_documento_situacao`: situação atual por inscrição e tipo, com versão que avança de 1 em 1; aprovado é imutável por gatilho; o documento apontado precisa ser da mesma inscrição e tipo.
- Cada ação grava em `f3_historico` (append-only, da 3A): `documento_enviado`, `documento_devolvido`, `documento_aprovado`.
- O download confere o sha256 do conteúdo antes de entregar (409 `W9_FASE3_DOCUMENTO_INVALIDO` se não bater).

Nenhuma tabela das fases 1 e 2 foi alterada. Em `src/inscricao.js` da 3A só passaram a ser exportados três auxiliares internos (`linha`, `historico`, `exigirConfig`), sem mudar o comportamento.

## Como rodar

```
cd sistema/fase3
npm test                  # 24 testes (3 da 3C)
npm run test:navegador    # 4 testes em Chromium (1 da 3C: envio, devolução, reenvio e aprovação pela tela)
npm run start:demo        # demo sintética com cartões enviados, um devolvido e um aprovado, porta 8093
```

## Fica para depois (precisa de decisão ou de outra etapa)

- Confirmar a leitura "um arquivo por grupo" (alternativa: um cartão por dançarino).
- Pesquisa de indumentária e demais documentos do ENART, quando o Will decidir incluí-los.
- "Lembrar por WhatsApp" do protótipo: fica com os avisos (último item do plano).
- PostgreSQL e sincronização com o central.
