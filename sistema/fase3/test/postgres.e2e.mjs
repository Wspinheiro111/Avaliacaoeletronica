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
  const { iniciar, novaApresentacao, configRodeio, dados } = await import('../../fase2/test/apoio.js');
  const { spawnSync } = await import('node:child_process');
  const { randomBytes } = await import('node:crypto');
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

  // Ressalva P3-DA23-07: a versão anterior à c07deb0 não mostra como foi gravado o desconto de pilcha fora das opções dela, ou em branco, e recusa a
  // ficha que o tem. O README manda guardar esses valores antes da volta. Aqui roda o comando COMO ESTÁ NO README, com um `docker` de mentira que
  // executa o psql nesta máquina, sobre fichas gravadas pela API de agora.
  test('P3-DA23-07: antes da volta, o comando do README mostra, com o valor original, só os rascunhos e as fichas reabertas que a versão anterior recusa ou muda', async t => {
    const amb = prepararPostgres(); t.after(() => amb.limpar());
    // Quem devolve a ficha a reabrir: um revisor de Indumentária, que o apoio dos testes não cria.
    pg('-c', "INSERT INTO w9_avaliacao.usuario(id,evento_id,nome,login,hash,perfil,quesito) SELECT 'rev-ind',evento_id,'Revisor indumentaria','rev-ind',hash,perfil,'indumentaria' FROM w9_avaliacao.usuario WHERE id='rev-harmonia'");
    const dir = mkdtempSync(join(tmpdir(), 'w9-f3pilcha-')), env = await iniciar(t, { banco: { db: openPostgres(amb.dsn), dir } }), { req, tokens } = env, revisor = await env.login('rev-ind');
    const config = configRodeio(); config.quesitos.indumentaria.revisor = true;
    assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config }, tokens.coord)).status, 200);
    const gravar = async (grupo, pecas, { enviada = false, quesito = 'indumentaria' } = {}) => {
      const m = await novaApresentacao(env, grupo), s = m.esperado.find(x => x.quesito === quesito);
      const ficha = { ...dados(quesito), ...(quesito === 'indumentaria' ? { estadoFiscalizacao: pecas.length ? 'desconto' : 'zero', fiscalizacao: pecas.map(([participante, descritivo, valor]) => ({ participante, descritivo, valor })) } : {}) };
      const salvar = async (versao, corpo = ficha) => {
        const r = await req('/api/planilhas/' + s.id + (enviada ? '/enviar' : ''), enviada ? 'POST' : 'PUT', { versao, dados: corpo, manifesto_hash: m.hash, ...(enviada ? { requisicao: randomBytes(16).toString('hex') } : {}) }, tokens[s.usuario_id]);
        assert.equal(r.status, 200, JSON.stringify(r.dados));
      };
      await salvar(0); return { m, s, ficha, salvar };
    };
    // Devolvida pelo revisor e reaberta pela coordenação; quem avaliou assina de novo com as mesmas peças ou, pela API, com outras.
    const reabrir = async ({ m, s, ficha }) => {
      const { versao } = (await req('/api/fase2/revisao/' + m.id, 'GET', null, revisor)).dados;
      const d = await req(`/api/fase2/revisao/${m.id}/acoes`, 'POST', { versao, acao: 'devolver', escala_id: s.id, texto: 'Rever a pilcha' }, revisor); assert.equal(d.status, 201, JSON.stringify(d.dados));
      const r = await req(`/api/fase2/apresentacoes/${m.id}/reabrir`, 'POST', { escala_id: s.id, fundamento: 'erro_formal_preenchimento', motivo: 'Conferir a pilcha' }, tokens.coord); assert.equal(r.status, 201, JSON.stringify(r.dados));
      return async (fiscalizacao = ficha.fiscalizacao) => {
        const n = await req(`/api/fase2/reaberturas/${r.dados.id}/enviar`, 'POST', { versao: r.dados.versao_anterior, dados: { ...ficha, fiscalizacao }, manifesto_hash: m.hash, requisicao: randomBytes(16).toString('hex') }, tokens[s.usuario_id]);
        assert.equal(n.status, 200, JSON.stringify(n.dados));
      };
    };
    const misto = await gravar('Grupo misto', [['07', 'Lenço; nó errado', .03], ['14', 'Bota', .05], ['21', 'Guaiaca', null]]);
    await gravar('Grupo só com opções antigas', [['01', 'a', .05], ['02', 'b', .1], ['03', 'c', .2], ['04', 'd', .5]]);
    await gravar('Grupo com o máximo', [['05', 'Sem pilcha', 2]]); await gravar('Grupo sem desconto', []); await gravar('Grupo de outro quesito', [], { quesito: 'musica' });
    await gravar('Grupo já enviado', [['33', 'Bombacha', .03]], { enviada: true });
    const assinarReaberta = await reabrir(await gravar('Grupo reaberto', [['41', 'Chapéu', .07], ['42', 'Colete', .1]], { enviada: true }));
    // Assinada com 0,050, corrigida para 0,080 e reaberta de novo: o que está em vigor é o 0,080.
    const corrigida = await gravar('Grupo corrigido', [['51', 'Faixa', .05]], { enviada: true }), corrigir = await reabrir(corrigida), peca = [{ ...corrigida.ficha.fiscalizacao[0], valor: .08 }];
    await corrigir(peca); const assinarCorrigida = await reabrir(corrigida);

    const README = readFileSync(new URL('../deploy/README.md', import.meta.url), 'utf8');
    const [comando, ...outros] = [...README.matchAll(/```\n([\s\S]*?)```/g)].map(b => b[1]).filter(b => b.includes('pesosFiscalizacao')); assert.equal(outros.length, 0);
    const { PGPASSWORD = '', ...ambiente } = process.env; writeFileSync(join(dir, 'admin.pw'), PGPASSWORD + '\n');
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\n[ "$1 $2 $3 $4 $5 $6 $7 $8" = 'compose run --rm --no-deps -T importar-fase3 sh -c' ] || { echo "docker chamado de outro jeito: $*" >&2; exit 99; }\nshift 8; exec sh -c "$@"\n`, { mode: 0o755 });
    // Transação só de leitura: se o comando gravasse alguma coisa, o banco recusaria.
    const rodar = env => spawnSync('bash', ['-c', comando], { encoding: 'utf8', env: { ...ambiente, PATH: dir + ':' + process.env.PATH, W9_DADOS: dir, LC_ALL: 'C.UTF-8', PGOPTIONS: '-c default_transaction_read_only=on', ...env } });
    const listar = () => {
      const r = rodar(); assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(r.stderr, '');
      return r.stdout.trim().split('\n').map(l => l.split('|').map(c => c.trim()));
    };
    const [titulos, , ...linhas] = listar();
    assert.deepEqual(titulos, ['evento', 'avaliador', 'grupo', 'ficha', 'participante', 'motivo', 'desconto']);
    const quem = [pg('-c', "SELECT nome FROM w9_avaliacao.evento WHERE id='demo'"), pg('-c', "SELECT nome FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='indumentaria'")];
    const rascunhos = [['07', 'Lenço; nó errado', '0.03'], ['21', 'Guaiaca', 'em branco']].map(o => [...quem, 'Grupo misto', 'rascunho', ...o]);
    assert.deepEqual(linhas, [[...quem, 'Grupo corrigido', 'reaberta', '51', 'Faixa', '0.08'], ...rascunhos, [...quem, 'Grupo reaberto', 'reaberta', '41', 'Chapéu', '0.07'], ['(4 rows)']]);
    // As opções fixas que o texto cita são as que o evento guarda no regulamento, e que a versão anterior mostra.
    const opcoes = JSON.parse(pg('-c', "SELECT config::jsonb->'indumentaria'->'pesosFiscalizacao' FROM w9_avaliacao.regulamento r JOIN w9_avaliacao.evento e ON e.regulamento_id=r.id WHERE e.id='demo'")).map(v => v.toFixed(3).replace('.', ','));
    assert.ok(README.includes(opcoes.slice(0, -1).join(', ') + ' ou ' + opcoes.at(-1)), opcoes.join(' '));
    // Assinadas de novo as reabertas e resolvido o rascunho por quem avalia, não sobra nada a conferir.
    await assinarReaberta(); await assinarCorrigida(peca); assert.deepEqual(listar().slice(2), [...rascunhos, ['(2 rows)']]);
    await misto.salvar(1, { ...misto.ficha, fiscalizacao: misto.ficha.fiscalizacao.map((o, i) => ({ ...o, valor: [.05, .05, .2][i] })) });
    assert.deepEqual(listar().slice(2), [['(0 rows)']]);
    // Ressalva P3-DA23-08: sem o PostgreSQL, ou com erro na consulta, não sai lista nenhuma, nem (0 rows), e o comando manda parar.
    for (const [env, erro] of [[{ PGHOST: '127.0.0.1', PGHOSTADDR: '127.0.0.1', PGPORT: '1' }, /connection to server/], [{ PGDATABASE: 'postgres' }, /"w9_avaliacao\.planilha"/]]) {
      const r = rodar(env); assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, erro); assert.match(r.stderr, /\nPARE AQUI: a lista falhou\. Não faça a volta sem ela\.\n$/);
    }
  });
}
