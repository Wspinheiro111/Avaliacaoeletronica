// Fase 3 no PostgreSQL: o que só existe lá (manifesto, permissões do papel de runtime, funções das contas de entidade e de
// portaria, atualização do banco já publicado e reversões).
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
  const { prepararPostgres, SQL_REVERTER, SQL_FASE3, SQL_FASE3_V2, SQL_PERMISSOES } = await import('../scripts/fixture-postgres-fase3.mjs');
  const { verificarSchemaFase3, medirSchemaFase3, MANIFESTO } = await import('../src/esquema-pg.js');
  const { instalarFase3, criarContaEntidade, criarContaPortaria } = await import('../src/esquema.js');
  const { readFileSync, writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const fase1Sql = n => fileURLToPath(new URL('../../fase1/sql/' + n, import.meta.url));

  test('Schema w9_fase3 confere com o manifesto; fases 1 e 2 continuam íntegras; o runtime não altera o que é imutável', t => {
    const amb = prepararPostgres();
    t.after(() => amb.limpar());
    const db = openPostgres(amb.dsn); // a fase 1 mede w9_avaliacao (manifesto v9) ao abrir: falharia se a fase 3 o alterasse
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
    // Conta de portaria (v2): só pela função, perfil fixo 'portaria', sem quesito; login repetido recusado pela fase 1.
    transaction(f3, () => criarContaPortaria(f3, { id: 'u-port-pg', eventoId: 'demo', nome: 'Portão fictício', login: 'portpg', hash: 'x' }));
    assert.equal(pg('-c', "SELECT perfil||'|'||coalesce(quesito,'-') FROM w9_avaliacao.usuario WHERE id='u-port-pg'"), 'portaria|-');
    assert.throws(() => transaction(f3, () => criarContaPortaria(f3, { id: 'u4', eventoId: 'demo', nome: 'x', login: 'portpg', hash: 'x' })), e => e.code === '23505');
    assert.throws(() => transaction(f3, () => criarContaPortaria(f3, { id: 'u5', eventoId: 'evento-inexistente', nome: 'x', login: 'x5', hash: 'x' })), e => e.code === '23503');
    // A função não é de uso público: um papel sem a permissão não a executa.
    assert.equal(pg('-c', "SELECT has_function_privilege('public', 'w9_fase3.f3_criar_conta_portaria(text,text,text,text,text)', 'EXECUTE')"), 'f');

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
    db = openPostgres(amb.dsn); // fase 1 continua abrindo (manifesto v9) e a fase 2 continua conferindo
    t.after(() => db.close());
    assert.equal(verificarSchemaFase2(db).major, 16);
    assert.throws(() => instalarFase3(db), e => e.code === 'W9_FASE3_SCHEMA_AUSENTE');
  });

  // O banco já publicado (fase 1 v8 + w9_fase3 v1) sobe para v9 + v2 pelas mesmas etapas de deploy/importar-fase3.sh, e volta.
  test('Atualização do banco publicado: fase 1 v8 → v9 e w9_fase3 v1 → v2, em ordem, com reversão exata', t => {
    const amb = prepararPostgres({ aplicarFase3: false });
    t.after(() => amb.limpar());
    const dir = mkdtempSync(join(tmpdir(), 'w9-f3v1-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
    // Estado publicado em 13/12: schema base + permissões SEM a linha da v2.
    const permV1 = join(dir, 'permissoes-v1.sql');
    writeFileSync(permV1, readFileSync(SQL_PERMISSOES, 'utf8').split('\n').filter(l => !l.includes('f3_criar_conta_portaria')).join('\n'));
    pg('-f', SQL_FASE3); pg('-v', 'runtime_role=' + amb.papel.user, '-f', permV1);
    let db = openPostgres(amb.dsn);
    const v1 = medirSchemaFase3(db); db.close();
    const esperado = MANIFESTO.postgresql['16'];
    assert.deepEqual(Object.keys(v1).filter(k => v1[k] !== esperado[k]).sort(), ['funcoes', 'privilegios_funcoes'], 'v1 difere da v2 só na função nova');
    pg('-f', fase1Sql('migracao-v9-reverter.sql')); // fase 1 como está publicada (v8)
    assert.throws(() => pg('-f', SQL_FASE3_V2), /migração v9 da fase 1/); // v2 exige a fase 1 v9
    // Etapas do importar-fase3.sh: A (fase 1 v9), C (w9_fase3 v2), permissões.
    pg('-f', fase1Sql('migracao-v9-perfil-portaria.sql'));
    pg('-f', SQL_FASE3_V2);
    pg('-v', 'runtime_role=' + amb.papel.user, '-f', SQL_PERMISSOES);
    db = openPostgres(amb.dsn); // confere o manifesto v9 da fase 1
    assert.equal(verificarSchemaFase2(db).major, 16);
    assert.equal(verificarSchemaFase3(db).major, 16); // manifesto v2
    db.close();
    assert.throws(() => pg('-f', SQL_FASE3_V2)); // repetir é recusado (função já existe)
    // Estado A (nenhuma conta de portaria): a reversão da v2 é permitida e volta EXATAMENTE à v1; a v2 se reaplica.
    const REV_V2 = fileURLToPath(new URL('../sql/fase3-postgres-v2-reverter.sql', import.meta.url));
    pg('-f', REV_V2);
    db = openPostgres(amb.dsn);
    assert.deepEqual(medirSchemaFase3(db), v1);
    db.close();
    pg('-f', SQL_FASE3_V2); pg('-v', 'runtime_role=' + amb.papel.user, '-f', SQL_PERMISSOES);
    db = openPostgres(amb.dsn);
    const f3 = instalarFase3(db);
    const antes = medirSchemaFase3(db);
    assert.deepEqual(Object.keys(antes).filter(k => antes[k] !== esperado[k]), [], 'v2 reaplicada confere com o manifesto v2');
    transaction(f3, () => criarContaPortaria(f3, { id: 'u-port', eventoId: 'demo', nome: 'Portão', login: 'portao', hash: 'x' }));
    db.close();
    // Estado B (existe conta de portaria): as DUAS reversões são recusadas, sem nenhuma alteração (reauditoria PR #20, P2-020-R2-01).
    assert.throws(() => pg('-f', REV_V2), /há contas de portaria/);
    assert.throws(() => pg('-f', fase1Sql('migracao-v9-reverter.sql')), /há contas de portaria/);
    db = openPostgres(amb.dsn);
    t.after(() => db.close());
    assert.deepEqual(medirSchemaFase3(db), antes, 'reversões recusadas não mudam o schema (função e privilégios incluídos)');
    assert.equal(pg('-c', "SELECT count(*) FROM w9_avaliacao.usuario WHERE perfil='portaria'"), '1');
  });

  // Auditoria da23173, achado 03: o ponto de entrada que roda na VPS (fase3/src/servidor.js).
  test('Auditoria da23173 (03): PostgreSQL cai e o servidor da fase 3 sai com erro; o processo seguinte atende sem repetir gravação', { timeout: 120000 }, async t => {
    const amb = prepararPostgres();
    t.after(() => amb.limpar());
    const { ensaiarQueda } = await import('../../fase2/test/queda-pg.js');
    await ensaiarQueda(t, { entrada: fileURLToPath(new URL('../src/servidor.js', import.meta.url)), dsn: amb.dsn, segredo: amb.segredo, papel: amb.papel.user, pg });
  });
}
