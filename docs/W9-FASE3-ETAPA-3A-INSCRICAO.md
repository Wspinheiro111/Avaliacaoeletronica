# W9 · Fase 3 · Etapa 3A — inscrição das entidades e gestão das inscrições

Telas 17 (portal da entidade) e 18 (gestão das inscrições). Demonstração, **não homologado**. Sem dados reais.

## Divisão da fase 3

O plano (`docs/PLANO.md`) define a fase 3 como "antes do evento" (módulos H, I, J e K). Ela foi dividida em quatro etapas, cada uma em PR rascunho próprio:

| Etapa | Conteúdo | Telas |
|---|---|---|
| **3A** (este PR) | Inscrição das entidades, conferência do regulamento, taxas e prazos, devolução e aprovação | 17, 18 |
| 3B | Ordem de apresentação: sorteio do rodeio (semente, ata, desfazer o último, horário previsto) e importação da ordem oficial do MTG no ENART. Só inscrições aprovadas | 19, parte da 11 |
| 3C | Documentos do grupo: pesquisa de indumentária, proposta coreográfica, termo de objetos, letras | 23 |
| 3D | Substituição de dançarino e portaria | 22, 21 |

## O que a 3A entrega

**Organização (perfil coordenador), `/fase3/inscricoes`:**
- Prazos (inscrição, substituição, pesquisa de indumentária, sorteio), data de referência da idade, taxas (por grupo e por dançarino) e, por modalidade, categorias abertas, mínimo e máximo de dançarinos, máximo de músicos e se peões e prendas devem ser em número igual. Cada gravação cria uma **versão imutável** (com hash); conflito de versão é recusado.
- Cadastro das entidades (nome, cidade, região, estado) com conta de acesso própria: o sistema gera um PIN de 6 dígitos, mostrado **uma vez**. "Novo PIN" invalida o anterior e encerra as sessões abertas da entidade.
- Números do evento (inscritos, aprovados, com pendência, valor pago de total), lista das inscrições, análise com a conferência completa (inclusive em qual outra entidade está o dançarino repetido), anexos, mensagem à entidade, **devolver para ajuste** (mensagem obrigatória), **confirmar pagamento (grava o valor; se a taxa crescer, confirma a diferença) / isentar / voltar a pendente** e **aprovar**. Histórico de cada inscrição.

**Entidade (perfil entidade), `/fase3/inscricao`:** 6 etapas (entidade, modalidade, grupo e dançarinos, documentos, pagamento, conferir).
- Uma inscrição por modalidade e categoria. Patrão, instrutor, dançarinos (nome, par, nascimento, documento) e músicos (nome, instrumento).
- Importação por colagem (uma linha por dançarino: `nome; par; nascimento dd/mm/aaaa; documento`).
- Anexos (PDF, JPG ou PNG até 1 MB, conteúdo conferido pela assinatura do arquivo): autorização do responsável de cada menor e comprovante de pagamento.
- Taxa calculada (grupo + dançarinos × valor). Envio para análise; após devolução, a mensagem da organização aparece e a entidade ajusta e reenvia.

## Regras

**Conferência automática** (`sistema/fase3/src/conferencia.js`, funções puras):

| Item | Gravidade |
|---|---|
| Patrão e instrutor informados; dados completos de cada dançarino; nº de dançarinos dentro do mínimo e do máximo; peões = prendas (se a modalidade exigir); nº e dados de músicos; mesmo documento repetido no grupo | **bloqueio**: impede enviar |
| Dançarino em outra inscrição **enviada** da mesma categoria; menor de 18 anos na data de referência sem autorização anexada; pagamento não confirmado ou menor que a taxa devida | **pendência**: envia, mas impede aprovar |

- Documento comparado só por letras e dígitos (`12.345.678-9` = `123456789`).
- A entidade vê que há conflito, mas **não** vê em qual outra entidade; a organização vê.
- **Categoria pela idade não é validada** (decisão do Will, 04/12/2026): a coordenação confere. A idade só serve para exigir a autorização de menor.
- Situações: `rascunho → em_analise → (pendencia → em_analise)* → aprovada`. Aprovada é imutável (também no banco, por gatilho).
- **Prazo**: até o prazo de inscrição a entidade cria, edita, anexa e envia. Depois do prazo, só a inscrição **devolvida** pela organização pode ser ajustada e reenviada. Anexos continuam aceitos em análise e em pendência.
- Concorrência: toda escrita informa a `versao` lida; versão diferente → 409 `W9_FASE3_CONFLITO`. A tela 17 recarrega sem perder o que foi digitado: cada parte (patrão, instrutor, dançarinos, músicos) fica com quem mexeu nela e, se as duas sessões mexeram na mesma, as duas versões aparecem lado a lado para a pessoa escolher.
- Sessão relida dentro da transação de escrita (sessão revogada não grava), como nas fases 1 e 2.
- Contrato para a etapa 3B: `GET /api/fase3/aprovadas` devolve só inscrições aprovadas.

## Dados

Tabelas `f3_*` **somente no SQLite**, criadas por `instalarFase3`:
`f3_config_inscricao` (versões imutáveis), `f3_entidade`, `f3_inscricao`, `f3_anexo` (arquivo, SHA-256, remoção só lógica), `f3_historico` (append-only).
A fase 3 só lê `evento`, `usuario` e `sessao` e só insere contas com perfil `entidade`, já previsto no CHECK de `usuario` da fase 1.

**PostgreSQL: pendente de alinhamento.** Em PostgreSQL a montagem é recusada com `W9_FASE3_PG_PENDENTE`, sem tocar no banco. Levar a 3A ao PostgreSQL exige schema próprio, manifesto e permissões, como a fase 2 fez em D1.

## Isolamento

- Nenhum arquivo de `sistema/fase1` foi alterado. Motor, fórmulas, regulamentos, assinatura, PostgreSQL e Supabase intactos (`MOTOR.sha256` confere).
- O servidor integrado da fase 2 (`fase2/src/servidor-integrado.js`, o que roda na VPS) **não muda**. A 3A tem ponto de entrada próprio: `sistema/fase3/src/servidor.js` = servidor integrado + rotas da fase 3.
- Única alteração fora de `sistema/fase3`: o teste de isolamento da fase 2 (`sistema/fase2/test/contrato-fase1.test.js`) passa a aceitar `sistema/fase3/` e `docs/W9-FASE3-*`, que também não tocam a fase 1.
- O teste `servidor.test.js` fixa a lista fechada de contratos das fases 1 e 2 que a fase 3 importa e proíbe `innerHTML` nas telas.

## Como rodar

```
cd sistema/fase3
npm test                  # 15 testes (SQLite)
npm run test:navegador    # telas 17 e 18 em Chromium (Playwright do ambiente; W9_CHROMIUM opcional)
npm run start:demo        # demonstração sintética na porta 8093 (imprime os PINs)
npm start                 # servidor integrado fases 1, 2 e 3A (mesmas variáveis de ambiente da fase 1; só SQLite)
```

O workflow de CI é protegido e **não foi alterado**. Proposta para quando houver OK: no job `fase2`, acrescentar `cd sistema/fase3 && npm test && npm run test:navegador`.

## Fica para depois

- Copiar a inscrição de um evento anterior (as contas de entidade são por evento; falta identidade da entidade entre eventos).
- Baixa automática de pagamento (só comprovante anexado e baixa manual).
- Entidade em dia com mensalidade/taxa da organização e tempo mínimo de filiação (dependem de cadastro que o sistema ainda não tem).
- Atalho para `/fase3/inscricoes` na tela inicial da coordenação (exige tocar na fase 1 ou na fase 2).
- PostgreSQL (acima) e sincronização com o central.
