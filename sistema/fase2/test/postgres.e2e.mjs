// D1: a fase 2 sobre o runtime PostgreSQL da fase 1, em banco DESCARTÁVEL.
// Rodar: W9_PG_TEST_DISPOSABLE=1 PGHOST=127.0.0.1 PGDATABASE=w9_test_xxx PGUSER=... node --test test/postgres.e2e.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Fase 2 em PostgreSQL (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase2.mjs');
  const { pg } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { iniciar, novaApresentacao, enviarTodas, configRodeio } = await import('./apoio.js');
  const { adaptarBanco, instalarFase2 } = await import('../src/esquema.js');
  const { transaction } = await import('../../fase1/src/fase1-db.js');
  const { verificarSchemaFase2 } = await import('../src/esquema-pg.js');

  const amb = prepararPostgres();
  after(() => amb.limpar());
  const abrir = () => openPostgres(amb.dsn);

  test('Schema w9_fase2 confere com o manifesto e a fase 1 continua íntegra (manifesto v8 intacto)', t => {
    const db = abrir(); // a fase 1 mede w9_avaliacao ao abrir: falharia se w9_fase2 alterasse o schema dela
    t.after(() => db.close());
    const info = verificarSchemaFase2(db);
    assert.equal(info.major, 16);
    const adaptado = instalarFase2(db);
    assert.equal(adaptado.backend, 'postgresql');
    assert.equal(instalarFase2(db) !== null, true, 'idempotente');
    assert.equal(adaptarBanco(adaptado), adaptado, 'adaptação idempotente');
  });

  test('Fluxo completo da fase 2 em PostgreSQL: configuração, revisão, liberação, tablado e painel', async t => {
    const banco = { db: abrir(), dir: mkdtempSync(join(tmpdir(), 'w9-f2pg-')) };
    const env = await iniciar(t, { banco });
    const { req, tokens } = env;
    const db = adaptarBanco(env.db);
    assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
    const cfg = (await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados;
    assert.equal(cfg.versao, 1);
    assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 409, 'versão desatualizada');

    const m = await novaApresentacao(env, 'Grupo PostgreSQL');
    const dancas = m.dancas.map(d => d.id);
    await enviarTodas(env, m, s => {
      if (s.quesito !== 'interpretacao') return {};
      const d = dancas.indexOf(s.danca_id);
      if (s.usuario_id === 'i4' && d === 0) return { interp: 3.5, semDescritivo: [4, 5, 6] };
      if (s.usuario_id === 'i3' && d === 1) return { tradicionalidade: 0.05 };
      if (s.usuario_id === 'i5' && d === 2) return { interp: [3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 4], semDescritivo: [9] };
      return {};
    });

    const ri = tokens['rev-interpretacao'], base = '/api/fase2/revisao/' + m.id;
    let p = (await req(base, 'GET', null, ri)).dados;
    assert.equal(p.estado, 'pendencias');
    assert.deepEqual(p.pendencias.map(x => x.tipo).sort(), ['descritivo_ausente', 'desvio', 'nota_maxima', 'tradicionalidade']);
    const i4 = p.unidades[0].fichas.find(f => f.usuario_id === 'i4');
    assert.equal(i4.desvio, -0.32);
    const versao = async () => (await req(base, 'GET', null, ri)).dados.versao;
    const acao = async b => req(base + '/acoes', 'POST', { versao: await versao(), ...b }, ri);
    const liberar = async b => req(base + '/liberar', 'POST', { versao: await versao(), ...b }, ri);
    assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'Rever no vídeo e completar descritivos 4 a 6' })).status, 201);
    assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'de novo' })).status, 409);
    assert.equal((await acao({ acao: 'comentar', texto: 'Comentário geral' })).status, 201);
    assert.equal((await acao({ acao: 'retirar_devolucao', escala_id: i4.escala_id, texto: 'Revisor desiste após rever o vídeo' })).status, 201);
    for (const x of p.pendencias) assert.equal((await acao({ acao: 'manter', pendencia_id: x.id, texto: 'Conferido: ' + x.tipo })).status, 201);
    assert.equal((await acao({ acao: 'manter', pendencia_id: p.pendencias[0].id, texto: 'repetido' })).status, 409);
    p = (await req(base, 'GET', null, ri)).dados;
    assert.equal(p.estado, 'pronto');
    // Ordem do histórico = ordem de inserção (coluna seq no lugar do rowid).
    const hist = p.historico.map(a => a.acao);
    assert.deepEqual(hist.slice(0, 3), ['devolver', 'comentar', 'retirar_devolucao']);
    const lib = await liberar({ manifesto_hash: m.hash });
    assert.equal(lib.status, 201, JSON.stringify(lib.dados));
    assert.equal((await liberar({ manifesto_hash: m.hash })).status, 409);
    p = (await req(base, 'GET', null, ri)).dados;
    assert.equal(p.estado, 'liberado'); assert.equal(p.liberacao.valida, true);
    assert.equal(p.historico.length, 3 + 4);
    assert.equal(db.prepare("SELECT count(*) AS n FROM auditoria WHERE acao LIKE 'f2_revisao_%'").get().n, 7);

    // Tablado e painel de coordenação.
    const tab = b => req('/api/fase2/tablado/' + m.id, 'POST', b, tokens.coord);
    assert.equal((await tab({ acao: 'iniciar' })).status, 201);
    assert.equal((await tab({ acao: 'iniciar' })).status, 409);
    assert.equal((await tab({ acao: 'encerrar' })).status, 201);
    const c = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
    assert.equal(c.numeros.apresentacoes, 1); assert.equal(c.numeros.dancaram, 1);
    assert.equal(c.mapa[0].tablado.estado, 'encerrado');
    assert.equal(c.homologacao.disponivel, false);
    assert.equal(c.numeros.avaliadores, 12);
    // Escopo e perfil continuam valendo.
    assert.equal((await req('/api/fase2/coordenacao', 'GET', null, tokens.a1)).status, 403);
    assert.equal((await req('/api/fase2/revisao', 'GET', null, tokens.a1)).status, 403);

    // Imutabilidade para o runtime: não há UPDATE/DELETE/TRUNCATE nem gatilho que os permita.
    for (const sql of ['UPDATE f2_revisao_acao SET texto=?', 'DELETE FROM f2_liberacao WHERE id<>?', 'UPDATE f2_tablado SET justificativa=?', 'DELETE FROM f2_config_evento WHERE evento_id<>?'])
      assert.throws(() => transaction(db, () => db.prepare(sql).run('x')), e => e.code === '42501' || /permission|permiss/i.test(String(e.message) + String(e.code)), sql + ' deve ser negado ao papel de runtime (42501)');
  });

  test('Gatilhos do PostgreSQL recusam referência inválida e alteração, mesmo para o proprietário', () => {
    const adm = sql => pg('-c', sql);
    const coord = pg('-c', "SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='coord'");
    const falha = (sql, codigo) => assert.throws(() => adm(sql), e => e.message.includes(codigo) || String(e.stderr).includes(codigo), sql);
    falha("INSERT INTO w9_fase2.f2_config_evento VALUES('evento-inexistente',1,'{}','" + '0'.repeat(64) + "','" + coord + "',NULL,'x')", 'W9 fase 2');
    falha("INSERT INTO w9_fase2.f2_config_evento VALUES('demo',9,'x','" + '0'.repeat(64) + "','" + coord + "',NULL,'x')", 'check'); // hash não confere com o payload
    falha("UPDATE w9_fase2.f2_liberacao SET quesito='x'", 'W9 fase 2');
    const u = "INSERT INTO w9_fase2.f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,usuario_id,em) VALUES('t1','demo','apresentacao-inexistente',1,'iniciar','" + coord + "','x')";
    falha(u, 'apresentação fora do evento');
    falha("TRUNCATE w9_fase2.f2_tablado", 'W9 fase 2');
    falha("DELETE FROM w9_fase2.f2_revisao_acao", 'W9 fase 2');
  });

  test('Schema alterado, ausente ou com privilégio indevido é recusado antes de qualquer gravação', t => {
    const adm = sql => pg('-c', sql);
    const recusa = (codigo) => { const db = abrir(); try { assert.throws(() => instalarFase2(db), e => e.code === codigo, codigo); } finally { db.close(); } };
    adm('ALTER TABLE w9_fase2.f2_tablado ADD COLUMN extra TEXT');
    recusa('W9_FASE2_SCHEMA_COLUNAS');
    adm('ALTER TABLE w9_fase2.f2_tablado DROP COLUMN extra');
    adm('ALTER TABLE w9_fase2.f2_tablado DISABLE TRIGGER f2_tablado_imutavel');
    recusa('W9_FASE2_SCHEMA_GATILHOS');
    adm('ALTER TABLE w9_fase2.f2_tablado ENABLE TRIGGER f2_tablado_imutavel');
    adm('GRANT UPDATE ON w9_fase2.f2_tablado TO PUBLIC');
    recusa('W9_FASE2_SCHEMA_PUBLICO');
    adm('REVOKE UPDATE ON w9_fase2.f2_tablado FROM PUBLIC');
    // P2-006-02: propriedades estruturais das sequências de ordenação (incremento, direção, limites, ciclo, cache).
    for (const [alterar, restaurar] of [['INCREMENT BY 2', 'INCREMENT BY 1'], ['INCREMENT BY -1 RESTART 1000000', 'INCREMENT BY 1 RESTART 1000000'], ['CYCLE', 'NO CYCLE'], ['CACHE 5', 'CACHE 1'], ['MAXVALUE 1000000', 'MAXVALUE 9223372036854775807']]) {
      adm(`ALTER SEQUENCE w9_fase2.f2_revisao_acao_seq_seq ${alterar}`);
      recusa('W9_FASE2_SCHEMA_SEQUENCIAS');
      adm(`ALTER SEQUENCE w9_fase2.f2_revisao_acao_seq_seq ${restaurar}`);
    }
    adm('ALTER SEQUENCE w9_fase2.f2_tablado_seq_seq INCREMENT BY 3');
    recusa('W9_FASE2_SCHEMA_SEQUENCIAS');
    adm('ALTER SEQUENCE w9_fase2.f2_tablado_seq_seq INCREMENT BY 1');
    adm(`GRANT DELETE ON w9_fase2.f2_liberacao TO "${amb.papel.user}"`);
    recusa('W9_FASE2_SCHEMA_PRIVILEGIOS_TABELAS');
    adm(`REVOKE DELETE ON w9_fase2.f2_liberacao FROM "${amb.papel.user}"`);
    const db = abrir(); t.after(() => db.close());
    assert.doesNotThrow(() => instalarFase2(db), 'estado original restaurado');
  });

  test('Sem o schema w9_fase2 o montarFase2 recusa com código claro', async t => {
    adm: {
      pg('-c', 'ALTER SCHEMA w9_fase2 RENAME TO w9_fase2_off');
      try {
        const db = abrir();
        try {
          assert.throws(() => instalarFase2(db), e => e.code === 'W9_FASE2_SCHEMA_AUSENTE');
          // P2-006-01: o ponto de entrada integrado também recusa (não chega a escutar).
          const { criarAppIntegrado } = await import('../src/servidor-integrado.js');
          assert.throws(() => criarAppIntegrado({ db, secret: 'segredo-de-teste-somente-1234567890abcdef' }), e => e.code === 'W9_FASE2_SCHEMA_AUSENTE');
        } finally { db.close(); }
      } finally { pg('-c', 'ALTER SCHEMA w9_fase2_off RENAME TO w9_fase2'); }
    }
  });
}
