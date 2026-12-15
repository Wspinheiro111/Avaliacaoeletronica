# W9 fase 3 — tabelas no PostgreSQL e deploy na VPS

Alinhado com o Will em 13/12 ("Ok para todos deploys"): tabelas da fase 3 no PostgreSQL e deploy da fase 3 na demonstração
sintética da VPS. Motor, fórmulas, regulamentos, assinatura e o schema da fase 1 (manifesto v8) e da fase 2 **não mudam**.

## Schema `w9_fase3`
- `sistema/fase3/sql/fase3-postgres.sql`: as 17 tabelas da fase 3 (3A a 3D) em schema próprio, mesmo modelo da fase 2.
  As regras do SQLite viram gatilhos PL/pgSQL com as mesmas mensagens (imutabilidade, versão de 1 em 1, ordem publicada,
  documento aprovado, pedido decidido, crachá inativo, append-only). Sem chave estrangeira para `w9_avaliacao`: a referência a
  evento e usuário é conferida por gatilho, que só lê a fase 1. TRUNCATE recusado em todas.
- Arquivos (`conteudo`) em TEXT base64; o banco confere `tamanho` e `sha256` do conteúdo decodificado.
- Tabelas ordenadas por ordem de inclusão ganham `seq` (identity) no lugar do `rowid`.
- A conta de login da entidade (perfil `entidade`, já previsto na fase 1) é criada por `w9_fase3.f3_criar_conta_entidade`
  (SECURITY DEFINER, só perfil `entidade`): o papel de runtime continua sem INSERT em `w9_avaliacao.usuario`.
- `fase3-permissoes-runtime.sql`: SELECT e INSERT; UPDATE só onde há estado (inscrição, ordem, situação de documento,
  pedido, config de substituição, divergência; colunas de remoção do anexo e de inativação do crachá); DELETE só nas posições
  de ordem aberta. Nunca TRUNCATE nem DDL.
- Manifesto `sql/schema-fase3-postgres-v2.json` (PostgreSQL 16; era v1 até 13/12), medido como na fase 2; o runtime recusa
  schema divergente ou ausente. Gerar de novo: `node scripts/gerar-manifesto-fase3.mjs --gravar` (banco descartável).
- v2 (13/12, perfil de portaria): `sql/fase3-postgres-v2.sql` cria `f3_criar_conta_portaria`, irmã da função da entidade, e
  exige antes a migração v9 da fase 1. Detalhes em `docs/W9-FASE3-PERFIL-PORTARIA.md`.
- Código: `src/esquema-pg.js` (medição + adaptador: qualifica `f3_*`, `rowid`→`seq`, base64) e `instalarFase3`, que em
  PostgreSQL devolve o banco adaptado. O SQL das regras é o mesmo nos dois bancos.

## Reversão
`sql/fase3-postgres-reverter.sql` remove só `w9_fase3` (fases 1 e 2 intactas). O deploy faz backup completo antes (abaixo).

## Testes
- `npm test` (SQLite): 28.
- `npm run test:postgres` (banco descartável `w9_test_*`): os mesmos 28 testes rodando sobre o runtime PostgreSQL da fase 1
  com `w9_fase3`, mais `test/postgres.e2e.mjs` (manifesto, permissões do runtime, função da conta, schema alterado/ausente,
  reversão). Nos testes de gatilho o acesso direto ao banco roda como proprietário (as regras valem até para ele).

## Deploy (VPS, projeto `avaliacao-sistema`)
`sistema/fase3/deploy/compose.vps.yml` = compose da fase 2 com:
- `importar-fase3`: se faltar alguma etapa, `pg_dump -Fc` do banco inteiro em `dados/backups/antes-fase3-*.dump`
  (conferido com `pg_restore -l`) e aplica só o que falta, em ordem: fase 1 v9 (perfil `portaria`), schema `w9_fase3`
  (uma transação) e `w9_fase3` v2; depois, sempre, confere as permissões do runtime (`sql/fase3-permissoes-conferir.sql`),
  reaplica-as se faltar alguma e só então grava os marcadores `dados/schema-fase3-v1` e `-v2`. Com tudo aplicado, não
  muda nada (nem backup). Interrompido em qualquer etapa, a execução seguinte completa (auditoria geral P2-GERAL-04,
  `test/importar-fase3.e2e.mjs`);
- `app`: `fase3/src/servidor.js` (servidor integrado das fases 1 e 2 + rotas da fase 3);
- `verificar`: verificação da fase 2, sem mudanças, + páginas e rotas da fase 3.
Reverter o deploy: voltar o projeto ao compose da fase 2 com o `W9_REF` anterior (89a63e6…).
