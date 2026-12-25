// P3-006-03: percurso REAL das ações da fase 2 (HTTP) -> registro imutável + auditoria no PostgreSQL de origem ->
// outbox transacional da fase 1 -> ingestão no schema central w9_sync (PostgreSQL descartável). Sem chamadas sintéticas a audit().
// Rodar: W9_PG_TEST_DISPOSABLE=1 PGHOST=127.0.0.1 PGDATABASE=w9_test_xxx PGUSER=... node --test test/sync-central.e2e.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Sincronização central da fase 2 (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase2.mjs');
  const { pg, papelRuntime } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { iniciar, novaApresentacao, enviarTodas, configRodeio, dados, dancou, cronometroVisto, SEGREDO } = await import('./apoio.js');
  const { adaptarBanco } = await import('../src/esquema.js');
  const { ingerir } = await import('../../fase1/src/sync-central.js');
  const { conferirCentral } = await import('../../fase1/src/sync-contrato-central.js');
  const { abrirCursor, sincronizarUm } = await import('../../fase1/src/sync-cursor.js');
  const { lerProximoEvento, cursorInicial, cursorDoEnvelope, validarEnvelope, TIPOS, TIPOS_FASE2 } = await import('../../fase1/src/sync-outbox.js');
  const driver = (await import('../../fase1/node_modules/pg/lib/index.js')).default;
  const SQL = new URL('../../fase1/sql/', import.meta.url);

  const amb = prepararPostgres();
  let ingestao, cliente, esquemaCentral = false;
  after(async () => {
    await cliente?.end().catch(() => {});
    if (esquemaCentral) pg('-c', 'DROP SCHEMA w9_sync CASCADE');
    ingestao?.close(); amb.limpar();
  });

  test('Ações reais da fase 2 chegam ao PostgreSQL central em cadeia íntegra e com o conteúdo gravado na origem', async t => {
    assert.equal(pg('-c', "SELECT count(*) FROM pg_namespace WHERE nspname='w9_sync'"), '0');
    pg('-f', fileURLToPath(new URL('sync-central.sql', SQL))); esquemaCentral = true;
    ingestao = papelRuntime();
    pg('-v', 'sync_role=' + ingestao.user, '-f', fileURLToPath(new URL('sync-central-permissoes.sql', SQL)));
    const [org, regulamento, versao] = pg('-F', '|', '-c', "SELECT e.org_id, e.regulamento_id, r.versao FROM w9_avaliacao.evento e JOIN w9_avaliacao.regulamento r ON r.id=e.regulamento_id AND r.org_id=e.org_id WHERE e.id='demo'").split('|');
    pg('-c', `INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('${org}','demo',1,'${ingestao.user}','${regulamento}','${versao}')`);
    cliente = new driver.Client({ connectionString: ingestao.dsn().href, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    await cliente.connect();

    // --- Ações reais, pela API HTTP da fase 2 sobre o runtime PostgreSQL ---
    const env = await iniciar(t, { banco: { db: openPostgres(amb.dsn), dir: mkdtempSync(join(tmpdir(), 'w9-f2sync-')) } });
    const { req, tokens } = env;
    assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
    const m = await novaApresentacao(env, 'Grupo sincronização');
    const dancas = m.dancas.map(d => d.id);
    await enviarTodas(env, m, s => {
      if (s.quesito !== 'interpretacao') return {};
      const d = dancas.indexOf(s.danca_id);
      return s.usuario_id === 'i4' && d === 0 ? { interp: 3.5, semDescritivo: [4, 5, 6] } : {};
    });
    const ri = tokens['rev-interpretacao'], base = '/api/fase2/revisao/' + m.id;
    let p = (await req(base, 'GET', null, ri)).dados;
    const i4 = p.unidades[0].fichas.find(f => f.usuario_id === 'i4');
    const acao = async b => req(base + '/acoes', 'POST', { versao: (await req(base, 'GET', null, ri)).dados.versao, ...b }, ri);
    assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'Rever no vídeo' })).status, 201);
    assert.equal((await acao({ acao: 'comentar', texto: 'Comentário geral' })).status, 201);
    assert.equal((await acao({ acao: 'retirar_devolucao', escala_id: i4.escala_id, texto: 'Revisor desiste' })).status, 201);
    // D3: nova devolução, reabertura pela coordenação e reassinatura pelo avaliador (f2_reabrir_ficha e f2_reassinar_ficha).
    assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'Devolvida de novo' })).status, 201);
    const reab = await req(`/api/fase2/apresentacoes/${m.id}/reabrir`, 'POST', { escala_id: i4.escala_id, fundamento: 'equivoco_verificado_em_video', motivo: 'Vídeo oficial confirma o equívoco' }, tokens.coord);
    assert.equal(reab.status, 201, JSON.stringify(reab.dados));
    const re = await req(`/api/fase2/reaberturas/${reab.dados.id}/enviar`, 'POST', { versao: 1, dados: dados('interpretacao', { interp: 3.5, semDescritivo: [4, 5, 6] }), manifesto_hash: m.hash, requisicao: 'sync-d3-' + 'a'.repeat(16) }, tokens.i4);
    assert.equal(re.status, 200, JSON.stringify(re.dados));
    p = (await req(base, 'GET', null, ri)).dados;
    for (const x of p.pendencias) assert.equal((await acao({ acao: 'manter', pendencia_id: x.id, texto: 'Conferido: ' + x.tipo })).status, 201);
    const lib = await req(base + '/liberar', 'POST', { versao: (await req(base, 'GET', null, ri)).dados.versao, manifesto_hash: m.hash }, ri);
    assert.equal(lib.status, 201, JSON.stringify(lib.dados));
    const tab = (id, b) => req('/api/fase2/tablado/' + id, 'POST', b, tokens.coord);
    assert.equal((await tab(m.id, { acao: 'iniciar' })).status, 201);
    assert.equal((await tab(m.id, { acao: 'encerrar', ...await cronometroVisto(env) })).status, 201);
    const m2 = await novaApresentacao(env, 'Grupo cancelado');
    assert.equal((await tab(m2.id, { acao: 'iniciar' })).status, 201);
    assert.equal((await tab(m2.id, { acao: 'cancelar', ciclo: 1, justificativa: 'queda de energia' })).status, 201);

    // TPO: o cronômetro só sugere; a decisão da coordenação também segue para o central.
    const m3 = await novaApresentacao(env, 'Grupo acima do tempo');
    const tpo = await req(`/api/fase2/tablado/${m3.id}/tpo`, 'POST', { decisao: 'confirmar', encerramento: dancou(adaptarBanco(env.db), m3, 1265), sugerido: 2 }, tokens.coord);
    assert.equal(tpo.status, 201, JSON.stringify(tpo.dados));

    // --- Origem -> outbox -> central ---
    const origem = openPostgres(amb.dsn);
    t.after(() => origem.close());
    const escopo = { org, evento: 'demo', epoca: 1 };
    let cursor = cursorInicial();
    const enviados = [];
    for (let i = 0; i < 2000; i++) {
      const envelope = lerProximoEvento(origem, escopo, cursor, SEGREDO);
      if (!envelope) break;
      const ack = await ingerir(cliente, envelope);
      assert.equal(ack.status, 'confirmado', JSON.stringify(ack));
      enviados.push(envelope); cursor = cursorDoEnvelope(envelope);
    }
    assert.ok(enviados.length > 10);
    const tipos = new Set(enviados.map(e => validarEnvelope(e).tipo));
    for (const tipo of TIPOS_FASE2) assert.ok(tipos.has(tipo), 'ação real da fase 2 transportada: ' + tipo);

    const central = (await cliente.query("SELECT seq, tipo, corpo, hash FROM w9_sync.evento ORDER BY seq")).rows;
    assert.equal(central.length, enviados.length);
    central.forEach((r, i) => { assert.equal(Number(r.seq), i + 1); assert.equal(r.corpo, enviados[i].corpo); assert.equal(r.hash, enviados[i].hash); });
    // Cada ação da fase 2 na auditoria de origem tem exatamente um evento central, na mesma ordem.
    const naOrigem = origem.prepare("SELECT acao FROM auditoria WHERE evento_id='demo' AND acao LIKE 'f2!_%' ESCAPE '!' ORDER BY id").all().map(r => r.acao);
    const noCentral = central.filter(r => r.tipo.startsWith('f2_')).map(r => r.tipo);
    assert.deepEqual(noCentral, naOrigem);
    // Os registros imutáveis f2_* citados na auditoria existem na origem (o `depois` carrega o hash/id do registro).
    const lic = JSON.parse(validarEnvelope(enviados.find(e => validarEnvelope(e).tipo === 'f2_liberar_quesito')).depois);
    assert.equal(origem.prepare('SELECT count(*) AS n FROM w9_fase2.f2_liberacao WHERE id=? AND hash=?').get(lic.liberacao_id, lic.hash).n, 1);
  });

  // Reauditoria do PR 24 (P2-DA23-01): central com o CHECK do main da23173, que ainda não conhece f2_tpo_decidir.
  test('Central sem a migração: a fila anda até o tipo novo, para com aviso próprio e continua depois de migrar', async t => {
    const atual = readFileSync(new URL('sync-central.sql', SQL), 'utf8'), antigo = atual.replace(",'f2_tpo_decidir'", '');
    assert.notEqual(antigo, atual);
    const [org, regulamento, versao] = pg('-F', '|', '-c', 'SELECT org, regulamento, versao_regulamento FROM w9_sync.autoridade').split('|');
    const dir = mkdtempSync(join(tmpdir(), 'w9-f2central-')), sqlAntigo = join(dir, 'central-antigo.sql');
    writeFileSync(sqlAntigo, antigo);
    pg('-c', 'DROP SCHEMA w9_sync CASCADE'); pg('-f', sqlAntigo);
    pg('-v', 'sync_role=' + ingestao.user, '-f', fileURLToPath(new URL('sync-central-permissoes.sql', SQL)));
    pg('-c', `INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('${org}','demo',1,'${ingestao.user}','${regulamento}','${versao}')`);
    const source = openPostgres(amb.dsn), cursor = abrirCursor(join(dir, 'cursor.sqlite'), { org, evento: 'demo', epoca: 1 }, { criar: true });
    t.after(() => { cursor.close(); source.close(); rmSync(dir, { recursive: true, force: true }); });
    const tipos = source.prepare(`SELECT acao FROM auditoria WHERE evento_id='demo' AND acao IN (${TIPOS.map(() => '?').join(',')}) ORDER BY id`).all(...TIPOS).map(r => r.acao);
    const primeiro = tipos.indexOf('f2_tpo_decidir');
    assert.ok(primeiro > 0, 'há uma decisão de TPO real no meio da fila');
    const um = () => sincronizarUm({ source, cursor, secret: SEGREDO, ingestao: e => ingerir(cliente, e) });
    const drenar = async () => { let n = 0, r; while ((r = await um()).estado === 'confirmado') n++; return { n, r }; };

    assert.deepEqual(await conferirCentral(cliente), { restricoes: [], tipos: ['f2_tpo_decidir'] }, 'a falta é visível antes de existir decisão de TPO');
    const parou = { n: primeiro, r: { estado: 'central_desatualizada', tipos: ['f2_tpo_decidir'] } };
    assert.deepEqual(await drenar(), parou, 'o que o central aceita continua sendo enviado');
    assert.deepEqual(await um(), parou.r, 'repetir dá o mesmo aviso, sem espera nem quarentena');
    const e = cursor.estado();
    assert.deepEqual([e.cursor.seq, e.pendente, e.tentativas, e.proxima, e.bloqueio], [primeiro, true, 0, 0, null]);
    assert.equal(pg('-c', "SELECT seq || ' ' || bloqueada || ' ' || (SELECT count(*) FROM w9_sync.quarentena) FROM w9_sync.autoridade"), primeiro + ' false 0');

    pg('-f', fileURLToPath(new URL('sync-central-migracao-f2.sql', SQL)));
    assert.deepEqual(await conferirCentral(cliente), { restricoes: [], tipos: [] });
    assert.deepEqual(await drenar(), { n: tipos.length - primeiro, r: { estado: 'sem_envio' } }, 'a mesma pendência segue, sem reconstruir o cursor');
    assert.deepEqual(pg('-c', "SELECT string_agg(tipo, ',' ORDER BY seq) FROM w9_sync.evento").split(','), tipos);
  });

  // Terceira rodada (P2-DA23-01): o nome do tipo aparece na regra, mas a regra não o aceita, ou outra regra o barra.
  test('Central fora do contrato: regras alteradas são achadas no PostgreSQL real, nada é gravado e a fila continua depois da correção', async t => {
    const [org] = pg('-c', 'SELECT org FROM w9_sync.autoridade').split('|'), linhas = () => pg('-c', 'SELECT count(*) FROM w9_sync.evento');
    assert.deepEqual(await conferirCentral(cliente), { restricoes: [], tipos: [] }, 'o contrato do código é o das regras de sql/ neste PostgreSQL');
    const dono = new driver.Client(); await dono.connect(); t.after(() => dono.end());
    const lista = (await dono.query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid='w9_sync.evento'::regclass AND conname='evento_tipo_check'")).rows[0].d.match(/ARRAY\[(.*?)\]/)[1];
    // NOT VALID só para a tabela com linhas aceitar a regra; "valida" deixa a definição como a de uma regra comum.
    const valida = "; UPDATE pg_constraint SET convalidated=true WHERE conrelid='w9_sync.evento'::regclass";
    const trocar = (regra, fim = valida) => `ALTER TABLE w9_sync.evento DROP CONSTRAINT evento_tipo_check; ALTER TABLE w9_sync.evento ADD CONSTRAINT evento_tipo_check CHECK(${regra}) NOT VALID${fim}`;
    const semLista = ['evento_tipo_check', 'falta a lista de tipos aceitos'];
    for (const [caso, sql, restricoes] of [
      ['refeita igual (controle)', trocar(`tipo IN (${lista})`), []],
      ['negada', trocar(`NOT (tipo IN (${lista}))`), semLista],
      ['NOT IN', trocar(`tipo NOT IN (${lista})`), semLista],
      ['com outra condição', trocar(`tipo IN (${lista}) AND tipo<>'f2_tpo_decidir'`), semLista],
      ['sem validar as linhas antigas', trocar(`tipo IN (${lista})`, ''), semLista],
      ['regra a mais', "ALTER TABLE w9_sync.evento ADD CONSTRAINT so_antigos CHECK(tipo<>'f2_tpo_decidir') NOT VALID" + valida, ['so_antigos']],
      ['duas listas', "ALTER TABLE w9_sync.evento ADD CONSTRAINT lista_curta CHECK(tipo IN ('enviar','salvar')) NOT VALID" + valida, ['evento_tipo_check', 'lista_curta']],
      ['regra a menos', 'ALTER TABLE w9_sync.evento DROP CONSTRAINT evento_hash_check', ["falta CHECK ((hash ~ '^[0-9a-f]{64}$'::text))"]],
    ]) {
      await dono.query('BEGIN');
      try { await dono.query(sql); assert.deepEqual(await conferirCentral(dono), { restricoes, tipos: restricoes.length ? [...TIPOS] : [] }, caso); } finally { await dono.query('ROLLBACK'); }
    }
    // Pela fila de verdade: central com uma regra a mais que barra só a decisão de TPO.
    const dir = mkdtempSync(join(tmpdir(), 'w9-f2contrato-')), source = openPostgres(amb.dsn);
    const autoridade = pg('-F', '|', '-c', 'SELECT regulamento, versao_regulamento FROM w9_sync.autoridade').split('|');
    pg('-c', 'DROP SCHEMA w9_sync CASCADE'); pg('-f', fileURLToPath(new URL('sync-central.sql', SQL))); pg('-v', 'sync_role=' + ingestao.user, '-f', fileURLToPath(new URL('sync-central-permissoes.sql', SQL)));
    pg('-c', `INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('${org}','demo',1,'${ingestao.user}','${autoridade[0]}','${autoridade[1]}')`);
    const cursor = abrirCursor(join(dir, 'cursor.sqlite'), { org, evento: 'demo', epoca: 1 }, { criar: true });
    t.after(() => { cursor.close(); source.close(); rmSync(dir, { recursive: true, force: true }); });
    const um = () => sincronizarUm({ source, cursor, secret: SEGREDO, ingestao: e => ingerir(cliente, e) });
    assert.equal((await um()).estado, 'confirmado');
    pg('-c', "ALTER TABLE w9_sync.evento ADD CONSTRAINT so_antigos CHECK(tipo<>'f2_tpo_decidir')");
    for (let i = 0; i < 2; i++) assert.deepEqual(await um(), { estado: 'central_fora_do_contrato', restricoes: ['so_antigos'] });
    const e = cursor.estado(); assert.deepEqual([e.cursor.seq, e.pendente, e.tentativas, e.bloqueio, linhas()], [1, true, 0, null, '1'], 'parou antes de gravar, sem quarentena');
    pg('-c', 'ALTER TABLE w9_sync.evento DROP CONSTRAINT so_antigos');
    let n = 0, r; while ((r = await um()).estado === 'confirmado') n++;
    assert.deepEqual(r, { estado: 'sem_envio' }); assert.equal(linhas(), String(n + 1)); assert.ok(n > 10);
  });
}
