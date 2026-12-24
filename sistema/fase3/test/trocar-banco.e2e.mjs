// P3-DA23-02 (reauditoria do PR 24): pôr em operação um banco restaurado são duas mudanças de nome. Aqui roda o SCRIPT REAL
// (deploy/trocar-banco.sh) em bancos descartáveis, inclusive com a segunda mudança falhando depois de a primeira dar certo,
// sistema no ar, conexões abertas, troca parada no meio e queda da conexão; e o SQL do README, do jeito que o operador vai colar.
// Só com W9_FASE3_PG=1 (npm run test:postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as espera } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../deploy/trocar-banco.sh', import.meta.url));
const NO_AR = fileURLToPath(new URL('../../fase2/deploy/app-no-ar.sh', import.meta.url));
const README = fileURLToPath(new URL('../deploy/README.md', import.meta.url));
const opcoes = { skip: process.env.W9_FASE3_PG !== '1' && 'só no PostgreSQL (npm run test:postgres)' };
const psql = (banco, sql) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', banco, '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const REAL = spawnSync('sh', ['-c', 'command -v psql'], { encoding: 'utf8' }).stdout.trim();

// Dois bancos W9 em miniatura: `op` no v3 (com a tabela das decisões de TPO) e `novo` no v2, cada um com uma linha que o identifica.
function cenario(t) {
  assert.equal(process.env.W9_PG_TEST_DISPOSABLE, '1', 'só em PostgreSQL descartável');
  const base = 'w9_demo_t' + randomBytes(4).toString('hex');
  const op = base, novo = base + '_restaurado', guard = base + '_anterior', dir = mkdtempSync(join(tmpdir(), 'w9-troca-'));
  const porta = p => writeFileSync(join(dir, 'runtime.env'), p === null ? 'W9_HOST=127.0.0.1\n' : `W9_HOST=127.0.0.1\nPORT=${p}\n`); porta(1); // na porta 1 ninguém escuta: app parado
  const abertas = [];
  t.after(async () => {
    for (const p of abertas) p.kill();
    for (const b of psql('postgres', `SELECT datname FROM pg_database WHERE datname LIKE '${base}%'`).split('\n').filter(Boolean)) psql('postgres', `DROP DATABASE "${b}" WITH (FORCE)`);
    rmSync(dir, { recursive: true, force: true });
  });
  const criar = (nome, quem, v3) => {
    psql('postgres', `CREATE DATABASE "${nome}" TEMPLATE template0`);
    psql(nome, `CREATE SCHEMA w9_avaliacao; CREATE SCHEMA w9_fase2; CREATE SCHEMA w9_fase3; CREATE TABLE w9_fase2.f2_reabertura(x int);
      CREATE TABLE public.quem(nome text); INSERT INTO public.quem VALUES ('${quem}');` + (v3 ? 'CREATE TABLE w9_fase2.f2_tpo_decisao(x int);' : ''));
  };
  criar(op, 'atual', true); criar(novo, 'restaurado', false);
  const rodar = (...args) => {
    const extra = typeof args.at(-1) === 'object' ? args.pop() : {};
    const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PGDATABASE: op, W9_DADOS: dir, ...extra } });
    return { status: r.status, saida: r.stdout + r.stderr };
  };
  // Nome -> oid de tudo o que é deste teste: comparar antes e depois prova que nada mudou, e que nenhum banco sumiu.
  const nomes = () => Object.fromEntries(psql('postgres', `SELECT datname, oid FROM pg_database WHERE datname LIKE '${base}%' ORDER BY 1`).split('\n').filter(Boolean).map(l => l.split('|')));
  const quem = banco => psql(banco, 'SELECT nome FROM public.quem');
  // Alguém conectado de verdade ao banco; devolve depois de o PostgreSQL já mostrar a conexão.
  const conectar = async (banco, programa, segundos = 60) => {
    const p = spawn('psql', ['-X', '-q', '-d', banco, '-c', `SELECT pg_sleep(${segundos})`], { stdio: 'ignore', env: { ...process.env, PGAPPNAME: programa } }); abertas.push(p);
    while (psql('postgres', `SELECT count(*) FROM pg_stat_activity WHERE application_name = '${programa}' AND state = 'active'`) === '0') await espera(50);
    return p;
  };
  // `psql` com um desvio só no comando da transação (o único que entra pela entrada padrão, sem -c).
  const desvio = corpo => {
    const bin = mkdtempSync(join(dir, 'bin-')), arq = join(bin, 'psql');
    writeFileSync(arq, `#!/bin/sh\nREAL='${REAL}'; AQUI='${bin}'\ncase " $* " in *' -c '*) [ ! -f "$AQUI/caiu" ] || { echo 'sem conexão' >&2; exit 2; }; exec "$REAL" "$@";; esac\n${corpo}\n`, { mode: 0o755 });
    return { PATH: bin + ':' + process.env.PATH };
  };
  return { base, op, novo, guard, rodar, nomes, quem, conectar, desvio, porta, dir };
}

test('P3-DA23-02: --situacao não muda nada; a troca vale inteira, repetir não faz nada e --desfazer volta exatamente ao que era', opcoes, t => {
  const { op, novo, guard, rodar, nomes, quem } = cenario(t), antes = nomes();
  let r = rodar('--situacao', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /Sistema: parado/); assert.match(r.saida, /Ninguém conectado/); assert.match(r.saida, /TROCA NÃO FEITA/);
  assert.match(r.saida, new RegExp(`em operação  ${op}: existe \\(oid ${antes[op]}, w9_fase2 v3\\)`)); assert.match(r.saida, new RegExp(`restaurado   ${novo}: existe \\(oid ${antes[novo]}, w9_fase2 v2\\)`));
  assert.deepEqual(nomes(), antes);

  r = rodar(novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA FEITA/); assert.match(r.saida, /Publique o W9_REF que usa o w9_fase2 v2/);
  const depois = nomes();
  assert.deepEqual(depois, { [op]: antes[novo], [guard]: antes[op] }); assert.equal(quem(op), 'restaurado'); assert.equal(quem(guard), 'atual');

  r = rodar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /já está feita/); assert.deepEqual(nomes(), depois);
  r = rodar('--situacao', novo); assert.match(r.saida, /TROCA FEITA/);

  r = rodar('--desfazer', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA DESFEITA/); assert.match(r.saida, /w9_fase2 v3/);
  assert.deepEqual(nomes(), antes); assert.equal(quem(op), 'atual'); assert.equal(quem(novo), 'restaurado');
  r = rodar('--desfazer', novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /Nada a desfazer/); assert.deepEqual(nomes(), antes);
  assert.match(rodar('--situacao', novo).saida, /TROCA NÃO FEITA/);
});

test('P3-DA23-02: com o sistema no ar e sem uso (nenhuma conexão no banco) a troca recusa; sem saber se está parado, também', opcoes, async t => {
  // Achado no ensaio com o Docker: depois de 10 s sem uso o app fecha a conexão com o PostgreSQL e continua atendendo.
  const { novo, rodar, nomes, porta, dir } = cenario(t), antes = nomes(), web = createServer();
  await new Promise(ok => web.listen(0, '127.0.0.1', ok)); t.after(() => web.close()); porta(web.address().port);
  let r = rodar('--situacao', novo); assert.match(r.saida, new RegExp(`Sistema: NO AR \\(porta ${web.address().port}\\)`)); assert.match(r.saida, /Ninguém conectado/);
  r = rodar(novo); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /o sistema está no ar/); assert.match(r.saida, /docker compose stop app/); assert.match(r.saida, /Nada foi mudado/); assert.deepEqual(nomes(), antes);
  porta(null); r = rodar(novo); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /não deu para confirmar que o sistema está parado/); assert.deepEqual(nomes(), antes);
  assert.match(rodar('--situacao', novo).saida, /não deu para saber se está parado/);
  porta(1);
  r = rodar(novo, { W9_DADOS: '' }); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /Defina .*W9_DADOS/);
  r = rodar(novo, { PGPORT: '1' }); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /Nada foi mudado/); assert.doesNotMatch(r.saida, /NÃO CONFERIDO/);
  // Container que não enxerga a rede da máquina: a porta do app não aparece, mas a do PostgreSQL também não, e isso o denuncia.
  if (spawnSync('unshare', ['-n', 'true']).status === 0) {
    const noAr = (...antes) => { const [cmd, ...args] = [...antes, 'sh', NO_AR, dir]; return spawnSync(cmd, args, { encoding: 'utf8' }).status; };
    assert.equal(noAr(), 1, 'na rede da máquina: parado'); assert.equal(noAr('unshare', '-n'), 2, 'sem ver a rede: não sabe');
  }
  assert.deepEqual(nomes(), antes);
  assert.equal(rodar(novo).status, 0);
});

test('P3-DA23-02: com alguém conectado a qualquer um dos bancos a troca recusa, diz quem é, não derruba ninguém e não muda nada', opcoes, async t => {
  const { op, novo, rodar, nomes, conectar } = cenario(t), antes = nomes();
  for (const [banco, programa] of [[op, 'w9-app-teste'], [novo, 'w9-consulta-teste']]) {
    const p = await conectar(banco, programa);
    assert.match(rodar('--situacao', novo).saida, new RegExp(`${banco} \\| usuário \\S+ \\| programa ${programa}`));
    const r = rodar(novo);
    assert.equal(r.status, 1, r.saida); assert.match(r.saida, new RegExp(`${banco} \\| usuário \\S+ \\| programa ${programa}`)); assert.match(r.saida, /docker compose stop app/); assert.match(r.saida, /Nada foi mudado/);
    assert.deepEqual(nomes(), antes); assert.equal(p.exitCode, null, 'a conexão de quem estava lá continua viva');
    p.kill(); while (p.exitCode === null && p.signalCode === null) await espera(20);
    while (psql('postgres', `SELECT count(*) FROM pg_stat_activity WHERE application_name = '${programa}'`) !== '0') { psql('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = '${programa}'`); await espera(50); }
  }
  // Conexão passageira (o teste de saúde do container) não atrapalha: espera por ela e troca.
  await conectar(op, 'w9-saude-teste', 2);
  const r = rodar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA FEITA/);
  // O mesmo vale para a volta.
  await conectar(op, 'w9-app-volta'); const meio = nomes(), v = rodar('--desfazer', novo);
  assert.equal(v.status, 1, v.saida); assert.match(v.saida, /w9-app-volta/); assert.deepEqual(nomes(), meio);
});

test('P3-DA23-02: a primeira mudança de nome dá certo e a segunda falha: as duas são descartadas e o sistema continua com o banco de antes', opcoes, async t => {
  const { op, novo, rodar, nomes, quem, desvio } = cenario(t), antes = nomes();
  // Alguém se conecta ao restaurado DEPOIS da conferência de conexões e antes da troca: só a segunda mudança é recusada pelo PostgreSQL.
  const r = rodar(novo, desvio(`PGAPPNAME=w9-corrida "$REAL" -X -q -d ${novo} -c 'SELECT pg_sleep(9)' > /dev/null 2>&1 &\nsleep 1\nexec "$REAL" "$@"`));
  assert.equal(r.status, 1, r.saida); assert.match(r.saida, new RegExp(`database "${novo}" is being accessed by other users`));
  assert.match(r.saida, /descartadas juntas/); assert.match(r.saida, /Nada foi mudado/);
  assert.deepEqual(nomes(), antes); assert.equal(quem(op), 'atual');
  while (psql('postgres', "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'w9-corrida'") !== '0') await espera(200);
  assert.equal(rodar(novo).status, 0, 'depois que a conexão sai, repetir o mesmo comando conclui');
});

test('P3-DA23-02: troca feita à mão que parou no meio é reconhecida; repetir completa e --desfazer volta', opcoes, t => {
  const { op, novo, guard, rodar, nomes, quem } = cenario(t), antes = nomes();
  const parar = () => psql('postgres', `ALTER DATABASE "${op}" RENAME TO "${guard}"`);
  parar(); let r = rodar('--situacao', novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA PARADA NO MEIO/); assert.match(r.saida, /--desfazer para voltar/);
  r = rodar('--desfazer', novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA DESFEITA/); assert.deepEqual(nomes(), antes); assert.equal(quem(op), 'atual');
  parar(); r = rodar(novo); assert.equal(r.status, 0, r.saida); assert.match(r.saida, /completando/); assert.match(r.saida, /TROCA FEITA/);
  assert.deepEqual(nomes(), { [op]: antes[novo], [guard]: antes[op] });
  // Completada pelo script, a troca fica registrada e se desfaz como outra qualquer.
  assert.equal(rodar('--desfazer', novo).status, 0); assert.deepEqual(nomes(), antes);
  // Sem o restaurado, ainda dá para voltar ao banco de antes.
  parar(); psql('postgres', `DROP DATABASE "${novo}"`);
  assert.match(rodar(novo).saida, /rode com --desfazer/); assert.equal(rodar('--desfazer', novo).status, 0); assert.equal(quem(op), 'atual');
});

test('P3-DA23-02: nome errado, nome ocupado, banco incompleto e troca sem registro são recusados sem mudar nada', opcoes, t => {
  const { base, op, novo, guard, rodar, nomes, quem } = cenario(t);
  psql('postgres', `CREATE DATABASE "${base}_vazio" TEMPLATE template0`); const antes = nomes();
  const recusa = (motivo, ...args) => { const r = rodar(...args); assert.equal(r.status, 1, r.saida); assert.match(r.saida, motivo); assert.match(r.saida, /Nada foi mudado/); assert.deepEqual(nomes(), antes); };
  recusa(/não existe\. Confira o nome/, base + '_errado');
  recusa(/não tem os schemas das três fases/, base + '_vazio');
  recusa(/já existe um banco/, novo, base + '_vazio');
  recusa(/três nomes precisam ser diferentes/, op); recusa(/três nomes precisam ser diferentes/, novo, novo);
  recusa(/banco do próprio PostgreSQL/, 'postgres'); recusa(/nome de banco inválido/, `x"; DROP DATABASE "${novo}`); recusa(/nome de banco inválido/, `${novo}\nx`);
  for (const args of [[], ['--outra', novo], [novo, guard, 'sobra']]) { const r = rodar(...args); assert.equal(r.status, 1); assert.match(r.saida, /^Uso:/); assert.deepEqual(nomes(), antes); }
  // Troca feita com um nome e desfazer pedido com outro: sem o registro certo, um banco guardado qualquer não entra em operação.
  assert.equal(rodar(novo).status, 0); const feita = nomes();
  for (const args of [['--desfazer', base + '_errado'], ['--desfazer', novo, base + '_vazio'], [base + '_errado']]) {
    const r = rodar(...args); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /não tem o registro de uma troca com estes nomes/); assert.deepEqual(nomes(), feita);
  }
  assert.match(rodar('--situacao', base + '_errado').saida, /NÃO RECONHECIDA/); assert.equal(quem(op), 'restaurado');
});

test('P3-DA23-02: o resultado é lido do banco: resposta perdida com a troca gravada conta como feita; sem resposta nenhuma, código 2', opcoes, t => {
  const { op, novo, guard, rodar, nomes, desvio } = cenario(t), antes = nomes(), feita = { [op]: antes[novo], [guard]: antes[op] };
  let r = rodar(novo, desvio('"$REAL" "$@"; exit 2'));
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /TROCA FEITA/); assert.deepEqual(nomes(), feita);
  assert.equal(rodar('--desfazer', novo).status, 0);
  r = rodar(novo, desvio('"$REAL" "$@"; touch "$AQUI/caiu"; exit 2'));
  assert.equal(r.status, 2, r.saida); assert.match(r.saida, /NÃO CONFERIDO/); assert.doesNotMatch(r.saida, /Nada foi mudado|TROCA FEITA/);
  assert.match(rodar('--situacao', novo).saida, /Situação: TROCA FEITA/); assert.deepEqual(nomes(), feita);
});

test('P3-DA23-02: o procedimento à mão do README funciona como está escrito, inclusive com a segunda mudança recusada', opcoes, async t => {
  const { op, novo, guard, rodar, nomes, conectar } = cenario(t), antes = nomes();
  const texto = readFileSync(README, 'utf8'), blocos = [...texto.matchAll(/```sql\n([\s\S]*?)```/g)].map(m => m[1]).filter(b => b.includes('RENAME TO'));
  assert.equal(blocos.length, 1);
  const trocarNomes = s => s.replaceAll('w9_demo_sistema_anterior', guard).replaceAll('w9_demo_sistema', op).replaceAll('<restaurado>', novo);
  // Sem ON_ERROR_STOP, como numa sessão digitada: depois do erro o COMMIT vira ROLLBACK.
  const colar = () => { const r = spawnSync('psql', ['-X', '-At', '-d', 'postgres'], { input: trocarNomes(blocos[0]), encoding: 'utf8' }); return r.stdout + r.stderr; };
  const p = await conectar(novo, 'w9-mao-teste');
  let s = colar(); assert.match(s, /w9-mao-teste/); assert.match(s, /being accessed by other users/); assert.match(s, /ROLLBACK/); assert.deepEqual(nomes(), antes);
  p.kill(); psql('postgres', "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'w9-mao-teste'"); await espera(300);
  s = colar(); assert.doesNotMatch(s, /ERROR/); assert.deepEqual(nomes(), { [op]: antes[novo], [guard]: antes[op] });
  // As duas saídas de uma troca parada no meio, também como estão escritas.
  const saidas = [...texto.matchAll(/`(ALTER DATABASE [^`]+;)`/g)].map(m => trocarNomes(m[1]));
  assert.equal(saidas.length, 2);
  psql('postgres', `ALTER DATABASE "${op}" RENAME TO "${novo}"`); assert.match(rodar('--situacao', novo).saida, /PARADA NO MEIO/);
  psql('postgres', saidas[0]); assert.deepEqual(nomes(), { [op]: antes[novo], [guard]: antes[op] });
  psql('postgres', `ALTER DATABASE "${op}" RENAME TO "${novo}"`); psql('postgres', saidas[1]); assert.deepEqual(nomes(), antes);
});
