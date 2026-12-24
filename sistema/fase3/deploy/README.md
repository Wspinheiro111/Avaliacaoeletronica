# Deploy da fase 3 na VPS (demonstração sintética)
Ver `docs/W9-FASE3-POSTGRES-E-DEPLOY.md`. `compose.vps.yml` substitui o compose da fase 2 no projeto `avaliacao-sistema`
(mesmos volumes). `importar-fase3.sh` faz backup do banco e aplica só o que falta (fase 1 v9, schema `w9_fase3`, `w9_fase3` v2), confere e completa as permissões do runtime e só então grava os marcadores (pode ser repetido depois de uma interrupção); `verificar-no-ar.mjs` roda a
verificação da fase 2, as rotas da fase 3 e, com o endereço público, a conferência do proxy (abaixo). Segredos continuam só no volume `dados`; nada é impresso.

## Endereço de quem acessa atrás do Traefik

O limite de logins conta as falhas pelo endereço que o Traefik informa. `conferir-proxy.mjs` prova isso no servidor publicado e
roda sozinho no fim do deploy (serviço `verificar`). Para repetir à mão, na própria VPS:

```
node conferir-proxy.mjs /w9/dados https://avaliacao.w9sistemas.com.br
```

Ele faz uma tentativa de login de uma conta que não existe, com um `X-Forwarded-For` inventado, e lê no banco em qual contador
ela caiu. Não usa conta real e a contagem expira em 10 minutos.

| Saída | Significado | O que fazer |
|---|---|---|
| `OK` (0) | Conta por quem acessa e ignora endereço inventado | nada |
| `FALHA` (1) | Todos contam juntos, ou vale o endereço que o cliente inventa | conferir `W9_PROXY_CONFIAVEL=1` e o Traefik antes do evento |
| `INCONCLUSIVO` (2) | Outro proxy ou CDN na frente, ou o site não respondeu | descobrir quem está na frente; até lá o limite é compartilhado |

Nos dois últimos casos o sistema continua no ar e logins certos nunca contam; só o limite de falhas fica compartilhado ou contornável.

## Queda do PostgreSQL

Se o banco reinicia ou a conexão cai, o processo da aplicação sai com erro e o Docker (`restart: unless-stopped`) sobe outro. Com o
banco fora, cada subida falha e o Docker tenta de novo com intervalo crescente (até cerca de 1 minuto); nada precisa ser feito à
mão. Nesse intervalo quem responde é o Traefik, com 404 (container parado, a rota some) ou 502 (container subindo), e as telas mostram
"Servidor indisponível" nos dois casos. Gravações sem resposta não são repetidas pelo sistema: quem gravava confere e reenvia.

## Publicar a versão que leva o banco ao v3 (`w9_fase2`)

A versão nova recusa o banco v2 e a anterior recusa o v3, então a troca é feita com o sistema fora do ar, fora de horário de prova.

1. Publicar o compose com o novo `W9_REF`. O Compose para o app antigo antes de `importar` rodar. Se o app ainda estiver no ar,
   `importar.sh` recusa ("O sistema está no ar") antes do backup e sem mudar nada: assim nada é gravado entre o backup e a migração.
   Ele olha as conexões do app ao banco e também a porta do app, porque depois de 10 s sem uso o app fecha a conexão e segue no ar.
2. `importar.sh` faz o backup oficial em `dados/backups` (dump, inventário e sha256), migra e confere as permissões. Copie os três
   arquivos para fora da VPS.
3. `verificar` roda no fim. Só libere o uso com todas as linhas em `OK`.

Se `importar` recusar ou falhar, o app novo não sobe e o antigo já foi parado. Com o banco ainda no v2, publique de novo o `W9_REF`
anterior, ou feche a conexão que sobrou (`docker compose stop app`) e repita.

## Voltar atrás

Pare o app (`docker compose stop app`) e escolha pelo que foi gravado depois da troca:

**A. Nenhuma decisão de TPO registrada** (situação normal logo depois da troca). Nada se perde:

1. fazer um backup novo (`fazer-backup.sh`);
2. rodar `sistema/fase2/sql/fase2-postgres-v3-reverter.sql` como administrador. Ele só remove a tabela nova, e recusa se houver decisão;
3. publicar o `W9_REF` anterior.

**B. Já há decisão de TPO.** O script recusa, porque a decisão é histórico de pontuação. O caminho é **corrigir para a frente**, com
uma versão nova sobre o banco v3. Voltar ao backup só em último caso, porque descarta tudo o que foi gravado depois dele:

1. listar o que se perderia: `PGDATABASE=w9_demo_sistema deploy/dados-depois-do-backup.sh <pasta>/w9-<UTC>.inventario`. Compara tabela
   por tabela com o backup, só lê, e termina com código 0 (nada mudou), 3 (lista o que mudou) ou 1 (não deu para comparar, trate como perda);
2. mostrar a lista ao responsável pelo evento. Sem a decisão dele, parar aqui;
3. fazer um backup do estado atual (v3) e guardar fora da VPS;
4. restaurar o backup v2 num banco **novo**, com `restaurar-backup.sh` da versão **anterior** (ela confere o manifesto v2; precisa do
   Node 22 e do cliente do PostgreSQL 16 na máquina onde roda). O banco em operação não é escrito e continua disponível para consulta;
5. trocar os nomes dos bancos com `trocar-banco.sh` (abaixo). O compose migra e confere sempre `w9_demo_sistema`; apontar só
   `W9_DATABASE_URL` para outro nome faria a próxima publicação migrar o banco errado;
6. publicar o `W9_REF` anterior. O que estava na lista precisa ser lançado de novo; o banco guardado continua no servidor e a troca
   pode ser desfeita.

### Trocar os nomes dos bancos

Na VPS, na pasta do projeto, com o app parado (`docker compose stop app`) e sem publicar nada no meio. `<restaurado>` é o nome dado
em `restaurar-backup.sh`, e só serve se ela terminou em "RESTAURAÇÃO CONFERIDA". A senha é lida do volume `dados`.

```
trocar() { docker compose run --rm --no-deps importar-fase3 sh -c 'exec sh "$(ls -t /w9/src/*/sistema/fase3/deploy/trocar-banco.sh | head -1)" "$@"' trocar-banco "$@"; }
trocar --situacao <restaurado>     # 1. só mostra: bancos, versão de cada um, quem está conectado e o próximo passo
trocar <restaurado>                # 2. troca
trocar --situacao <restaurado>     # 3. confere: precisa dizer TROCA FEITA
```

A primeira linha define o comando `trocar`; colar de novo se abrir outro terminal. Ele procura o script entre as versões já baixadas no
servidor, então funciona também depois de publicado o `W9_REF` anterior, que não o tem. O banco atual fica guardado como
`w9_demo_sistema_anterior`; para outro nome, informe-o depois de `<restaurado>` nos três comandos. As duas mudanças de nome vão numa
transação só: ou valem as duas, ou nenhuma. O script não derruba conexão de ninguém, não apaga banco e não escreve dados.

| O que aparece | O que significa | O que fazer |
|---|---|---|
| `TROCA FEITA` (0) | O restaurado já é `w9_demo_sistema` | publicar o `W9_REF` que usa a versão do `w9_fase2` mostrada |
| `RECUSADO`, `o sistema está no ar` (1) | O app não foi parado; nada mudou | `docker compose stop app` e repetir |
| `RECUSADO`, com lista de conectados (1) | Alguém está usando um dos bancos; nada mudou | `w9_runtime` é o sistema: `docker compose stop app`. Outro usuário é backup ou consulta: esperar ou fechar. Repetir |
| `RECUSADO`, `being accessed by other users` (1) | Alguém se conectou no instante da troca; nada mudou | `--situacao` mostra quem é; fechar e repetir |
| `RECUSADO`, `já existe um banco` (1) | O nome para guardar está ocupado por uma troca antiga | repetir com outro nome no fim do comando |
| `RECUSADO`, outro motivo (1) | Nome errado ou banco incompleto; nada mudou | seguir a mensagem; `--situacao` lista os bancos do servidor |
| `NÃO CONFERIDO` (2) | O PostgreSQL caiu durante a troca | esperar voltar e rodar `--situacao`: diz se a troca valeu |
| `TROCA PARADA NO MEIO` na situação | Só a primeira mudança valeu (acontece em troca feita à mão, em dois comandos). `w9_demo_sistema` não existe, o sistema não sobe, nenhum dado se perdeu | repetir a troca, que completa; ou `--desfazer`, que volta ao banco de antes |

**Voltar da troca**, a qualquer momento, com o app parado: `trocar --desfazer <restaurado>`. O banco guardado volta a ser
`w9_demo_sistema` e o restaurado volta ao nome dele, com o que tiver sido gravado nesse meio tempo. Depois, publicar o `W9_REF` que
usa a versão mostrada.

**Sem o script** (por exemplo, numa versão que ainda não o tem), abrir o `psql` do container do banco e fazer o mesmo à mão:

```
docker compose ps app          # precisa aparecer parado ("Exited") ou não aparecer; se não, docker compose stop app
docker compose exec db psql -h 127.0.0.1 -p 38418 -U w9_admin -d postgres
```

```sql
-- 1. quem está conectado? Só continuar com a lista vazia. Lista vazia não prova que o app está parado (ele fecha a conexão
--    depois de 10 s sem uso): isso é o "docker compose ps app" acima
SELECT datname, usename, application_name, client_addr, pid FROM pg_stat_activity
 WHERE datname IN ('w9_demo_sistema', '<restaurado>') AND backend_type = 'client backend' AND pid <> pg_backend_pid();
-- 2. as duas mudanças juntas. Se uma der erro, digitar ROLLBACK; (nada muda) e voltar ao passo 1
BEGIN;
ALTER DATABASE w9_demo_sistema RENAME TO w9_demo_sistema_anterior;
ALTER DATABASE <restaurado> RENAME TO w9_demo_sistema;
COMMIT;
-- 3. conferir: w9_demo_sistema e w9_demo_sistema_anterior existem, <restaurado> não existe mais
SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY 1;
```

Se a conferência mostrar só `w9_demo_sistema_anterior` e `<restaurado>` (sem `w9_demo_sistema`), a troca parou no meio. Escolher **uma**:
completar com `ALTER DATABASE <restaurado> RENAME TO w9_demo_sistema;` ou voltar com
`ALTER DATABASE w9_demo_sistema_anterior RENAME TO w9_demo_sistema;`. Se o PostgreSQL disser `being accessed by other users`, voltar ao
passo 1. Uma troca feita à mão se desfaz à mão, com os mesmos comandos na ordem contrária.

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
7. relatório. **Voltar à operação é manual**: com o app parado, pôr o banco em operação com `trocar-banco.sh` (ver "Trocar os nomes
   dos bancos"), publicar e conferir com `verificar-no-ar.mjs`. Num servidor novo, crie antes os papéis (proprietário e `w9_runtime`).

Teste automatizado ponta a ponta (positivo, emergencial e recusas: dump truncado ou adulterado, sem manifesto, sem
inventário, manifesto incompleto, arquivos trocados entre backups, papel diferente da DSN, banco existente, inventário
divergente, chave errada, gatilho desabilitado, banco sem registros assinados; rodada 4: nome parecido com
metacaractere, prefixo, duplicado, entrada extra, hashes trocados, linha malformada, CRLF, e DSN de runtime numa segunda
instância PostgreSQL 16 descartável com banco de mesmo nome): `W9_FASE3_PG=1 node --test test/restauracao.e2e.mjs`, incluído em
`npm run test:postgres`.
