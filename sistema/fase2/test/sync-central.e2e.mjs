// P3-006-03: percurso REAL das ações da fase 2 (HTTP) -> registro imutável + auditoria no PostgreSQL de origem ->
// outbox transacional da fase 1 -> ingestão no schema central w9_sync (PostgreSQL descartável). Sem chamadas sintéticas a audit().
// Rodar: W9_PG_TEST_DISPOSABLE=1 PGHOST=127.0.0.1 PGDATABASE=w9_test_xxx PGUSER=... node --test test/sync-central.e2e.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Sincronização central da fase 2 (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase2.mjs');
  const { pg, papelRuntime } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { iniciar, novaApresentacao, enviarTodas, configRodeio, dados, dancou, SEGREDO } = await import('./apoio.js');
  const { adaptarBanco } = await import('../src/esquema.js');
  const { ingerir } = await import('../../fase1/src/sync-central.js');
  const { lerProximoEvento, cursorInicial, cursorDoEnvelope, validarEnvelope, TIPOS_FASE2 } = await import('../../fase1/src/sync-outbox.js');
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
    assert.equal((await tab(m.id, { acao: 'encerrar' })).status, 201);
    const m2 = await novaApresentacao(env, 'Grupo cancelado');
    assert.equal((await tab(m2.id, { acao: 'iniciar' })).status, 201);
    assert.equal((await tab(m2.id, { acao: 'cancelar', justificativa: 'queda de energia' })).status, 201);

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
}
