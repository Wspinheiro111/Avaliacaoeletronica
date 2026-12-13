// Fase 3 no PostgreSQL: o que só existe lá (manifesto, permissões do papel de runtime, função da conta da entidade, reversão).
// Os fluxos funcionais são os MESMOS testes do SQLite rodando com W9_FASE3_PG=1 (npm run test:postgres).
// Rodar: W9_PG_TEST_DISPOSABLE=1 PGHOST=127.0.0.1 PGDATABASE=w9_test_xxx PGUSER=... node --test test/postgres.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Fase 3 em PostgreSQL (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { transaction } = await import('../../fase1/src/fase1-db.js');
  const { pg } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { verificarSchemaFase2 } = await import('../../fase2/src/esquema-pg.js');
  const { prepararPostgres, SQL_REVERTER } = await import('../scripts/fixture-postgres-fase3.mjs');
  const { verificarSchemaFase3 } = await import('../src/esquema-pg.js');
  const { instalarFase3, criarContaEntidade } = await import('../src/esquema.js');

  test('Schema w9_fase3 confere com o manifesto; fases 1 e 2 continuam íntegras; o runtime não altera o que é imutável', t => {
    const amb = prepararPostgres();
    t.after(() => amb.limpar());
    const db = openPostgres(amb.dsn); // a fase 1 mede w9_avaliacao (manifesto v8) ao abrir: falharia se a fase 3 o alterasse
    t.after(() => db.close());
    assert.equal(verificarSchemaFase2(db).major, 16);
    assert.equal(verificarSchemaFase3(db).major, 16);
    const f3 = instalarFase3(db);
    assert.equal(instalarFase3(f3), f3, 'idempotente');

    // Conta da entidade só pela função (perfil fixo 'entidade'); o runtime não tem INSERT em usuario.
    transaction(f3, () => criarContaEntidade(f3, { id: 'u-ent-pg', eventoId: 'demo', nome: 'Entidade fictícia', login: 'entpg', hash: 'x' }));
    assert.equal(pg('-c', "SELECT perfil FROM w9_avaliacao.usuario WHERE id='u-ent-pg'"), 'entidade');
    const negado = e => e.code === '42501';
    assert.throws(() => transaction(f3, () => f3.prepare("INSERT INTO usuario VALUES(?,?,?,?,?,?,?)").run('u2', 'demo', 'x', 'x2', 'x', 'coordenador', null)), negado);
    assert.throws(() => transaction(f3, () => criarContaEntidade(f3, { id: 'u3', eventoId: 'evento-inexistente', nome: 'x', login: 'x3', hash: 'x' })), e => e.code === '23503');

    // Sem UPDATE/DELETE onde a fase 3 só inclui; sem DELETE fora das posições; sem TRUNCATE.
    for (const sql of ['UPDATE f3_historico SET acao=?', 'DELETE FROM f3_documento WHERE id<>?', 'UPDATE f3_anexo SET nome=?', 'UPDATE f3_cracha SET nome=?',
      'DELETE FROM f3_inscricao WHERE id<>?', 'UPDATE f3_portaria_liberacao SET resumo=?', 'UPDATE f3_config_inscricao SET payload=?'])
      assert.throws(() => transaction(f3, () => f3.prepare(sql).run('x')), negado, sql);
    assert.throws(() => pg('-c', 'TRUNCATE w9_fase3.f3_historico'), /TRUNCATE recusado/);
    // Arquivo adulterado (sha256 não confere com o conteúdo) é recusado pelo próprio banco.
    assert.throws(() => pg('-c', "INSERT INTO w9_fase3.f3_substituicao_anexo VALUES('a','s','comprovante','n','application/pdf',3,'" + '0'.repeat(64) + "','YWJj','x')"), /check/i);
  });

  test('Banco com o schema w9_fase3 alterado ou ausente é recusado; a reversão remove só a fase 3', t => {
    const amb = prepararPostgres();
    t.after(() => amb.limpar());
    pg('-c', 'CREATE INDEX f3_extra ON w9_fase3.f3_historico(acao)');
    let db = openPostgres(amb.dsn);
    assert.throws(() => instalarFase3(db), e => e.code === 'W9_FASE3_SCHEMA_INDICES');
    db.close();
    pg('-c', 'DROP INDEX w9_fase3.f3_extra');
    pg('-c', "INSERT INTO w9_fase3.f3_substituicao_config VALUES('demo',2,1,'x','2026-12-13T00:00:00Z')");
    pg('-f', SQL_REVERTER);
    assert.equal(pg('-c', "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'"), '0');
    db = openPostgres(amb.dsn); // fase 1 continua abrindo (manifesto v8) e a fase 2 continua conferindo
    t.after(() => db.close());
    assert.equal(verificarSchemaFase2(db).major, 16);
    assert.throws(() => instalarFase3(db), e => e.code === 'W9_FASE3_SCHEMA_AUSENTE');
  });
}
