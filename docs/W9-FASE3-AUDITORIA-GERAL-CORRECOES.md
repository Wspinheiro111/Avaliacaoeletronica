# W9 — Correção dos achados da auditoria geral (GPT, main `c20ce95`) e das reauditorias (`7e0f170`, `c7de1cc`)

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
| OBS-1 documento aprovado antes de alteração cadastral | Em `7e0f170`: cartão aprovado e autorização de menor ficavam válidos depois de trocar nome e nascimento mantendo o documento. | **Defeito confirmado**; virou P2-GERAL-08 na reauditoria e foi corrigido (ver rodada 2). O teste OBS-1 agora descreve o comportamento corrigido. |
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

## Rodada 2 — reauditoria de `7e0f170` (9,1/10; P2-GERAL-08 a P2-GERAL-14)

Mesmo procedimento: testes novos escritos e rodados contra o código de `7e0f170` antes da correção
(`logs/regressao-em-7e0f170.log`: 15 de 18 falham pelo motivo do relatório; os 3 que passam são guardas: troca de
documento, mudança só de formatação e inscrição não aprovada). Uma correção por commit. Sem mudança de schema, sem
remover gatilhos, sem tocar fases 1 e 2, workflow, PR #20, motor, fórmulas, assinatura ou regulamento.

| Achado | Correção (commit) | Regressão |
|---|---|---|
| P2-GERAL-08 identidade do dançarino | `5dd93b7`. `chaveIdentidade` = documento normalizado + `~` + sha256 de (documento, nome canônico, nascimento). Situação do cartão, envios e autorização de menor passam a ser guardados por essa chave; mudou nome, nascimento ou documento, a aprovação anterior continua guardada (imutável) mas não vale para a pessoa nova: cartão volta a "faltando" com `reconferir`, autorização aparece como "dados anteriores, não vale". Histórico ganha `identidade_alterada` (campos, chave anterior e nova). | `identidade-dancarino.test.js` (9: só nome, só nascimento, troca de documento, menor→outro menor, adulto→menor, remoção e reinclusão, formatação, concorrência, unidade) |
| P2-GERAL-09 governança do sorteio (parte técnica) | `4146a56`. Contador visível (rodada, reinícios, sorteios desfeitos, trocas) na tela, no telão e na ata; o retrato publicado, coberto pelo SHA-256, passa a conter todas as rodadas com motivo, quem, quando e a semente anterior. Motivo já era obrigatório. | `tentativas-ordem.test.js`; Chromium tela 19 (contador na ata) |
| P2-GERAL-10 validação estrutural | `06dbdac`. `src/arquivo.js`: PNG (CRC de todos os chunks, IHDR, inflate até o tamanho exato, filtros, IEND final), JPEG (marcadores, DHT/DQT, decodificação Huffman completa no baseline, RST, EOI), PDF (cabeçalho, `%%EOF`, `startxref`, streams Flate com orçamento, sem criptografia nem ações ativas, catálogo e página). Limites de pixels e de descompressão. 415 `W9_FASE3_ARQUIVO_INVALIDO` em anexo, cartão e substituição. | `arquivo.test.js` (5); corpus de 93 arquivos reais gerados por Pillow, ImageMagick, reportlab e pypdf, 0 erros (`logs/p2-10-corpus-arquivos-reais.log`) |
| P3-GERAL-11 QR do crachá | `a77ac2a`. QR = `W9-CRACHA:<nº>.<HMAC 128 bits>` com chave derivada do segredo do servidor (sem segredo o servidor não sobe). Etiqueta errada: 409. Leitura passa a "identificar" (mostra nome e função) e só grava com a confirmação "confere" do operador; "não confere" abre a divergência. Origem (QR ou digitado) registrada e contada. | `portaria.test.js` (P3-GERAL-11); Chromium tela 21 |
| P2-GERAL-12 recuperação em PG16 | `b1d7d6f`. `deploy/fazer-backup.sh` (dump + inventário no mesmo snapshot + sha256) e `deploy/restaurar-backup.sh` (7 etapas fail-closed em banco novo: arquivo, papéis, permissões das três fases inclusive de banco, inventário e gatilhos, sha256 dos arquivos, runtime real com manifestos, HMAC e HTTP, relatório; volta à operação manual). | `restauracao.e2e.mjs` em PG16 (positivo + dump truncado, dump adulterado, banco existente, inventário divergente, chave errada, gatilho desabilitado) |
| P3-GERAL-13 conferência histórica | `f172ae5`. A aprovação grava a conferência (sem o "onde" dos conflitos), a versão da configuração e a data de referência. A API devolve `conferencia_aprovacao` e `conferencia` (vigente) separadas, com a lista do que mudou; a tela mostra as duas. | `conferencia-aprovacao.test.js` (3); Chromium telas 17 e 18 |
| P2-GERAL-14 dados pessoais (parte técnica) | `b833dba`. Inventário somente leitura por evento (`scripts/inventario-dados-pessoais.mjs`) e `docs/W9-FASE3-DADOS-PESSOAIS.md` (acesso por perfil, preservação dos resultados x documentos pessoais, decisões). Nada é apagado; gatilhos intactos. | `dados-pessoais.test.js` |

Escolhas feitas sem decisão de negócio (conservadoras, revisáveis):
- P2-08: remover e reincluir a MESMA pessoa (mesmo documento, nome e nascimento) reaproveita a aprovação anterior;
  qualquer dado diferente exige nova análise. Aprovações antigas não são apagadas nem alteradas.
- P2-08, política da autorização de menor: vale para a identidade e para o evento (data de referência da configuração).
  Se a data de referência ou a regra mudar depois da aprovação, a conferência vigente mostra a diferença, mas a
  aprovação não é reaberta sozinha.
- P3-11: crachá impresso antes desta versão (QR sem etiqueta) continua legível como "digitado" e exige a mesma
  confirmação do operador; vale reimprimir os crachás.

Decisões pendentes do Will:
1. P2-09: exigir segunda pessoa (perfil ou senha distinta) para reiniciar e desfazer? Limite de tentativas? Não se
   aplica à ordem importada do MTG.
2. P2-14: retenção, base legal, descarte ou anonimização, quem autoriza, backups e acesso a downloads (lista completa em
   `docs/W9-FASE3-DADOS-PESSOAIS.md`).
3. Proposta de job da fase 3 no CI (`docs/W9-FASE3-PROPOSTA-CI.md`): o workflow protegido não foi alterado.
4. Continuam da rodada 1: reabertura formal de grupo liberado e inclusão depois da ordem publicada (hoje bloqueadas).

## Rodada 3 — reauditoria de `c7de1cc` (9,3/10; P2-06 encerrado; abertos P2-08, 09, 10, 12, 14, P3-15, 16)

Mesmo procedimento: cada teste novo foi rodado contra `c7de1cc` antes da correção (worktree em `c7de1cc`, logs
`logs/regressao-c7de1cc-*.log`), uma correção por commit, só dados sintéticos. Fases 1 e 2, motor, fórmulas,
assinatura, regulamento e PR #20 intocados (`git diff c20ce95..HEAD -- sistema/fase1 sistema/fase2 src` vazio).
Decisões do Will em 13/12: (1) ativar a dupla autorização no sorteio; (2) guardar tudo até 31/12 do ano corrente;
(3) incluir a fase 3 no CI, inclusive no workflow protegido.

| Achado | Correção (commit) | Regressão (em `c7de1cc` → agora) |
|---|---|---|
| P2-GERAL-08 envio e devolução atrasados | `c5f97d2`. Cada item de cartão traz `identidade` (a chave lida); envio e devolução exigem essa identidade e a conferem dentro da transação: ausente 400, diferente 409 `W9_FASE3_IDENTIDADE_MUDOU`. Situação legada (referência só pelo documento, sem chave) não vale para ninguém e marca `reconferir`. | `identidade-atrasada.test.js` (5): envio atrasado, devolução atrasada, edição concorrente, troca por substituição, situação legada. 4 falham em `c7de1cc`; o de concorrência passa lá pela ordem da corrida (registrado) |
| P2-GERAL-09 governança do sorteio | `08a626d`. **Dupla autorização ativa**: desfazer, trocar e reiniciar exigem `segundo: {login, pin}` de outro coordenador do evento (PIN conferido com a função do login da fase 1, 5 tentativas por login em 10 min em transação própria, reconferência dentro da ação) e justificativa; sem limite fixo de reinícios; sortear e publicar com o coordenador; importação do MTG inalterada; publicada continua travada. Ata e retrato guardam o segundo responsável (nunca o PIN). O retrato publicado ganha `cerimonia`, a sequência completa (todos os sorteios com candidatos e índice, `vigente=false` nos descartados, desfazeres, trocas, reinícios), coberta pelo SHA-256. | `dupla-autorizacao-ordem.test.js` (4: recusas sem segundo, consigo mesmo, PIN errado, conta não coordenadora; limite de tentativas; ata; refazer a cerimônia a partir das sementes). 4/4 falham em `c7de1cc`. Chromium tela 19 com o quadro "Segundo responsável" |
| P2-GERAL-10 arquivos | `bdb3d9c`. JPEG progressivo decodificado de verdade (DC/AC, primeira passada e refinamento, EOB, restart; varredura vazia ou bytes sobrando recusados). PDF: `/Root` resolvido no último trailer ou XRef stream até um `/Catalog` com `/Pages` e uma `/Page`; filtros encadeados decodificados (Flate, ASCII85, ASCIIHex), filtro de imagem só no fim e só em imagem, DCT conferido como JPEG; LZW, RunLength, Crypt, filtro indireto e mais de 4 filtros recusados. Sem biblioteca nova (auditoria offline, sem npm install): justificativa no commit. | `arquivo-rodada3.test.js` (4, todos falham em `c7de1cc`); corpus da rodada 2 (130) e corpus 3 (84 JPEG progressivos e com restart + 28 PDF de reportlab, pypdf, PIL, LibreOffice, ImageMagick e adversariais): 0 erros |
| P2-GERAL-12 recuperação | `c78b089`. Modo certificado exige `<base>.sha256` com exatamente o dump e o inventário, ambos conferidos, e o inventário `w9-inventario-v1`; `--emergencial` restaura sem certificação, registra pendências e sai com 10 ("NÃO CERTIFICADA"). `W9_RUNTIME_ROLE` conferido contra o usuário da DSN antes de tudo. Relatório separa "chave comprovada: N registros" de "NÃO comprovada: nenhum registro assinado". | `restauracao.e2e.mjs` em PG16 (5: positivo; recusas; manifesto ausente, incompleto e arquivos trocados; papel divergente; emergencial; sem registros assinados). 5/5 falham em `c7de1cc` |
| P2-GERAL-14 dados pessoais | `d36de89` + `50b4014`. Inventário realmente somente leitura (SQLite `readOnly`, PG em transação de leitura), recusa caminho inexistente e schema incompleto (`W9_INVENTARIO_RECUSADO`); autorizações separadas em guardadas, vigentes, obsoletas, removidas e em pedidos de substituição. Política (retenção, acesso, downloads, descarte, backups) em `docs/W9-FASE3-DADOS-PESSOAIS.md` com o prazo do Will (tudo até 31/12 do ano corrente). **Nada ativado, nada apagado, nenhum gatilho mudado.** | `dados-pessoais.test.js` (+3; falham em `c7de1cc`) |
| P3-GERAL-15 origem legada | `350beeb`. Leitura de portaria sem origem registrada vira `legado_nao_identificado` (nunca QR); a tela mostra "origem não registrada" e o total. | `portaria-origem-legada.test.js` (falha em `c7de1cc`: dava `qr`) |
| P3-GERAL-16 conferência vigente | `c62e8f5`. Inscrição aprovada confere a composição atual (`dadosVigentes`, depois das substituições aprovadas) e as autorizações dos substitutos; `base_conferencia` diz qual base foi usada. | `conferencia-vigente.test.js` (falha em `c7de1cc`) |
| CI da fase 3 | `7d1fb23` (autorizado pelo Will). Job `fase3` no workflow protegido: motor, `npm ci` da fase 1, `npm test`, `npm run test:postgres` em PG16 descartável e Chromium. O primeiro run achou dois problemas só de teste, corrigidos em `938f0ce` (Buffer em base64 no acesso de proprietário; senha do PG no teste do instalador). | CI do PR #21 |

Escolhas conservadoras desta rodada:
- P2-09: o segundo responsável precisa ser outra conta com perfil coordenador; o perfil portaria (PR #20) não autoriza.
  A demonstração na VPS tem só `coord`: lá desfazer, trocar e reiniciar ficam indisponíveis até haver uma segunda conta.
- P2-10: sem biblioteca externa; variantes que o validador não inspeciona são recusadas, não aceitas.
- P2-14: prazo decidido, mas descarte, registro de downloads, restrição de menores e expiração de backups ficam para
  PR próprio depois da validação jurídica; nada roda sozinho.

Decisões pendentes do Will:
1. Validação jurídica da base legal (LGPD) antes de ativar a retenção; quem autoriza o descarte; descartar ou anonimizar.
2. Criar a segunda conta de coordenador na demonstração (VPS) se quiser usar desfazer, trocar e reiniciar lá.
3. Continuam da rodada 1: reabertura formal de grupo liberado e inclusão depois da ordem publicada (hoje bloqueadas).

## Rodada 4 — reauditoria de `860b961` (9,5/10; encerrados 08, 09, 15, 16 e CI; abertos P2-10, 12, 14; novos P3-17, 18)

Mesmo procedimento: cada teste novo foi rodado contra `860b961` antes da correção (worktree em `860b961`, logs
`logs/regressao-860b961-*.log`), uma correção por commit, só dados sintéticos. Fases 1 e 2, motor, fórmulas,
assinatura, regulamento, gatilhos e PR #20 intocados; CI da rodada 3 preservado. Decisão do Will em 13/12 (rodada 4):
o prazo de 31/12 conta pelo **ano do evento**.

| Achado | Correção (commit) | Regressão (em `860b961` → agora) |
|---|---|---|
| P3-GERAL-17 PIN errado derrubava a sessão | `4007b6d`. PIN errado ou conta inválida do segundo responsável responde **422** (não 401/403, que o cliente comum da fase 2 trata como perda de sessão); 429 no limite de tentativas inalterado. Fase 2 intocada. | Chromium tela 19 novo (PIN errado mostra a mensagem, a sessão e a cerimônia continuam, nova tentativa com o PIN certo vale): falha em `860b961`. `dupla-autorizacao-ordem.test.js` ajustado para 422 |
| P3-GERAL-18 retrato incompleto | `ee3f0e8`. A cerimônia no retrato com SHA-256 passa a incluir a abertura (participantes com inscrição, entidade e região), ajustes, as regras vigentes e o compromisso inicial de cada semente (também dos reinícios). `reconstruirCerimonia` (função pura) e `scripts/reconstruir-ordem.mjs` refazem candidatos, índices e posições finais a partir do retrato e apontam cada divergência. | `reconstrucao-cerimonia.test.js` (3: reconstrução completa; regra, região, semente, troca ou compromisso adulterados divergem; CLI). 3/3 falham em `860b961` |
| P2-GERAL-12 recuperação | `4fd094c`. Manifesto lido por analisador, sem expressão regular sobre nomes: cada linha exatamente `<64 hex>  <nome>`, nome comparado literalmente com o dump e o inventário pedidos; malformada, repetida ou entrada extra recusam nos **dois** modos; sha256 calculado direto dos arquivos pedidos. Etapa 6 prova o destino: marca aleatória em `COMMENT ON DATABASE` e início do postmaster lidos pelo administrador precisam ser lidos pela conexão do runtime (marca apagada no fim). | `restauracao.e2e.mjs` em PG16 (+2): nome parecido com metacaractere (o caso do auditor, com dump de outro backup), prefixo, duplicado, entrada extra, hashes trocados, linha com um espaço, CRLF, maiúsculas, linha em branco, controle aceito e emergencial; DSN do runtime numa **segunda instância PG16** (initdb próprio) com banco de mesmo nome e mesmo conteúdo. 2/2 falham em `860b961` (o código antigo certificava os dois casos) |
| P2-GERAL-10 arquivos | `83ad402`. PDF em **subconjunto restrito**: nomes normalizados (escapes `#xx`) antes de toda busca de chave; só DCTDecode como imagem (JPX, CCITT e JBIG2 recusados por não haver inspeção real); startxref precisa apontar para tabela xref bem formada (subseções, entradas de 20 bytes, trailer) ou para fluxo `/Type /XRef` com tamanho decodificado coerente com `/W`, `/Index` e `/Size` (preditor PNG 12 aceito). Sem biblioteca externa (sistema sem rede; recusa o que não inspeciona). | `arquivo-rodada4.test.js` (4; os três casos do auditor e variantes: JS em ObjStm com chaves escapadas, xref malformada, XRef desalinhado; controles aceitos). 3/4 falham em `860b961` (o de controle passa lá). Corpus: 242 anteriores + 12 novos, 0 erros |
| P2-GERAL-14 dados pessoais | `6e350b9`. Proposta para PR separado em `docs/W9-FASE3-DADOS-PESSOAIS.md`: ano de referência (decisão: ano do evento; opção da coleta registrada; para evento que atravessa o ano, recomendação do ano do último dia, a confirmar), downloads, menores, descarte ou anonimização, dados pessoais no histórico imutável, expiração de backups, preservação dos resultados. **Nada ativado, nada apagado, nenhum gatilho mudado.** | Documento (sem código) |

Escolhas conservadoras desta rodada:
- P3-17: 422 em vez de mexer no cliente comum da fase 2.
- P2-10: recusar JPX, CCITT e JBIG2 pode recusar PDF de scanner que use esses formatos; a mensagem pede para salvar ou
  imprimir como PDF simples (ou enviar a imagem em JPEG/PNG). Nenhum arquivo do corpus usa esses filtros.
- P2-12: o teste da segunda instância precisa de `initdb` do PostgreSQL 16 (`/usr/lib/postgresql/16/bin` ou
  `W9_PG_BIN`); sem ele o teste é pulado com o motivo escrito.

Decisões pendentes do Will:
1. Evento que atravessa dezembro e janeiro: confirmar o ano do último dia como referência.
2. Descartar ou anonimizar; quem autoriza; validação jurídica da base legal antes de ativar.
3. Segunda conta de coordenador na VPS de demonstração (dupla autorização).
4. Continuam da rodada 1: reabertura formal de grupo liberado e inclusão depois da ordem publicada (hoje bloqueadas).

## O que continua fora
PR #20 (perfil de portaria) altera o mesmo `importar-fase3.sh`; ao integrar os dois, manter a conferência de permissões
deste PR. Fase 3 está no CI desde a rodada 3 (job `fase3`, autorizado pelo Will). README da fase 3 e comentário
de `servidor.js` foram corrigidos na rodada 2 (não dizem mais que o PostgreSQL é recusado).
