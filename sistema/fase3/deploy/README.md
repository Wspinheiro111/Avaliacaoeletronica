# Deploy da fase 3 na VPS (demonstração sintética)
Ver `docs/W9-FASE3-POSTGRES-E-DEPLOY.md`. `compose.vps.yml` substitui o compose da fase 2 no projeto `avaliacao-sistema`
(mesmos volumes). `importar-fase3.sh` faz backup do banco e aplica só o que falta (fase 1 v9, schema `w9_fase3`, `w9_fase3` v2), confere e completa as permissões do runtime e só então grava os marcadores (pode ser repetido depois de uma interrupção); `verificar-no-ar.mjs` roda a
verificação da fase 2 e as rotas da fase 3. Segredos continuam só no volume `dados`; nada é impresso.

## Queda do PostgreSQL

Se o banco reinicia ou a conexão cai, o processo da aplicação sai com erro e o Docker (`restart: unless-stopped`) sobe outro. Com o
banco fora, cada subida falha e o Docker tenta de novo com intervalo crescente (até cerca de 1 minuto); nada precisa ser feito à
mão. Nesse intervalo o Traefik responde 502 e as telas mostram "Servidor indisponível". Gravações sem resposta não são repetidas
pelo sistema: quem gravava confere e reenvia.

## Backup e recuperação oficial (PostgreSQL 16, auditoria geral P2-GERAL-12)

**Backup** (só lê o banco): `PGDATABASE=<banco> deploy/fazer-backup.sh <pasta>` gera `w9-<UTC>.dump` (pg_dump custom),
`w9-<UTC>.inventario` (linhas e md5 por tabela das três fases e gatilhos habilitados, lidos no mesmo snapshot do dump)
e `w9-<UTC>.sha256`. Pasta 0700, arquivos 0600. Guarde os três juntos e fora da VPS.

**Recuperação** (sempre num banco NOVO; o banco em operação nunca é escrito):

```
W9_RUNTIME_ROLE=w9_runtime W9_RUNTIME_URL=postgresql://w9_runtime:<senha>@127.0.0.1:38418/x \
W9_SIGNING_KEY=<chave do evento> deploy/restaurar-backup.sh <pasta>/w9-<UTC>.dump w9_demo_restaurado
```

**Certificada (padrão)**: exige ao lado do dump o manifesto `w9-<UTC>.sha256` listando exatamente o dump e o inventário,
e o `w9-<UTC>.inventario`; falta de um deles, manifesto incompleto ou arquivo trocado encerram sem restaurar.
**Emergencial** (`restaurar-backup.sh --emergencial ...`): só quando o manifesto ou o inventário se perderam. Faz as demais
conferências, lista as pendências e termina com **código 10** e "RESTAURAÇÃO EMERGENCIAL NÃO CERTIFICADA"; usar esse banco
exige decisão registrada do responsável. `W9_RUNTIME_ROLE` precisa ser o usuário de `W9_RUNTIME_URL`.

Conectado como proprietário dos schemas (PGHOST/PGUSER/PGPASSWORD do administrador). Etapas, cada uma fail-closed:

1. arquivo: manifesto sha256 completo e inventário (certificada), índice do `pg_restore`, schemas `w9_avaliacao`, `w9_fase2` e `w9_fase3`.
   O manifesto é lido linha a linha, sem expressão regular sobre os nomes: cada linha precisa ser exatamente
   `<64 hex minúsculos><2 espaços><nome>`, e o nome é comparado literalmente com o do dump e o do inventário pedidos.
   Linha malformada (um espaço, CR, maiúsculas, linha em branco), nome repetido ou qualquer outro nome (entrada extra)
   recusam em **ambos** os modos; o sha256 é calculado direto dos arquivos pedidos e comparado com o do manifesto;
2. papéis donos dos objetos e o de runtime existem (o de runtime sem privilégio administrativo e igual ao usuário da DSN
   de runtime); restauração em banco
   novo numa transação única (falhou, o banco novo é removido);
3. permissões de runtime das três fases reaplicadas, inclusive as de nível de banco que o `pg_dump` não leva (CONNECT,
   REVOKE TEMPORARY de PUBLIC), e conferidas;
4. inventário idêntico ao do backup e nenhum gatilho desabilitado;
5. sha256 recalculado de cada anexo, documento e anexo de substituição;
6. prova de destino: o administrador grava uma marca aleatória como comentário do banco novo e lê o início do
   postmaster da instância; a conexão do runtime (`W9_RUNTIME_URL`) precisa ler a mesma marca, o mesmo nome de banco e o
   mesmo início, senão a etapa falha ("a DSN do runtime aponta para outro banco ou outra instância"; um banco de mesmo
   nome e mesmo conteúdo noutra instância é recusado). A marca é apagada no fim. Depois, runtime real como o papel de runtime: manifestos das fases 1, 2 e 3, auditoria HMAC de fichas, classificações e
   manifestos com a chave do evento ("chave comprovada" só com ao menos um registro assinado conferido; sem nenhum, o
   relatório diz que a chave NÃO foi comprovada), escritor único, páginas e API (`deploy/verificar-restauracao.mjs`);
7. relatório. **Voltar à operação é manual**: apontar `W9_DATABASE_URL` para o banco novo, reiniciar e conferir com
   `verificar-no-ar.mjs`. Num servidor novo, crie antes os papéis (proprietário e `w9_runtime`).

Teste automatizado ponta a ponta (positivo, emergencial e recusas: dump truncado ou adulterado, sem manifesto, sem
inventário, manifesto incompleto, arquivos trocados entre backups, papel diferente da DSN, banco existente, inventário
divergente, chave errada, gatilho desabilitado, banco sem registros assinados; rodada 4: nome parecido com
metacaractere, prefixo, duplicado, entrada extra, hashes trocados, linha malformada, CRLF, e DSN de runtime numa segunda
instância PostgreSQL 16 descartável com banco de mesmo nome): `W9_FASE3_PG=1 node --test test/restauracao.e2e.mjs`, incluído em
`npm run test:postgres`.
