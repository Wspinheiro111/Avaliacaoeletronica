# W9 — Correção dos achados da auditoria geral (GPT, main `c20ce95`)

Base auditada: `c20ce95672e5846927e45e62c2402b3815ec72c4` (parecer independente GPT de 13/12/2026: 8,2/10, reprovado para evento real).
Escopo: os 7 achados obrigatórios da seção 12 e a investigação das observações da seção 6. Sem mudança de arquitetura,
motor, fórmulas, assinatura, regulamento, workflow protegido, PR #20, homologação ou gatilhos de imutabilidade.
Nada foi mergeado, implantado ou migrado em banco remoto. Este documento não atribui nota ao próprio trabalho.

## Procedimento seguido
1. Reprodução antes da correção: os testes de `sistema/fase3/test/auditoria-geral.test.js` e `test/importar-fase3.e2e.mjs`
   foram escritos e executados sobre o código de `c20ce95` (commit `9188692`, só testes). Resultado: 13 de 15 falham
   pelo motivo descrito no relatório (os 2 que passam são guardas de não regressão: substituição antes da liberação e
   aniversário de 18 anos na data de referência, que já funcionavam).
2. Uma correção mínima por commit, cada uma revertível isoladamente.
3. Todas as suítes em SQLite e PostgreSQL 16, Chromium, D5 com os PDFs originais, hash e igualdade dos motores.

## Matriz dos achados

| Achado | Reprodução em c20ce95 | Correção (commit) | Regressão |
|---|---|---|---|
| P1-GERAL-01 substituição após liberação | aprovada (HTTP 200), grupo liberado com 6 de 7 | `aprovarSubstituicao` recusa com 409 `W9_FASE3_GRUPO_LIBERADO` se há `f3_portaria_liberacao`; conferência do pedido ganha o item `grupo_liberado` (bloqueio). Liberação, crachás e histórico intactos; o pedido pode receber ajuste ou ser cancelado. | `auditoria-geral.test.js` P1-GERAL-01 (2 testes) |
| P1-GERAL-02 menor sem autorização sem data de referência | aprovada (HTTP 200) | `conferir`: sem `dataReferenciaIdade` válida e com dançarinos, item `autorizacao_menor` = `pendencia` com `semReferencia: true` (envia, não aprova). Substituição: idade de quem entra indeterminável = bloqueio. Categoria continua não validada pela idade. | P1-GERAL-02 (3 testes: inscrição sem data, aniversário de 18 exatamente na data, substituição sem data) |
| P2-GERAL-03 aprovação após ordem publicada | aprovada, `posicao: null`, `horario: null` | `aprovar` recusa com 409 `W9_FASE3_ORDEM_PUBLICADA` antes de gravar; inscrição, posições, retrato e histórico intactos. | P2-GERAL-03 |
| P2-GERAL-04 instalador PG interrompido | "Schema w9_fase3 já existe; nada a fazer" com permissões faltando; runtime recusa o banco | `importar-fase3.sh`: schema numa transação só quando ausente (backup antes); sempre confere as permissões (`sql/fase3-permissoes-conferir.sql`), reaplica se faltar e só então grava o marcador. | `importar-fase3.e2e.mjs` (6 testes, script real em PG 16: falha no backup, no schema, entre schema e permissões, nas permissões, antes do marcador; runtime sobe ao final) |
| P2-GERAL-05 escritor PG ocupado | HTTP 500 "Erro interno" | `rotas.js` segue o padrão das fases 1 e 2: espera de até 1,5 s; persistindo, 503 `W9_FASE3_BANCO_OCUPADO` com `Retry-After: 2`; demais falhas de conexão = 503 `W9_FASE3_BANCO_INDISPONIVEL`. Escritor único inalterado. | P2-GERAL-05 (PG 16, bloqueio real segurado em outra conexão: 503 sem gravação; liberado dentro da espera: grava) |
| P2-GERAL-06 bundle sem histórico | `fatal: remote did not send all necessary objects` | Causa: o bundle anterior foi gerado de um clone raso. O novo é gerado de clone completo (`git fetch --unshallow`), conferido com `git bundle verify`, `git fsck --full` e clonado num diretório vazio. | log `bundle-verificacao.log` no pacote |
| P3-GERAL-07 nomes equivalentes na importação | "Entidade repetida na linha 2 · Faltam na ordem: CTG Sao Jose" | `lerOrdemImportada`: nome exato primeiro; forma normalizada só quando única; ambiguidade vira erro explícito com as cidades. Cadastro inalterado. | P3-GERAL-07 (unidade + API) |

Alternativas que dependem do Will (escolhida a conservadora em cada uma):
- P1-GERAL-01: reabertura formal de um grupo liberado na portaria (com histórico preservado) não existe; hoje a aprovação é bloqueada.
- P2-GERAL-03: inclusão excepcional de inscrição depois da ordem publicada não existe; hoje a aprovação é bloqueada.

## Investigação da seção 6 (sem presumir falhas)
Arquivo: `sistema/fase3/test/investigacao-secao6.e2e.mjs` (`npm run test:investigacao`, SQLite e `W9_FASE3_PG=1`).
As asserções descrevem o comportamento OBSERVADO hoje; não entram em `npm test` para não travar comportamento.

| Ponto | Evidência | Classificação proposta |
|---|---|---|
| OBS-1 documento aprovado antes de alteração cadastral | Cartão aprovado e autorização de menor ficam válidos depois que a inscrição devolvida troca nome e nascimento mantendo o documento (cartão segue "aprovado" mostrando o nome novo). A mudança fica no histórico (`dados_salvos` com hash). | **Defeito confirmado, novo** (sugestão P2): aprovação de documento e autorização deveria ficar presa aos dados da pessoa (hash de nome+nascimento+documento) e voltar para análise se mudarem. Não corrigido aqui: fora dos 7 obrigatórios; aguarda decisão. |
| OBS-2 sorteio reiniciado repetidamente | 5 reinícios e 3 "desfazer + sortear" sem limite; cada um fica na ata com motivo e a semente anterior revelada; o 1º lugar muda entre tentativas; a entidade não vê a ata antes da publicação. | Limitação de governança conhecida: a rastreabilidade existe, a prevenção não. Sugestões: mostrar no telão e no retrato publicado o número de reinícios/desfeitos; exigir segunda pessoa para reiniciar. |
| OBS-3 upload | `%PDF-` seguido de HTML/script é aceito como PDF. Download sempre como anexo, `nosniff`, CSP `default-src 'self'`; formato declarado diferente do conteúdo é recusado (415). | Controle suficiente para demonstração; validação estrutural do PDF/imagem fica como melhoria antes de documentos reais. |
| OBS-4 crachás sequenciais | Números 1..n, QR `W9-CRACHA:0001` sem assinatura; número digitado do grupo é aceito e a tela mostra nome e função para conferência visual; número de outro grupo e inexistente são recusados. | Limitação conhecida: identificador, não prova. Melhoria possível: código com MAC no QR. |
| OBS-5 backup da fase 3 | PG 16: `pg_dump -Fc` restaurado em banco novo com contagens e hash iguais e gatilhos ativos. **O runtime recusa o banco restaurado (`W9_SCHEMA_ACESSO`) até reaplicar `sistema/fase1/sql/permissoes-runtime.sql`**, porque `pg_dump` sem `--create` não leva as permissões do banco (REVOKE TEMPORARY, CONNECT). Depois disso o runtime sobe e mede o manifesto. | Restauração integral comprovada; o procedimento de restauração precisa citar a reaplicação das permissões (ou `pg_restore --create`). Comportamento fail-closed correto. |
| OBS-6 configuração alterada após aprovações | Mínimo de dançarinos sobe de 4 para 6: a inscrição aprovada continua aprovada, a tela mostra a conferência pela regra nova (bloqueio) e o histórico guarda `config_versao` da aprovação. | Divergência de exibição, sem efeito na situação. Melhoria: exibir a conferência da versão usada na aprovação. |
| OBS-7 dados pessoais | Guardados: nome, nascimento e documento dos dançarinos, anexos (autorização, comprovante, cartões) e número no MTG. 15 tabelas `f3_` têm exclusão bloqueada por gatilho; não há retenção, anonimização nem descarte. | Pendência de política (LGPD) antes de documentos reais; nenhum dado real foi usado. |

## Resultados (SHA do pacote de reauditoria)
Ver `logs/` do pacote. Raiz 27/27; fase 1 163/163 (inclui o isolamento por histórico Git, agora com histórico completo);
fase 2 105/105 com a reextração D5 dos 4 PDFs originais; fase 3 SQLite 36 + 1 SKIP (o teste de contenção só roda em PG);
fase 3 PostgreSQL 16 45/45; fase 2 PostgreSQL 16 12/12; fase 1 `validar-postgres.mjs` aprovado; Chromium fase 3 6/6 e
fase 2 (ver log); motor `495d0ee8…a8505` conferido por `MOTOR.sha256`, raiz e fase 1 idênticos.

## O que continua fora
PR #20 (perfil de portaria) altera o mesmo `importar-fase3.sh`; ao integrar os dois, manter a conferência de permissões
deste PR. Fase 3 segue fora do CI obrigatório (workflow protegido, depende de autorização). README da fase 3 e comentário
de `servidor.js` ainda dizem que o PostgreSQL é recusado (texto desatualizado já registrado, não alterado aqui).
