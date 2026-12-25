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

Na VPS, na pasta do projeto, com o app parado (`docker compose stop app`) e sem publicar nada no meio. Só o cuidado com a pilcha começa
antes, com o sistema ainda no ar.

### Antes de parar o app: descontos de pilcha

Só quando a versão para onde voltar é mais antiga que a `c07deb0` (25/12/2026). Nas antigas, o desconto de cada peça sai de opções fixas:
0,050, 0,100, 0,200, 0,500 ou 2,000. Da `c07deb0` em diante ele é digitado, de 0,001 a 2,000, e pode ficar em branco no rascunho. O banco é
o mesmo, e a versão antiga não avisa da diferença:

| Gravado na versão nova | O que a antiga faz |
|---|---|
| Rascunho com desconto fora das opções, como 0,030 | O campo abre vazio, e **salvar ou enviar a ficha é recusado** ("Ocorrência de indumentária inválida"). O valor original continua no banco |
| Rascunho com o desconto em branco | O campo abre com **0,050 já escolhido**. Salvar ou enviar grava esse desconto, que ninguém informou |
| Ficha reaberta, com desconto fora das opções | **Reconfirmar é recusado**, e o grupo fica sem total até a versão nova voltar |
| Ficha enviada, com desconto fora das opções | A nota e a conferência não mudam; só o campo aparece vazio. Não a devolva nem reabra lá |

1. Com o sistema ainda no ar, peça a quem avalia Indumentária que preencha os descontos em branco, salve os rascunhos e reconfirme as fichas
   reabertas. O que não foi salvo fica só no navegador de cada um, e o passo 2 não mostra.
2. Pare o app e rode o comando abaixo, que só lê o banco. Ele mostra o que sobrou dos três primeiros casos, com o valor original, e termina
   com a contagem, como `(3 rows)`. Guarde o resultado; `(0 rows)` quer dizer que não há nada a conferir.
   **Se o comando falhar, não faça a volta.** Com o aviso `PARE AQUI`, ou sem a contagem no fim, a lista não saiu: tela vazia não é o mesmo
   que `(0 rows)`. Até aqui nada mudou. Resolva a causa e rode de novo; se for demorar, ligue o app (`docker compose start app`) e depois
   recomece do passo 1.
3. Feita a volta, entregue a cada avaliador a parte dele, antes que ele abra a ficha. No rascunho, quem decide é o avaliador: escolher uma
   das opções, ou não salvar até a versão nova voltar, quando o valor original aparece de novo. Ninguém escolhe outro valor só para a tela
   aceitar. A ficha reaberta só se reconfirma na versão nova: antes da volta, se ainda der para ligar o app, ou depois que ela voltar.

```
docker compose run --rm --no-deps -T importar-fase3 sh -c 'PGPASSWORD="$(cat "$W9_DADOS/admin.pw")" exec psql -X -v ON_ERROR_STOP=1' <<'SQL' \
  || { echo 'PARE AQUI: a lista falhou. Não faça a volta sem ela.' >&2; false; }
SELECT e.nome AS evento, u.nome AS avaliador, g.nome AS grupo, CASE WHEN a.id IS NULL THEN 'rascunho' ELSE 'reaberta' END AS ficha,
       o->>'participante' AS participante, o->>'descritivo' AS motivo, COALESCE(o->>'valor', 'em branco') AS desconto
  FROM w9_avaliacao.planilha p
  LEFT JOIN w9_fase2.f2_reabertura a ON a.escala_id = p.escala_id
       AND NOT EXISTS (SELECT 1 FROM w9_fase2.f2_ficha_versao n WHERE n.reabertura_id = a.id)
  LEFT JOIN w9_fase2.f2_ficha_versao v ON v.escala_id = p.escala_id AND v.versao = a.versao_anterior
  JOIN w9_avaliacao.escala s ON s.id = p.escala_id AND s.quesito = 'indumentaria'
  JOIN w9_avaliacao.evento e ON e.id = s.evento_id
  JOIN w9_avaliacao.regulamento r ON r.id = e.regulamento_id
  JOIN w9_avaliacao.usuario u ON u.id = s.usuario_id
  JOIN w9_avaliacao.grupo g ON g.id = s.grupo_id
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(v.payload::jsonb->'dados', p.dados::jsonb)->'fiscalizacao') AS o
 WHERE (p.status = 'rascunho' OR a.id IS NOT NULL) AND NOT (r.config::jsonb->'indumentaria'->'pesosFiscalizacao') @> (o->'valor')
 ORDER BY 1, 2, 3, 4, 5;
SQL
```

### Preparar os comandos

Os scripts da volta saem de **uma versão escolhida pelo SHA**, e não da mais recente que houver no servidor. Cole no terminal, com os
dois SHA completos no lugar (e de novo, se abrir outro terminal):

```
REV=<SHA da versão publicada agora>
ANTERIOR=<SHA da versão para onde voltar>
w9() { docker compose run --rm --no-deps importar-fase3 sh -c '
  cd "/w9/src/$0/sistema/fase3/deploy" && echo "7af3e21dfd3125d288ac0181c0c8096a77c5e7a29ca172c0f5ac503b14ec06e2  volta.sh" | sha256sum -c --status && exec sh volta.sh "$@"
  echo "RECUSADO: a versão \"$0\" não está no servidor, ou não é a deste texto. Nada foi executado." >&2; exit 1' "$REV" "$@"; }
w9
```

A última linha precisa responder `Scripts conferidos, da versão <REV>`. O `w9` confere o sha256 de `volta.sh`, e `volta.sh` confere o
dos outros scripts e do que eles usam, a cada comando e antes de rodar qualquer um. A senha é lida do volume `dados`.

- `REV` é a versão deste README, a que está publicada agora: `docker compose config | grep W9_SRC` mostra o SHA. Ele continua o mesmo até
  o fim da volta, também depois de publicada a anterior, que não tem estes scripts.
- `ANTERIOR` é a que estava publicada antes, anotada no deploy. As que estão no servidor:
  `docker compose run --rm --no-deps importar-fase3 ls /w9/src`.
- Se recusar com `não está no servidor, ou não é a deste texto`: confira o SHA. Se ele está certo, use o README daquela versão ou, se a
  pasta dela não está mais no servidor, baixe de novo pelo SHA: `W9_REF=$REV docker compose run --rm preparar`.
- Se recusar com `falta arquivo ou há arquivo diferente`: a pasta foi mexida ou o download parou no meio. Ponha-a de lado e baixe de novo:

  ```
  docker compose run --rm --no-deps preparar mv /w9/src/$REV /w9/src/$REV.mexida
  W9_REF=$REV docker compose run --rm preparar
  ```

### Escolher o caminho

**Em qualquer caminho, a volta só continua com o backup novo feito.** O comando do backup termina com uma linha que começa por
`Backup: /w9/dados/backups/w9-<UTC>.dump`. Se ele falhar, ou se essa linha não aparecer, pare ali: não reverta, não restaure, não troque o
banco e não publique. Até aqui nada mudou. Resolva a causa e rode de novo; se for demorar, ligue o app (`docker compose start app`) e depois
recomece do início.

**Primeiro, veja se a versão anterior usa o mesmo banco.** É o caso de todas a partir da `8f9b0bd`: na pasta dela aparece
`schema-fase2-postgres-v3.json`.

```
docker compose run --rm --no-deps importar-fase3 ls /w9/src/$ANTERIOR/sistema/fase2/sql
```

Se aparece, não há o que reverter nem restaurar, e nada se perde, nem as decisões de TPO. São só dois passos: um backup novo
(`w9 fazer-backup.sh /w9/dados/backups`) e, com ele feito, publicar o `W9_REF` anterior. **Não use os caminhos A e B**, que mexem no banco
sem necessidade.

Se o que aparece é `schema-fase2-postgres-v2.json` (`da23173` ou mais antiga), a versão anterior recusa o banco v3. O caminho depende do que
foi gravado depois de publicada a versão nova.

**A. Nenhuma decisão de TPO registrada** (situação normal logo depois da publicação). Nada se perde:

```
w9 fazer-backup.sh /w9/dados/backups &&  # 1. backup novo; se falhar, o passo 2 não roda
w9 fase2-postgres-v3-reverter.sql        # 2. só remove a tabela nova; recusa com o app no ar ou se houver decisão
```

3. publicar o `W9_REF` anterior.

**B. Já há decisão de TPO.** O passo 2 recusa, porque a decisão é histórico de pontuação. O caminho é **corrigir para a frente**, com
uma versão nova sobre o banco v3. Voltar ao backup só em último caso, porque descarta tudo o que foi gravado depois dele:

1. listar o que se perderia: `w9 dados-depois-do-backup.sh /w9/dados/backups/w9-<UTC>.inventario`. Compara tabela por tabela com o
   backup, só lê, e termina com código 0 (nada mudou), 3 (lista o que mudou) ou 1 (não deu para comparar, trate como perda);
2. mostrar a lista ao responsável pelo evento. Sem a decisão dele, parar aqui;
3. fazer um backup do estado atual (v3), com `w9 fazer-backup.sh /w9/dados/backups`, e guardar fora da VPS. Sem ele, parar aqui;
4. restaurar o backup v2 num banco **novo**. O `--sistema` faz a conferência com as permissões e o runtime da versão anterior, que é quem
   vai usar o banco. O banco em operação não é escrito. A primeira linha só copia o Node, que o container do PostgreSQL não tem:

   ```
   docker compose run --rm --no-deps preparar sh -c 'mkdir -p /w9/src/node && cp "$(command -v node)" /w9/src/node/'
   w9 restaurar-backup.sh --sistema /w9/src/$ANTERIOR/sistema /w9/dados/backups/w9-<UTC>.dump <restaurado>
   ```

5. trocar os nomes dos bancos (abaixo). O compose migra e confere sempre `w9_demo_sistema`; apontar só `W9_DATABASE_URL` para outro
   nome faria a próxima publicação migrar o banco errado;
6. publicar o `W9_REF` anterior. O que estava na lista precisa ser lançado de novo; o banco guardado continua no servidor e a troca
   pode ser desfeita.

### Trocar os nomes dos bancos

`<restaurado>` é o nome dado na restauração e `w9-<UTC>`, o backup escolhido (o nome dos arquivos, sem o final).

```
w9 trocar-banco.sh --situacao <restaurado>            # 1. só mostra: bancos, origem do restaurado, quem está conectado e o próximo passo
w9 trocar-banco.sh --backup w9-<UTC> <restaurado>     # 2. troca
w9 trocar-banco.sh --situacao <restaurado>            # 3. confere: precisa dizer TROCA FEITA
```

Ter os três schemas não basta para entrar em operação. O banco restaurado precisa:

- ter o **certificado** que `restaurar-backup.sh` grava nele quando a restauração termina conferida. Banco criado à mão, cópia e
  restauração que falhou no caminho não têm;
- ser do **backup escolhido**, com os três arquivos em `dados/backups` conferindo com o manifesto;
- ser do **mesmo evento** do banco em operação, comparado pelos códigos do evento, do regulamento e das danças, e não só pelo nome;
- continuar **igual ao backup**: linhas e md5 de cada tabela são refeitos na hora, com o sistema já parado.

O banco atual fica guardado como `w9_demo_sistema_anterior`; para outro nome, informe-o depois de `<restaurado>` nos três comandos. As
duas mudanças de nome vão numa transação só: ou valem as duas, ou nenhuma. O script não derruba conexão de ninguém, não apaga banco e
não escreve dados. O registro da troca (backup, evento, versão do script e hora) fica no próprio banco e aparece em `--situacao`.

| O que aparece | O que significa | O que fazer |
|---|---|---|
| `TROCA FEITA` (0) | O restaurado já é `w9_demo_sistema` | publicar o `W9_REF` que usa a versão do `w9_fase2` mostrada |
| `RECUSADO`, `o sistema está no ar` (1) | O app não foi parado; nada mudou | `docker compose stop app` e repetir |
| `RECUSADO`, com lista de conectados (1) | Alguém está usando um dos bancos; nada mudou | `w9_runtime` é o sistema: `docker compose stop app`. Outro usuário é backup ou consulta: esperar ou fechar. Repetir |
| `RECUSADO`, `being accessed by other users` (1) | Alguém se conectou no instante da troca; nada mudou | `--situacao` mostra quem é; fechar e repetir |
| `RECUSADO`, `não tem o certificado` (1) | O banco não veio de uma restauração conferida até o fim | restaurar o backup de novo, em outro banco |
| `RECUSADO`, `foi restaurado do backup`, `falta w9-...` ou `manifesto` (1) | O banco é de outro backup, ou os arquivos do backup faltam ou mudaram | conferir o nome; se for o caso, trazer de volta os três arquivos guardados fora da VPS |
| `RECUSADO`, `não é do mesmo evento` (1) | O banco é de outro evento, mesmo que o nome seja igual | parar e conferir o backup. Só se a mudança é mesmo o que se quer (servidor novo), repetir com o `--evento` que a mensagem mostra |
| `RECUSADO`, `mudou depois de restaurado` (1) | Alguém gravou nele e ele já não é o backup | restaurar de novo, em outro banco. Se o que foi gravado importa, fazer um backup dele e restaurar esse |
| `RECUSADO`, `foi EMERGENCIAL` (1) | Restaurado sem o manifesto ou sem o inventário | só com a decisão do responsável: `--decisao '<quem decidiu e por quê>'`, que fica no registro |
| `RECUSADO`, `já existe um banco` (1) | O nome para guardar está ocupado por uma troca antiga | repetir com outro nome no fim do comando |
| `RECUSADO`, outro motivo (1) | Nome errado ou banco incompleto; nada mudou | seguir a mensagem; `--situacao` lista os bancos do servidor |
| `NÃO CONFERIDO` (2) | O PostgreSQL caiu durante a troca | esperar voltar e rodar `--situacao`: diz se a troca valeu |
| `TROCA PARADA NO MEIO` na situação | Alguém trocou à mão e só a primeira mudança valeu. `w9_demo_sistema` não existe, o sistema não sobe, nenhum dado se perdeu | repetir a troca, que completa; ou `--desfazer`, que pede para confirmar o evento e volta ao banco de antes |

**Voltar da troca**, a qualquer momento, com o app parado: `w9 trocar-banco.sh --desfazer <restaurado>`. O banco guardado volta a ser
`w9_demo_sistema`, se for mesmo o que a troca guardou, e o restaurado volta ao nome dele, com o que tiver sido gravado nesse meio
tempo. Depois, publicar o `W9_REF` que usa a versão mostrada.

**Não troque os nomes à mão** (`ALTER DATABASE ... RENAME`): o PostgreSQL aceita qualquer banco, e nada disso é conferido.

## Backup e recuperação oficial (PostgreSQL 16, auditoria geral P2-GERAL-12)

**Backup** (só lê o banco): `PGDATABASE=<banco> deploy/fazer-backup.sh <pasta>` gera `w9-<UTC>.dump` (pg_dump custom),
`w9-<UTC>.inventario` (linhas e md5 por tabela das três fases e gatilhos habilitados, lidos no mesmo snapshot do dump)
e `w9-<UTC>.sha256`. Pasta 0700, arquivos 0600. Guarde os três juntos e fora da VPS.

**Recuperação** (sempre num banco NOVO; o banco em operação nunca é escrito). Na VPS, com o `w9` de "Preparar os comandos" e o Node
copiado (passo B.4), a DSN do runtime e a chave de assinatura são lidas do volume `dados`:

```
w9 restaurar-backup.sh /w9/dados/backups/w9-<UTC>.dump <restaurado>
```

Backup feito por uma versão com outro schema: acrescentar `--sistema /w9/src/<SHA daquela versão>/sistema`. Fora da VPS, numa máquina
com o Node 22 e o cliente do PostgreSQL 16, as duas vão no ambiente:

```
W9_RUNTIME_ROLE=w9_runtime W9_RUNTIME_URL=postgresql://w9_runtime:<senha>@127.0.0.1:38418/x \
W9_SIGNING_KEY=<chave do evento> deploy/restaurar-backup.sh <pasta>/w9-<UTC>.dump <restaurado>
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
7. relatório e **certificado**: o comentário do banco novo passa a dizer de qual backup ele veio (nome e sha256 do dump e do
   inventário), que versão o conferiu e quando. É a última coisa a ser feita: uma recusa em qualquer etapa deixa o banco sem ele, e
   `trocar-banco.sh` não o aceita. O certificado evita engano, não fraude: quem é administrador do banco consegue escrevê-lo à mão, e por
   isso a troca confere também os arquivos do backup e o conteúdo.

**Voltar à operação é manual**: com o app parado, pôr o banco em operação com `trocar-banco.sh` (ver "Trocar os nomes dos bancos"),
publicar e conferir com `verificar-no-ar.mjs`. Num servidor novo, crie antes os papéis (proprietário e `w9_runtime`) e ponha em
`runtime.env` a chave de assinatura do evento. Lá a troca vai pedir o `--evento`, porque o banco que nasce com o servidor é de outro.

Teste automatizado ponta a ponta (positivo, emergencial e recusas: dump truncado ou adulterado, sem manifesto, sem
inventário, manifesto incompleto, arquivos trocados entre backups, papel diferente da DSN, banco existente, inventário
divergente, chave errada, gatilho desabilitado, banco sem registros assinados; rodada 4: nome parecido com
metacaractere, prefixo, duplicado, entrada extra, hashes trocados, linha malformada, CRLF, e DSN de runtime numa segunda
instância PostgreSQL 16 descartável com banco de mesmo nome): `W9_FASE3_PG=1 node --test test/restauracao.e2e.mjs`, incluído em
`npm run test:postgres`. Lá também roda a corrente inteira: backup, restauração, troca, uso e volta. A troca dos nomes, com cada recusa,
está em `test/trocar-banco.e2e.mjs`, e os comandos de "Voltar atrás", como estão escritos aqui, em `test/volta.test.js` (sem PostgreSQL).
