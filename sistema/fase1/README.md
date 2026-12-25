# W9 Avaliação Eletrônica — candidato de integração da fase 1

Base: Incremento 18, ainda demonstrativo. Não homologado. Não fazer deploy em produção.
A área `sistema/fase1` é temporária para integração sem sobrescrever o protótipo existente.
O motor permanece byte a byte idêntico ao pacote local; conferir com a main antes de integrar.

## Testes e execução
Node 22.16.0. Neste diretório:

```sh
sha256sum -c MOTOR.sha256
npm test
python3 scripts/test-sanear-catalogo.py
```

Para ensaio local com dados sintéticos, use `node scripts/catalogo-sintetico.mjs /caminho/novo/catalogo.json`.
Consulte `src/fase1-db.js` para inicialização e `src/configuracao-banco.js` para seleção explícita do backend. Use uma chave de assinatura aleatória e um banco descartável. Nunca publique PINs, chaves, bancos ou catálogos reais.

O workflow raiz `w9-fase1-validacao.yml` contém verificações SQLite, PostgreSQL descartável e navegador. O CI remoto executa essas suítes e o lockfile está versionado. Consulte o CI do SHA em revisão; resultados anteriores não aprovam commits novos.

## Portões de encerramento
- Validar runtime PostgreSQL real, schema, privilégios, transações, falhas de COMMIT, carga, backup/restore e concorrência entre processos. Adaptador síncrono atual é experimental.
- Validar sincronização, reabertura offline, conflitos e revogação em tablets; confirmar envios definitivos pelo servidor.
- Validar regras versionadas por organização, pesos contextuais, soma/média por quesito, precisão e concursos separados. Nenhuma alteração de fórmula sem autorização específica.
- Validar impressão fiel ao modelo oficial, assinatura individual e QR. Não recalcular registros assinados.
- Recuperar a suíte original, rodar gabaritos privados em ambiente autorizado, simular competição, auditar isolamento, segurança e integridade. Zero P1/P2 antes de PR de entrega.
- Fase 2 e WhatsApp fora do escopo. Nenhum merge/deploy enquanto não homologado.

As fixtures desta área são sintéticas. Os documentos e testes com dados de referência privados permanecem fora da publicação. Os comentários preexistentes do motor não foram modificados para preservar seu hash.

## PostgreSQL da Frente A

Use PostgreSQL 16 em instância de ensaio (somente versões com manifesto aprovado são aceitas). Execute `npm ci` com o lockfile.
O runtime usa `W9_DB_BACKEND=postgresql`, `W9_PG_DEMO=1` e `W9_DATABASE_URL`.
Mantenha o proprietário do banco separado do usuário da aplicação. Após importar para um banco novo,
execute `psql -X -v ON_ERROR_STOP=1 -v runtime_role=<papel> -f sql/permissoes-runtime.sql`
como proprietário. Use o papel de runtime no servidor. Provisionamento e administração de
chaves e políticas usam o papel administrativo, em operação local.

Cada processo atende uma operação por vez na fronteira síncrona, com pool de uma conexão.
A transação mantém a conexão e o lock consultivo até o fim. Um erro de COMMIT descarta o canal.
Reinicie o processo afetado e confirme o estado pela ficha autenticada ou pelo mesmo identificador de envio.
O teste de carga cobre operação local. Latência remota e capacidade sob carga sustentada precisam de medição própria.

Use ferramentas da mesma versão principal do servidor. Para backup, use `pg_dump --schema=w9_avaliacao --exclude-table-data=w9_avaliacao.sessao`
com acesso administrativo e saída em diretório privado. Restaure em banco vazio, verifique os papéis,
execute a auditoria com a chave original e confira a contagem e os hashes antes de liberar o uso.
Conserve a chave separada do backup. Sessões devem ser reemitidas após a recuperação.
O CI ensaia importação de SQLite, concorrência entre dois servidores, falha de COMMIT, 90 fichas
assinadas e restauração em banco descartável.

### Rascunhos no aparelho e recuperação

A interface cifra rascunhos em AES-GCM e grava no IndexedDB com durabilidade estrita.
O estado **Gravando alterações** identifica edições em trânsito. **Cópia cifrada neste aparelho**
só aparece após a confirmação da transação local. O navegador ainda depende da durabilidade
que o sistema operacional e o dispositivo fornecem. A confirmação definitiva continua a cargo
do PostgreSQL local. O aplicativo não envia rascunhos automaticamente.
Ao recuperar uma cópia antiga, a migração valida a cifra, grava no IndexedDB e só depois remove
o legado correspondente. Uma revisão obsoleta não sobrescreve nem exclui a versão de outra aba.

O envio exige Web Locks em contexto seguro. A reserva exclusiva acompanha a ficha desde
a revisão local, passando pela preparação da assinatura, até o fim do POST e sua confirmação.
Após encerramento da aba, um envio possivelmente recebido continua guardado no IndexedDB
com a mesma identidade e dados. A aplicação confirma o registro pelo comprovante autenticado
ou permite repetir o mesmo envio. Uma cópia normal bloqueada pode ser recuperada reabrindo a
ficha ou descartada mediante confirmação. Feche as abas antigas ao atualizar o IndexedDB.

### Identidade do schema e indisponibilidade

O runtime verifica o manifesto v9 (`sql/schema-postgres-v9.json`) para PostgreSQL 16 no início do processo.

Schema v9 (13/12/2026): perfil `portaria` em `usuario`, usado só pela portaria da fase 3 (tela 21); na fase 1
essa conta entra mas não acessa nenhuma rota. No SQLite a migração roda ao abrir o banco (recria `usuario` com o
mesmo texto e o CHECK ampliado; recusa tabela diferente da v8). No PostgreSQL já publicado, aplique com backup
`sql/migracao-v9-perfil-portaria.sql` (reversão: `sql/migracao-v9-reverter.sql`, recusada se houver conta de
portaria). Ensaio em banco descartável: `node scripts/validar-migracao-v9-postgres.mjs` (v9 → v8 → v9 exatos).
O manifesto inclui definições de tabelas, colunas, constraints, índices, gatilhos, funções,
sequências, políticas e o estado dos gatilhos internos ligados a restrições, além dos privilégios
efetivos do usuário. Gere uma nova referência
com `node scripts/gerar-manifesto-postgres.mjs` em banco sintético descartável e revise
as alterações junto à migração correspondente.
O script de permissões se destina ao banco exclusivo do W9. Ele revoga do papel PUBLIC
a criação de tabelas temporárias nesse banco e a execução direta de funções do schema.
O servidor recusa credenciais administrativas.

A espera pelo escritor libera o event loop e termina com HTTP 503 se o lock continuar ocupado.
Somente a aquisição recusada antes da transação é repetida. Quedas de conexão, falhas de
consulta e COMMIT não são repetidas automaticamente. O bridge síncrono ainda pode bloquear
o processo durante consultas lentas. A espera por lock SQL é limitada a 400 ms, a execução SQL
a 5 s e a espera de uma operação no canal a 6,5 s. O startup tem prazo de 15 s. O canal expirado
é descartado e nunca reaberto. Quando a conexão se perde, mesmo sem pedido em curso, o servidor responde aos pedidos em
andamento e encerra com erro (`src/queda-banco.js`), para o supervisor local ou o Docker (`restart: unless-stopped`) subir outro
com conexão nova; sem um deles é preciso iniciar de novo à mão. O ensaio da Rodada 3 mede esses
limites em PostgreSQL real e cobre novos envios durante 60 s com 12 avaliadores.

### Limite de logins

Só falhas contam (`src/limite-login.js`; HTTP 429 com `Retry-After` e o tempo que falta):

- **conta naquele endereço:** 5 falhas livres; a partir daí a espera é de 30 s, 1, 2, 5 e 10 minutos, uma por nova falha. Zera
  com um login certo ou 10 minutos sem errar. PIN errado de um terceiro não trava a conta para quem entra de outro endereço;
- **conta somando os endereços:** 30 falhas em uma hora, para quem troca de endereço. Não vale para o endereço em que a conta
  entrou nas últimas 24 horas;
- **endereço, de qualquer conta:** 100 falhas em 10 minutos.

Reemitir o PIN (`src/reemitir-pin.js`) ou trocar a chave (`src/ciclo-chave.js`) libera a conta na hora. Quem usa a mesma rede
divide o mesmo endereço e ainda pode atrasar a entrada dos colegas pela espera acima. O endereço é o da conexão; IPv6 conta pelo
prefixo /64. Atrás de um proxy na mesma máquina (Traefik na VPS), defina `W9_PROXY_CONFIAVEL=1` (só aceito com `W9_HOST` de
loopback): o endereço passa a ser a última entrada de `X-Forwarded-For`, escrita pelo proxy. Sem a variável o cabeçalho é ignorado.

### Durabilidade e supervisão

O runtime e os CLIs PostgreSQL exigem `session_replication_role=origin`, `synchronous_commit=on`, `fsync=on` e `full_page_writes=on`. As conexões são verificadas na inicialização e a cada checkout; antes de COMMIT de escrita a sessão é novamente verificada, com `SET LOCAL synchronous_commit = 'on'` na transação. Divergência encerra o canal, sem repetir escrita nem confirmar sucesso. Não altere configurações de durabilidade durante a operação; administradores e armazenamento confiável continuam no perímetro de confiança. Corte de energia físico permanece portão da ADR 001.

Execute `npm run start:supervisionado` com `PORT` fixa (zero recusado), endereço e certificado estáveis. O supervisor reinicia o filho no mesmo endereço, não altera o banco nem repete gravações. Mantenha o processo supervisor sob o gerenciador de serviços do host; não execute duas instâncias intencionalmente. A origem HTTPS dos tablets e as chaves devem ser preservadas na contingência. Fencing entre equipamentos e RPO/RTO físico são portões separados.
