// P3-DA23-02 (reauditorias do PR 24): pôr em operação um banco restaurado são duas mudanças de nome. Aqui roda o SCRIPT REAL
// (deploy/trocar-banco.sh) em bancos descartáveis: a segunda mudança falhando depois de a primeira dar certo, sistema no ar, conexões
// abertas, troca parada no meio e queda da conexão; e, na quarta rodada, a origem do banco que entra: restauração conferida, backup
// escolhido, manifesto, evento e conteúdo. O certificado escrito aqui tem o formato do que restaurar-backup.sh grava; a corrente
// inteira (backup, restauração e troca, com os scripts reais e o runtime real) está em restauracao.e2e.mjs.
// Só com W9_FASE3_PG=1 (npm run test:postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as espera } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const caminho = p => fileURLToPath(new URL(p, import.meta.url));
const SCRIPT = caminho('../deploy/trocar-banco.sh'), NO_AR = caminho('../../fase2/deploy/app-no-ar.sh'), INVENTARIO = caminho('../sql/inventario-backup.sql');
const opcoes = { skip: process.env.W9_FASE3_PG !== '1' && 'só no PostgreSQL (npm run test:postgres)' };
const psql = (banco, sql) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', banco, '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const REAL = spawnSync('sh', ['-c', 'command -v psql'], { encoding: 'utf8' }).stdout.trim();
const sha = dados => createHash('sha256').update(dados).digest('hex');
const BK = 'w9-20261224T190931Z', OUTRO_BK = 'w9-20261220T080000Z';

// Dois bancos W9 em miniatura do MESMO evento: `op` no v3 (com a tabela das decisões de TPO) e `novo` no v2, restaurado do backup BK,
// que está em dir/backups. A tabela public.quem fica fora do inventário e diz qual banco é qual.
function cenario(t) {
  assert.equal(process.env.W9_PG_TEST_DISPOSABLE, '1', 'só em PostgreSQL descartável');
  const base = 'w9_demo_t' + randomBytes(4).toString('hex');
  const op = base, novo = base + '_restaurado', guard = base + '_anterior', dir = mkdtempSync(join(tmpdir(), 'w9-troca-')), pasta = join(dir, 'backups'); mkdirSync(pasta);
  const porta = p => writeFileSync(join(dir, 'runtime.env'), p === null ? 'W9_HOST=127.0.0.1\n' : `W9_HOST=127.0.0.1\nPORT=${p}\n`); porta(1); // na porta 1 ninguém escuta: app parado
  const abertas = [];
  t.after(async () => {
    for (const p of abertas) p.kill();
    for (const b of psql('postgres', `SELECT datname FROM pg_database WHERE datname LIKE '${base}%'`).split('\n').filter(Boolean)) psql('postgres', `DROP DATABASE "${b}" WITH (FORCE)`);
    rmSync(dir, { recursive: true, force: true });
  });
  // `sorteio` faz o papel dos códigos de dança, sorteados quando o evento é criado: igual é o mesmo evento, diferente é outro.
  const criar = (nome, quem, { v3 = false, sorteio = 'a1b2' } = {}) => {
    psql('postgres', `CREATE DATABASE "${nome}" TEMPLATE template0`);
    psql(nome, `CREATE SCHEMA w9_avaliacao; CREATE SCHEMA w9_fase2; CREATE SCHEMA w9_fase3; CREATE TABLE w9_fase2.f2_reabertura(x int); CREATE TABLE w9_fase3.f3_historico(x int);
      CREATE TABLE w9_avaliacao.evento(id text, org_id text, regulamento_id text, nome text); INSERT INTO w9_avaliacao.evento VALUES ('demo', 'org-demo', 'reg-demo', 'Rodeio fictício');
      CREATE TABLE w9_avaliacao.danca(id text, regulamento_id text); INSERT INTO w9_avaliacao.danca SELECT '${sorteio}-' || n, 'reg-demo' FROM generate_series(1, 3) n;
      CREATE TABLE w9_avaliacao.auditoria(em text); INSERT INTO w9_avaliacao.auditoria VALUES ('2026-12-24T19:0${v3 ? 7 : 5}:00.000Z');
      CREATE TABLE public.quem(nome text); INSERT INTO public.quem VALUES ('${quem}');` + (v3 ? 'CREATE TABLE w9_fase2.f2_tpo_decisao(x int);' : ''));
  };
  // Backup oficial do estado atual de `banco`: inventário e manifesto de verdade (o dump é só um arquivo; quem o lê é restaurar-backup.sh).
  const backup = (banco, nome) => {
    const arq = { dump: 'dump de ' + nome, inventario: execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', banco, '-f', INVENTARIO], { encoding: 'utf8' }) };
    for (const [f, dados] of Object.entries(arq)) writeFileSync(join(pasta, `${nome}.${f}`), dados);
    writeFileSync(join(pasta, nome + '.sha256'), Object.entries(arq).map(([f, dados]) => `${sha(dados)}  ${nome}.${f}\n`).join(''));
    return { nome, dump: sha(arq.dump), inv: sha(arq.inventario) };
  };
  const comentar = (banco, texto) => psql('postgres', `COMMENT ON DATABASE "${banco}" IS ${texto === null ? 'NULL' : `'${texto}'`}`);
  const comentario = banco => psql('postgres', `SELECT coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = '${banco}'`);
  const certificar = (banco, b, { situacao = 'certificada', versao = '-' } = {}) => { const c = `w9-restaurado: ${situacao}; backup ${b.nome}; dump ${b.dump}; inventario ${b.inv}; versao ${versao}; em 2026-12-24T19:10:00Z`; comentar(banco, c); return c; };
  criar(op, 'atual', { v3: true }); criar(novo, 'restaurado'); const b = backup(novo, BK), cert = certificar(novo, b);
  const rodar = (...args) => {
    const extra = typeof args.at(-1) === 'object' ? args.pop() : {};
    const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PGDATABASE: op, W9_DADOS: dir, ...extra } });
    return { status: r.status, saida: r.stdout + r.stderr };
  };
  const trocar = (...args) => rodar('--backup', BK, ...args);
  // Nome -> oid e comentário de tudo o que é deste teste: comparar antes e depois prova que nada mudou, e que nenhum banco sumiu.
  const nomes = () => Object.fromEntries(psql('postgres', `SELECT datname, oid FROM pg_database WHERE datname LIKE '${base}%' ORDER BY 1`).split('\n').filter(Boolean).map(l => l.split('|')));
  const tudo = () => Object.entries(nomes()).map(([n, o]) => [n, o, comentario(n)]);
  const recusa = (motivo, r, antes, codigo = 1) => { assert.equal(r.status, codigo, r.saida); assert.match(r.saida, motivo); assert.match(r.saida, /RECUSADO/); assert.match(r.saida, /Nada foi mudado/); assert.deepEqual(tudo(), antes); };
  const quem = banco => psql(banco, 'SELECT nome FROM public.quem');
  // Alguém conectado de verdade ao banco; devolve depois de o PostgreSQL já mostrar a conexão.
  const conectar = async (banco, programa, segundos = 60) => {
    const p = spawn('psql', ['-X', '-q', '-d', banco, '-c', `SELECT pg_sleep(${segundos})`], { stdio: 'ignore', env: { ...process.env, PGAPPNAME: programa } }); abertas.push(p);
    while (psql('postgres', `SELECT count(*) FROM pg_stat_activity WHERE application_name = '${programa}' AND state = 'active'`) === '0') await espera(50);
    return p;
  };
  // `psql` com um desvio só no comando da transação (o único que entra pela entrada padrão, sem -c nem -f).
  const desvio = corpo => {
    const bin = mkdtempSync(join(dir, 'bin-')), arq = join(bin, 'psql');
    writeFileSync(arq, `#!/bin/sh\nREAL='${REAL}'; AQUI='${bin}'\ncase " $* " in *' -c '*|*' -f '*) [ ! -f "$AQUI/caiu" ] || { echo 'sem conexão' >&2; exit 2; }; exec "$REAL" "$@";; esac\n${corpo}\n`, { mode: 0o755 });
    return { PATH: bin + ':' + process.env.PATH };
  };
  return { base, op, novo, guard, dir, pasta, porta, criar, backup, certificar, comentar, comentario, cert, rodar, trocar, nomes, tudo, recusa, quem, conectar, desvio };
}
// A identidade que o script mostra e aceita em --evento.
const identidade = r => { const m = r.saida.match(/--evento '([^']+)'/); assert.ok(m, r.saida); assert.match(m[1], /^org-demo\/demo#[0-9a-f]{16}$/); return m[1]; };

test('P3-DA23-02: --situacao não muda nada; a troca vale inteira, repetir não faz nada e --desfazer volta exatamente ao que era', opcoes, t => {
  const { op, novo, guard, rodar, trocar, nomes, tudo, quem, comentario, cert } = cenario(t), antes = nomes(), tudoAntes = tudo();
  let r = rodar('--situacao', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /Sistema: parado/); assert.match(r.saida, /Ninguém conectado/); assert.match(r.saida, /TROCA NÃO FEITA/);
  assert.match(r.saida, new RegExp(`em operação  ${op}: existe \\(oid ${antes[op]}, w9_fase2 v3, última gravação 2026-12-24T19:07:00.000Z\\)`));
  assert.match(r.saida, new RegExp(`restaurado   ${novo}: existe \\(oid ${antes[novo]}, w9_fase2 v2, última gravação 2026-12-24T19:05:00.000Z\\)`));
  assert.match(r.saida, new RegExp(`Origem: CONFERE\\. ${novo} é o backup ${BK}, inteiro e sem mudança, de: org-demo/demo#[0-9a-f]{16} \\(Rodeio fictício\\)`));
  assert.match(r.saida, new RegExp(`Próximo passo: rodar com --backup ${BK} no lugar de --situacao`)); assert.deepEqual(tudo(), tudoAntes);

  r = trocar(novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, new RegExp(`TROCA FEITA: ${novo}, o backup ${BK}, agora é ${op}`)); assert.match(r.saida, /Publique o W9_REF que usa o w9_fase2 v2/);
  const depois = nomes();
  assert.deepEqual(depois, { [op]: antes[novo], [guard]: antes[op] }); assert.equal(quem(op), 'restaurado'); assert.equal(quem(guard), 'atual');
  // O registro fica no próprio banco: de onde veio, que evento, qual banco ficou guardado, e o certificado inteiro.
  const reg = comentario(op); assert.ok(reg.endsWith('; ' + cert), reg);
  assert.match(reg, new RegExp(`^w9-troca: veio de ${novo}; anterior guardado em ${guard}; oid do anterior ${antes[op]}; evento org-demo/demo#[0-9a-f]{16}; script -; trocado em [0-9TZ:-]+; decisao -; `));

  const feita = tudo();
  r = trocar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /já está feita/); assert.deepEqual(tudo(), feita);
  r = rodar('--backup', OUTRO_BK, novo); assert.equal(r.status, 1, r.saida); assert.match(r.saida, new RegExp(`foi do backup ${BK}, e o pedido é ${OUTRO_BK}`)); assert.deepEqual(tudo(), feita);
  r = rodar('--situacao', novo); assert.match(r.saida, /TROCA FEITA/); assert.ok(r.saida.includes(reg));

  r = rodar('--desfazer', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA DESFEITA/); assert.match(r.saida, /w9_fase2 v3/);
  assert.deepEqual(tudo(), tudoAntes, 'nomes, bancos e o certificado do restaurado'); assert.equal(quem(op), 'atual'); assert.equal(quem(novo), 'restaurado');
  r = rodar('--desfazer', novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /Nada a desfazer/); assert.deepEqual(tudo(), tudoAntes);
  assert.match(rodar('--situacao', novo).saida, /TROCA NÃO FEITA/);
  assert.equal(trocar(novo).status, 0, 'desfeita e sem dado novo, dá para trocar de novo'); assert.deepEqual(nomes(), depois);
});

test('P3-DA23-02: com o sistema no ar e sem uso (nenhuma conexão no banco) a troca recusa; sem saber se está parado, também', opcoes, async t => {
  // Achado no ensaio com o Docker: depois de 10 s sem uso o app fecha a conexão com o PostgreSQL e continua atendendo.
  const { novo, rodar, trocar, tudo, recusa, porta, dir } = cenario(t), antes = tudo(), web = createServer();
  await new Promise(ok => web.listen(0, '127.0.0.1', ok)); t.after(() => web.close()); porta(web.address().port);
  let r = rodar('--situacao', novo); assert.match(r.saida, new RegExp(`Sistema: NO AR \\(porta ${web.address().port}\\)`)); assert.match(r.saida, /Ninguém conectado/);
  r = trocar(novo); recusa(/o sistema está no ar/, r, antes); assert.match(r.saida, /docker compose stop app/);
  porta(null); recusa(/não deu para confirmar que o sistema está parado/, trocar(novo), antes);
  assert.match(rodar('--situacao', novo).saida, /não deu para saber se está parado/);
  porta(1);
  r = trocar(novo, { W9_DADOS: '' }); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /Defina .*W9_DADOS/);
  r = trocar(novo, { PGPORT: '1' }); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /Nada foi mudado/); assert.doesNotMatch(r.saida, /NÃO CONFERIDO/);
  // Container que não enxerga a rede da máquina: a porta do app não aparece, mas a do PostgreSQL também não, e isso o denuncia.
  if (spawnSync('unshare', ['-n', 'true']).status === 0) {
    const noAr = (...antes) => { const [cmd, ...args] = [...antes, 'sh', NO_AR, dir]; return spawnSync(cmd, args, { encoding: 'utf8' }).status; };
    assert.equal(noAr(), 1, 'na rede da máquina: parado'); assert.equal(noAr('unshare', '-n'), 2, 'sem ver a rede: não sabe');
  }
  assert.deepEqual(tudo(), antes);
  assert.equal(trocar(novo).status, 0);
});

test('P3-DA23-02: com alguém conectado a qualquer um dos bancos a troca recusa, diz quem é, não derruba ninguém e não muda nada', opcoes, async t => {
  const { op, novo, rodar, trocar, tudo, recusa, conectar } = cenario(t), antes = tudo();
  for (const [banco, programa] of [[op, 'w9-app-teste'], [novo, 'w9-consulta-teste']]) {
    const p = await conectar(banco, programa);
    assert.match(rodar('--situacao', novo).saida, new RegExp(`${banco} \\| usuário \\S+ \\| programa ${programa}`));
    const r = trocar(novo);
    recusa(new RegExp(`${banco} \\| usuário \\S+ \\| programa ${programa}`), r, antes); assert.match(r.saida, /docker compose stop app/);
    assert.equal(p.exitCode, null, 'a conexão de quem estava lá continua viva');
    p.kill(); while (p.exitCode === null && p.signalCode === null) await espera(20);
    while (psql('postgres', `SELECT count(*) FROM pg_stat_activity WHERE application_name = '${programa}'`) !== '0') { psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '${programa}'`); await espera(50); }
  }
  // Conexão passageira (o teste de saúde do container) não atrapalha: espera por ela e troca.
  await conectar(op, 'w9-saude-teste', 2);
  const r = trocar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA FEITA/);
  // O mesmo vale para a volta.
  await conectar(op, 'w9-app-volta'); const meio = tudo();
  recusa(/w9-app-volta/, rodar('--desfazer', novo), meio);
});

test('P3-DA23-02: a primeira mudança de nome dá certo e a segunda falha: as duas são descartadas e o sistema continua com o banco de antes', opcoes, async t => {
  const { op, novo, trocar, tudo, recusa, quem, desvio } = cenario(t), antes = tudo();
  // Alguém se conecta ao restaurado DEPOIS da conferência de conexões e antes da troca: só a segunda mudança é recusada pelo PostgreSQL.
  // A troca só segue quando o PostgreSQL já mostra essa conexão.
  const r = trocar(novo, desvio(`PGAPPNAME=w9-corrida "$REAL" -X -q -d ${novo} -c 'SELECT pg_sleep(9)' > /dev/null 2>&1 &
n=0; until [ "$("$REAL" -X -qAt -d postgres -c "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'w9-corrida'")" = 1 ] || [ $n = 100 ]; do n=$((n+1)); sleep 0.1; done
exec "$REAL" "$@"`));
  recusa(new RegExp(`database "${novo}" is being accessed by other users`), r, antes); assert.match(r.saida, /descartadas juntas/); assert.equal(quem(op), 'atual');
  while (psql('postgres', "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'w9-corrida'") !== '0') await espera(200);
  assert.equal(trocar(novo).status, 0, 'depois que a conexão sai, repetir o mesmo comando conclui');
});

test('P3-DA23-02: troca feita à mão que parou no meio é reconhecida; repetir completa, e --desfazer volta com a confirmação do evento', opcoes, t => {
  const { op, novo, guard, rodar, trocar, nomes, tudo, recusa, quem, comentar, cert } = cenario(t), antes = nomes(), tudoAntes = tudo();
  const parar = () => psql('postgres', `ALTER DATABASE "${op}" RENAME TO "${guard}"`);
  parar(); const parada = tudo(); let r = rodar('--situacao', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA PARADA NO MEIO/); assert.match(r.saida, /Origem: CONFERE/); assert.match(r.saida, new RegExp(`Próximo passo: rodar com --backup ${BK} no lugar de --situacao para completar, ou com --desfazer para voltar`));
  comentar(novo, null); r = rodar('--situacao', novo); assert.match(r.saida, /Origem: NÃO CONFERE/); assert.match(r.saida, /Próximo passo: rodar com --desfazer para voltar\. Para completar, antes/); comentar(novo, cert);
  // Não há registro de uma troca feita à mão: quem diz que este era o banco em operação é a pessoa, pela identidade do evento.
  r = rodar('--desfazer', novo); recusa(/não há registro da troca/, r, parada); assert.match(r.saida, /última gravação em 2026-12-24T19:07:00/); const evento = identidade(r);
  recusa(/não há registro da troca/, rodar('--desfazer', '--evento', 'org-demo/demo#0000000000000000', novo), parada);
  r = rodar('--desfazer', '--evento', evento, novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA DESFEITA/); assert.deepEqual(tudo(), tudoAntes); assert.equal(quem(op), 'atual');
  // Completar compara o evento com o do banco que ficou guardado.
  parar(); r = trocar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /completando/); assert.match(r.saida, /TROCA FEITA/);
  assert.deepEqual(nomes(), { [op]: antes[novo], [guard]: antes[op] });
  // Completada pelo script, a troca fica registrada e se desfaz como outra qualquer.
  assert.equal(rodar('--desfazer', novo).status, 0); assert.deepEqual(tudo(), tudoAntes);
  // Sem o restaurado, ainda dá para voltar ao banco de antes.
  parar(); psql('postgres', `DROP DATABASE "${novo}"`);
  assert.match(trocar(novo).saida, /rode com --desfazer/); assert.equal(rodar('--desfazer', '--evento', evento, novo).status, 0); assert.equal(quem(op), 'atual');
});

test('P3-DA23-02: nome errado, nome ocupado, banco incompleto e troca sem registro são recusados sem mudar nada', opcoes, t => {
  const { base, op, novo, guard, rodar, trocar, tudo, recusa, quem, backup, certificar } = cenario(t), vazio = base + '_vazio';
  psql('postgres', `CREATE DATABASE "${vazio}" TEMPLATE template0`);
  // Incompleto, mas com o evento certo e certificado: falta o schema da fase 3.
  const falta = base + '_falta'; psql('postgres', `CREATE DATABASE "${falta}" TEMPLATE "${novo}"`); psql(falta, 'DROP SCHEMA w9_fase3 CASCADE'); certificar(falta, backup(falta, OUTRO_BK));
  const antes = tudo(), nao = (motivo, ...args) => recusa(motivo, trocar(...args), antes);
  nao(/não existe\. Confira o nome/, base + '_errado');
  recusa(/não tem os schemas das três fases/, rodar('--backup', OUTRO_BK, falta), antes);
  nao(/já existe um banco/, novo, vazio);
  nao(/três nomes precisam ser diferentes/, op); nao(/três nomes precisam ser diferentes/, novo, novo);
  nao(/banco do próprio PostgreSQL/, 'postgres'); nao(/nome de banco inválido/, `x"; DROP DATABASE "${novo}`); nao(/nome de banco inválido/, `${novo}\nx`);
  recusa(/nome de backup inválido/, rodar('--backup', '../' + BK, novo), antes); recusa(/falta dizer qual backup foi escolhido/, rodar(novo), antes);
  for (const args of [[], ['--outra', novo], ['--backup', BK, novo, guard, 'sobra'], [novo, '--backup'], ['--desfazer', '--backup', BK, novo], ['--desfazer', '--decisao', 'responsável fictício: teste', novo]]) {
    const r = rodar(...args); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /^Uso:/); assert.deepEqual(tudo(), antes);
  }
  // Troca feita com um nome e desfazer pedido com outro: sem o registro certo, um banco guardado qualquer não entra em operação.
  assert.equal(trocar(novo).status, 0); const feita = tudo();
  for (const args of [['--desfazer', base + '_errado'], ['--desfazer', novo, vazio], ['--backup', BK, base + '_errado']]) recusa(/não tem o registro de uma troca com estes nomes/, rodar(...args), feita);
  assert.match(rodar('--situacao', base + '_errado').saida, /NÃO RECONHECIDA/); assert.equal(quem(op), 'restaurado');
});

test('P3-DA23-02: o resultado é lido do banco: resposta perdida com a troca gravada conta como feita; sem resposta nenhuma, código 2', opcoes, t => {
  const { op, novo, guard, rodar, trocar, nomes, desvio } = cenario(t), antes = nomes(), feita = { [op]: antes[novo], [guard]: antes[op] };
  let r = trocar(novo, desvio('"$REAL" "$@"; exit 2'));
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA FEITA/); assert.deepEqual(nomes(), feita);
  assert.equal(rodar('--desfazer', novo).status, 0);
  r = trocar(novo, desvio('"$REAL" "$@"; touch "$AQUI/caiu"; exit 2'));
  assert.equal(r.status, 2, r.saida); assert.match(r.saida, /NÃO CONFERIDO/); assert.doesNotMatch(r.saida, /Nada foi mudado|TROCA FEITA/);
  assert.match(rodar('--situacao', novo).saida, /Situação: TROCA FEITA/); assert.deepEqual(nomes(), feita);
});

// ---- Quarta rodada: a troca era atômica, mas aceitava qualquer banco com os três schemas. Agora ele precisa provar de onde veio. ----

test('P3-DA23-02 (rodada 4): sem restauração conferida, ou de outro backup que não o escolhido, o banco não entra em operação', opcoes, t => {
  const { op, novo, pasta, rodar, trocar, tudo, recusa, quem, comentar, cert, criar, base } = cenario(t);
  const nao = (motivo, r = trocar(novo)) => { recusa(motivo, r, tudo()); const s = rodar('--situacao', novo); assert.equal(s.status, 0); assert.match(s.saida, /Origem: NÃO CONFERE, a troca vai recusar/); assert.match(s.saida, /TROCA NÃO FEITA\. Próximo passo: resolver o que diz a linha Origem\./); };
  // Um banco W9 completo e do mesmo evento, mas que ninguém restaurou nem conferiu: criado à mão, cópia, ou restauração que falhou no caminho.
  for (const c of [null, 'w9-restauracao:' + 'a'.repeat(32), cert.replace('certificada', 'conferida'), cert.replace(/; inventario [0-9a-f]+/, ''), cert + '\nlinha a mais', 'x\n' + cert]) { comentar(novo, c); nao(/não tem o certificado de uma restauração conferida/); }
  const copia = base + '_copia'; comentar(novo, cert); psql('postgres', `CREATE DATABASE "${copia}" TEMPLATE "${novo}"`);
  recusa(/não tem o certificado/, trocar(copia), tudo()); // a cópia não herda o certificado
  psql('postgres', `DROP DATABASE "${copia}"`); criar(copia, 'recriado'); recusa(/não tem o certificado/, trocar(copia), tudo());
  // Restaurado e conferido, mas de um backup que não é o escolhido.
  recusa(new RegExp(`foi restaurado do backup ${BK}, e o pedido é ${OUTRO_BK}`), rodar('--backup', OUTRO_BK, novo), tudo());
  // O backup oficial precisa estar em dados/backups, inteiro, e ser o mesmo de onde o banco veio.
  const arq = f => join(pasta, `${BK}.${f}`);
  for (const f of ['dump', 'inventario', 'sha256']) {
    const guardado = readFileSync(arq(f)); renameSync(arq(f), arq(f) + '.fora'); nao(new RegExp(`falta ${BK}\\.${f} em `));
    renameSync(arq(f) + '.fora', arq(f)); if (f !== 'sha256') { writeFileSync(arq(f), guardado + 'x'); nao(/não conferem com o manifesto/); writeFileSync(arq(f), guardado); }
  }
  const manifesto = readFileSync(arq('sha256'), 'utf8'), linhas = manifesto.trimEnd().split('\n');
  for (const m of [linhas[0] + '\n', manifesto + `${'0'.repeat(64)}  outro.dump\n`, manifesto.replace(/^[0-9a-f]/, x => (x === '0' ? '1' : '0')), linhas.map(l => l.replace('.dump', '.X').replace('.inventario', '.dump').replace('.X', '.inventario')).join('\n') + '\n', '']) { writeFileSync(arq('sha256'), m); nao(/o manifesto é outro/); }
  // Outro backup com o mesmo nome, coerente entre si, também não serve: o banco não veio dele.
  writeFileSync(arq('sha256'), manifesto.replace(linhas[0].slice(0, 64), sha('outro dump'))); const dump = readFileSync(arq('dump')); writeFileSync(arq('dump'), 'outro dump'); nao(/o manifesto é outro/); writeFileSync(arq('dump'), dump);
  writeFileSync(arq('sha256'), linhas.toReversed().join('\n') + '\n'); assert.equal(quem(op), 'atual');
  const r = trocar(novo); assert.equal(r.status, 0, 'com tudo no lugar, entra (a ordem das linhas do manifesto não importa): ' + r.saida); assert.equal(quem(op), 'restaurado');
});

test('P3-DA23-02 (rodada 4): banco de outro evento não entra, nem com o mesmo código e o mesmo nome; só com a identidade dele por extenso', opcoes, t => {
  const { op, novo, base, guard, rodar, tudo, recusa, quem, criar, backup, certificar, comentario } = cenario(t), outro = base + '_outro';
  // Outra instalação do sistema: mesma organização, mesmo código e mesmo nome de evento, danças com outros códigos. Restaurada e conferida, com o backup dela.
  criar(outro, 'outro evento', { sorteio: 'ffff' }); certificar(outro, backup(outro, OUTRO_BK)); const antes = tudo(), pedir = (...a) => rodar('--backup', OUTRO_BK, ...a);
  let r = pedir(outro); recusa(/não é do mesmo evento/, r, antes);
  const [emOperacao, doRestaurado] = [...r.saida.matchAll(/org-demo\/demo#[0-9a-f]{16}(?= \(Rodeio fictício\))/g)].map(m => m[0]); assert.notEqual(emOperacao, doRestaurado); assert.equal(identidade(r), doRestaurado);
  assert.match(rodar('--situacao', outro).saida, /NÃO CONFERE.*não é do mesmo evento/);
  // Confirmar com a identidade errada, inclusive a do evento em operação, não adianta.
  recusa(/não é do evento pedido em --evento/, pedir('--evento', emOperacao, outro), antes); recusa(/não é do evento pedido em --evento/, pedir('--evento', 'demo', outro), antes);
  r = pedir('--evento', doRestaurado, outro); assert.equal(r.status, 0, r.saida); assert.equal(quem(op), 'outro evento'); assert.match(comentario(op), new RegExp(`; evento ${doRestaurado} \\(confirmado à mão\\); `));
  // Na volta o --evento é opcional, porque há o registro da troca; informado, precisa ser o do banco que volta.
  recusa(/não é do evento pedido em --evento/, rodar('--desfazer', '--evento', doRestaurado, outro), tudo());
  assert.equal(rodar('--desfazer', '--evento', emOperacao, outro).status, 0); assert.deepEqual(tudo(), antes); assert.equal(quem(op), 'atual');
  // Banco sem evento nenhum, mesmo restaurado e conferido, não tem o que pôr em operação.
  const vazio = base + '_vazio'; criar(vazio, 'vazio'); psql(vazio, 'DELETE FROM w9_avaliacao.evento'); certificar(vazio, backup(vazio, OUTRO_BK));
  recusa(/não tem nenhum evento/, pedir(vazio), tudo()); recusa(/não tem nenhum evento/, pedir('--evento', emOperacao, vazio), tudo());
  // Sem ter com o que comparar (o banco em operação não abre como W9), também só com a identidade.
  psql(op, 'DROP TABLE w9_avaliacao.evento'); const semEvento = tudo();
  r = rodar('--backup', BK, novo); recusa(/não deu para ler o evento de .* e comparar/, r, semEvento); assert.equal(identidade(r), emOperacao);
  assert.equal(rodar('--backup', BK, '--evento', emOperacao, novo).status, 0); assert.equal(quem(op), 'restaurado'); assert.equal(quem(guard), 'atual');
});

test('P3-DA23-02 (rodada 4): banco que mudou depois de restaurado já não é o backup e não entra, também depois de uma volta desfeita', opcoes, t => {
  const { op, novo, rodar, trocar, tudo, recusa, quem, base } = cenario(t);
  const nao = tabela => { const r = trocar(novo); recusa(/mudou depois de restaurado e já não é o backup/, r, tudo()); assert.match(r.saida, new RegExp(`diferença em: ${tabela}\\)`)); assert.match(rodar('--situacao', novo).saida, /NÃO CONFERE.*mudou depois de restaurado/); };
  psql(novo, "UPDATE w9_avaliacao.auditoria SET em = '2026-12-24T19:05:00.001Z'"); nao('w9_avaliacao.auditoria'); psql(novo, "UPDATE w9_avaliacao.auditoria SET em = '2026-12-24T19:05:00.000Z'");
  psql(novo, 'INSERT INTO w9_fase2.f2_reabertura VALUES (1)'); nao('w9_fase2.f2_reabertura'); psql(novo, 'DELETE FROM w9_fase2.f2_reabertura');
  psql(novo, 'CREATE TABLE w9_fase2.f2_tpo_decisao(x int)'); nao('w9_fase2.f2_tpo_decisao'); psql(novo, 'DROP TABLE w9_fase2.f2_tpo_decisao'); // migrado para o v3 por engano
  psql(novo, "CREATE FUNCTION w9_fase3.f() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'; CREATE TRIGGER g BEFORE INSERT ON w9_fase3.f3_historico FOR EACH ROW EXECUTE FUNCTION w9_fase3.f()"); nao('w9_fase3'); psql(novo, 'DROP FUNCTION w9_fase3.f() CASCADE');
  assert.equal(trocar(novo).status, 0, 'de volta ao conteúdo do backup, entra');
  // Em operação ele recebe dados. Desfeita a troca, eles ficam nele; trocar de novo como se fosse o backup é recusado.
  psql(op, "INSERT INTO w9_avaliacao.auditoria VALUES ('2026-12-24T20:00:00.000Z')"); assert.equal(rodar('--desfazer', novo).status, 0); assert.equal(quem(op), 'atual');
  nao('w9_avaliacao.auditoria'); assert.match(trocar(novo).saida, /faça antes um backup dele e restaure esse/);
  assert.deepEqual(Object.keys(Object.fromEntries(tudo())), [base, novo], 'nenhum banco apagado');
});

test('P3-DA23-02 (rodada 4): restauração emergencial (sem manifesto ou sem inventário) só entra com a decisão escrita, que fica registrada', opcoes, t => {
  const { op, novo, pasta, rodar, trocar, tudo, recusa, comentario, backup, certificar } = cenario(t), b = backup(novo, BK);
  const cert = certificar(novo, b, { situacao: 'emergencial' }); for (const f of ['inventario', 'sha256']) rmSync(join(pasta, `${BK}.${f}`)); const antes = tudo();
  let r = trocar(novo); recusa(/a restauração de .* foi EMERGENCIAL/, r, antes); assert.match(r.saida, /--decisao/); assert.match(rodar('--situacao', novo).saida, /NÃO CONFERE.*EMERGENCIAL/);
  recusa(/a decisão precisa dizer quem decidiu e por quê/, trocar('--decisao', 'sim', novo), antes);
  // A decisão não dispensa o resto: conteúdo, backup e evento continuam conferidos.
  const decisao = "coordenação fictícia; manifesto 'perdido'\nno servidor";
  recusa(/foi restaurado do backup/, rodar('--backup', OUTRO_BK, '--decisao', decisao, novo), antes);
  psql(novo, 'INSERT INTO w9_fase2.f2_reabertura VALUES (1)'); recusa(/mudou depois de restaurado/, trocar('--decisao', decisao, novo), antes); psql(novo, 'DELETE FROM w9_fase2.f2_reabertura');
  r = trocar('--decisao', decisao, novo); assert.equal(r.status, 0, r.saida);
  assert.ok(comentario(op).endsWith(`; decisao coordenação fictícia, manifesto 'perdido' no servidor; ${cert}`), comentario(op));
  assert.equal(rodar('--desfazer', novo).status, 0); assert.deepEqual(tudo(), antes, 'o certificado volta como era, sem a decisão');
});

test('P3-DA23-02 (rodada 4): --desfazer só devolve à operação o banco que a troca guardou, não outro com o mesmo nome', opcoes, t => {
  const { op, novo, guard, rodar, trocar, nomes, tudo, recusa, quem, criar, base } = cenario(t), antes = nomes();
  assert.equal(trocar(novo).status, 0);
  psql('postgres', `ALTER DATABASE "${guard}" RENAME TO "${base}_x"`); criar(guard, 'impostor', { v3: true });
  recusa(new RegExp(`${guard} não é o banco que a troca guardou \\(oid ${antes[op]}, e agora ${nomes()[guard]}\\)`), rodar('--desfazer', novo), tudo());
  psql('postgres', `DROP DATABASE "${guard}"`); psql('postgres', `ALTER DATABASE "${base}_x" RENAME TO "${guard}"`);
  assert.equal(rodar('--desfazer', novo).status, 0); assert.equal(quem(op), 'atual'); assert.deepEqual(nomes(), antes);
});
