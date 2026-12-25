// D1: a fase 2 sobre o runtime PostgreSQL da fase 1, em banco DESCARTÁVEL.
// Rodar: W9_PG_TEST_DISPOSABLE=1 PGHOST=127.0.0.1 PGDATABASE=w9_test_xxx PGUSER=... node --test test/postgres.e2e.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Fase 2 em PostgreSQL (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase2.mjs');
  const { pg } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { iniciar, novaApresentacao, enviarTodas, configRodeio, dados, dancou, cronometroVisto, pins, SEGREDO } = await import('./apoio.js');
  const { createApp } = await import('../../fase1/src/server.js');
  const { esquecerConta } = await import('../../fase1/src/limite-login.js');
  const { adaptarBanco, instalarFase2 } = await import('../src/esquema.js');
  const { transaction } = await import('../../fase1/src/fase1-db.js');
  const { verificarSchemaFase2 } = await import('../src/esquema-pg.js');
  const { ate, noMaximo, servidorSeparado, sessaoPsql } = await import('./disputa-pg.js');

  const amb = prepararPostgres();
  after(() => amb.limpar());
  const abrir = () => openPostgres(amb.dsn);
  // Com o banco ocupado, o servidor espera a vez por 1,5 s e então responde 503. Medido: de 1,51 a 1,71 s, e até 2,87 s na máquina mais lenta em
  // que rodamos, sobrecarregada de propósito. O resto é folga para o CI. Quem passa de 4 s perdeu o prazo, ou atende a fila um de cada vez.
  const ESPERA_MAXIMA = 4000;

  test('Schema w9_fase2 confere com o manifesto e a fase 1 continua íntegra (manifesto v9 intacto)', t => {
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
    // Duas telas (reauditoria do PR 24, 05): a confirmação aberta antes da retomada não mexe no ciclo novo.
    const tela1 = await cronometroVisto(env), fim = await tab({ acao: 'encerrar', ...tela1 });
    assert.equal(fim.status, 201, JSON.stringify(fim.dados));
    assert.equal((await tab({ acao: 'retomar', encerramento: fim.dados.id, justificativa: 'Encerrado por engano' })).status, 201);
    for (const b of [{ acao: 'encerrar', ...tela1 }, { acao: 'cancelar', ciclo: tela1.ciclo, justificativa: 'grupo errado' }]) {
      const r = await tab(b); assert.equal(r.status, 409, b.acao); assert.equal(r.dados.codigo, 'W9_FASE2_TEMPO_DESATUALIZADO');
    }
    assert.equal(db.prepare('SELECT count(*) AS n FROM f2_tablado WHERE apresentacao_id=? AND ciclo=2').get(m.id).n, 1, 'a recusa não grava no ciclo retomado');
    assert.equal((await tab({ acao: 'encerrar', ...await cronometroVisto(env) })).status, 201);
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

  test('D3 em PostgreSQL: devolver, reabrir, reassinar; só a coordenação reabre e o histórico é imutável', async t => {
    pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login'); // o limite de logins (por IP, 10 min) é do banco compartilhado entre os testes
    const banco = { db: abrir(), dir: mkdtempSync(join(tmpdir(), 'w9-f2pg-d3-')) };
    const env = await iniciar(t, { banco });
    const { req, tokens } = env;
    const db = adaptarBanco(env.db);
    // A configuração do evento (versão 1) já existe e trava no 1º manifesto; este teste a reaproveita.
    const m = await novaApresentacao(env, 'Grupo D3 PostgreSQL');
    await enviarTodas(env, m);
    const alvo = m.esperado.find(s => s.quesito === 'interpretacao' && s.usuario_id === 'i1' && s.danca_id === m.dancas[0].id);
    const ri = tokens['rev-interpretacao'], base = '/api/fase2/revisao/' + m.id;
    const versao = async () => (await req(base + '?quesito=interpretacao', 'GET', null, ri)).dados.versao;
    const valido = { escala_id: alvo.id, fundamento: 'erro_formal_preenchimento', motivo: 'Descritivo lançado no item errado' };
    const reabrir = (corpo, token = tokens.coord) => req(`/api/fase2/apresentacoes/${m.id}/reabrir`, 'POST', corpo, token);
    assert.equal((await reabrir(valido)).status, 409, 'sem devolução não reabre');
    assert.equal((await req(base + '/acoes', 'POST', { quesito: 'interpretacao', acao: 'devolver', escala_id: alvo.id, texto: 'Rever o item 4', versao: await versao() }, ri)).status, 201);
    assert.equal((await reabrir(valido, ri)).status, 403);
    assert.equal((await reabrir(valido, tokens.i1)).status, 403);
    assert.equal((await reabrir({ ...valido, motivo: ' ' })).status, 400);
    const r = await reabrir(valido);
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    const previa = async () => (await req(`/api/apresentacoes/${m.id}/previa`, 'POST', { tpo: 0, reg: 0, justificativa: 'teste D3 PG' }, tokens.coord)).dados;
    const pend = await previa();
    assert.equal(pend.completa, false); assert.deepEqual(pend.pendencias.map(x => x.estado), ['reaberta']);
    const corpo = { versao: 1, dados: dados('interpretacao', { interp: 3.4 }), manifesto_hash: m.hash, requisicao: randomUUID().replaceAll('-', '') };
    assert.equal((await req(`/api/fase2/reaberturas/${r.dados.id}/enviar`, 'POST', corpo, tokens.i2)).status, 404);
    const ok = await req(`/api/fase2/reaberturas/${r.dados.id}/enviar`, 'POST', corpo, tokens.i1);
    assert.equal(ok.status, 200, JSON.stringify(ok.dados)); assert.equal(ok.dados.versao, 2);
    assert.equal((await previa()).completa, true);
    // O runtime não consegue alterar nem apagar o histórico (42501), com ou sem gatilho.
    for (const sql of ['UPDATE f2_reabertura SET motivo=?', 'DELETE FROM f2_ficha_versao WHERE id<>?'])
      assert.throws(() => transaction(db, () => db.prepare(sql).run('x')), e => e.code === '42501' || /permission|permiss/i.test(String(e.message) + String(e.code)), sql);
    assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM f2_reabertura').get().n), 1);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE acao IN ('f2_reabrir_ficha','f2_reassinar_ficha')").get().n), 2);
  });

  test('D3: gatilhos do PostgreSQL recusam reabertura por quem não é coordenação, ciclo fora de sequência, versão alheia e alteração', () => {
    const adm = sql => pg('-c', sql);
    const falha = (sql, trecho) => assert.throws(() => adm(sql), e => String(e.message).includes(trecho) || String(e.stderr).includes(trecho), sql.slice(0, 90));
    const dev = pg('-c', "SELECT r.devolucao_acao_id || '|' || r.apresentacao_id || '|' || r.escala_id || '|' || r.quesito FROM w9_fase2.f2_reabertura r LIMIT 1").split('|');
    const reab = pg('-c', 'SELECT id FROM w9_fase2.f2_reabertura LIMIT 1');
    const revisor = pg('-c', "SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='rev-interpretacao'");
    const coord = pg('-c', "SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='coord'");
    const h = '0'.repeat(64);
    const ins = (id, usuario, ciclo, dev0 = dev[0]) => `INSERT INTO w9_fase2.f2_reabertura(id,evento_id,apresentacao_id,escala_id,quesito,ciclo,devolucao_acao_id,fundamento,motivo,versao_anterior,hash_anterior,assinatura_anterior,usuario_id,em) VALUES('${id}','demo','${dev[1]}','${dev[2]}','${dev[3]}',${ciclo},'${dev0}','erro_formal_preenchimento','m',1,'${h}','${h}','${usuario}','x')`;
    falha(ins('x1', revisor, 2), 'reabertura exige coordenação do evento');
    falha(ins('x2', coord, 5), 'ciclo de reabertura fora de sequência');
    falha(ins('x3', coord, 2, 'devolucao-inexistente'), 'reabertura exige devolução registrada da ficha');
    falha(`INSERT INTO w9_fase2.f2_ficha_versao(id,evento_id,apresentacao_id,escala_id,quesito,reabertura_id,versao,payload,hash,assinatura,usuario_id,em) VALUES('v9','demo','${dev[1]}','${dev[2]}','${dev[3]}','${reab}',7,'x','${h}','${h}','${coord}','x')`, 'versão fora da reabertura');
    falha("UPDATE w9_fase2.f2_reabertura SET motivo='x'", 'W9 fase 2');
    falha('DELETE FROM w9_fase2.f2_ficha_versao', 'W9 fase 2');
    falha('TRUNCATE w9_fase2.f2_reabertura', 'W9 fase 2');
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

  test('Migrações v1 -> v2 -> v3: o resultado tem o MESMO manifesto da instalação nova, o runtime v3 recusa v1 e v2, e a v3 é reversível só sem decisões', async () => {
    const arq = u => fileURLToPath(new URL(u, import.meta.url));
    const { medirSchemaFase2, MANIFESTO } = await import('../src/esquema-pg.js');
    const manifestoV2 = JSON.parse(readFileSync(arq('./fixtures/schema-fase2-postgres-v2.json'), 'utf8')).postgresql[16];
    const medir = () => { const db = abrir(); try { return medirSchemaFase2(adaptarBanco(db)); } finally { db.close(); } };
    const recusa = motivo => { const db = abrir(); try { assert.throws(() => instalarFase2(db), e => e.code?.startsWith('W9_FASE2_SCHEMA_'), motivo); } finally { db.close(); } };
    const papel = amb.papel.user;
    pg('-c', 'DROP SCHEMA w9_fase2 CASCADE');
    pg('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    pg('-c', `GRANT USAGE ON SCHEMA w9_fase2 TO "${papel}"; GRANT SELECT, INSERT ON w9_fase2.f2_config_evento, w9_fase2.f2_revisao_acao, w9_fase2.f2_liberacao, w9_fase2.f2_tablado TO "${papel}"; GRANT USAGE ON SEQUENCE w9_fase2.f2_revisao_acao_seq_seq, w9_fase2.f2_tablado_seq_seq TO "${papel}"`);
    recusa('o runtime v3 recusa o banco v1');
    pg('-f', arq('../sql/fase2-postgres-migracao-v1-v2.sql'));
    // Permissões da v2 (as de fase2-permissoes-runtime.sql já citam a tabela da v3).
    pg('-c', `GRANT SELECT, INSERT ON w9_fase2.f2_reabertura, w9_fase2.f2_ficha_versao TO "${papel}"; GRANT USAGE ON SEQUENCE w9_fase2.f2_reabertura_seq_seq, w9_fase2.f2_ficha_versao_seq_seq TO "${papel}"`);
    assert.deepEqual(medir(), manifestoV2, 'v1 + migração == manifesto v2');
    recusa('o runtime v3 recusa o banco v2');
    pg('-f', arq('../sql/fase2-postgres-migracao-v2-v3.sql'));
    recusa('v3 ainda sem as permissões do runtime');
    pg('-v', 'runtime_role=' + papel, '-f', arq('../sql/fase2-permissoes-runtime.sql'));
    assert.deepEqual(medir(), MANIFESTO.postgresql[16], 'v1 + migrações == manifesto da instalação nova');
    { const db = abrir(); try { assert.doesNotThrow(() => instalarFase2(db)); } finally { db.close(); } }
    for (const m of ['v1-v2', 'v2-v3']) assert.throws(() => pg('-f', arq(`../sql/fase2-postgres-migracao-${m}.sql`)), 'uma segunda execução falha (não é idempotente de propósito)');
    assert.deepEqual(medir(), MANIFESTO.postgresql[16], 'a segunda execução recusada não deixa rastro');

    // Reversão v3 -> v2: permitida sem decisões, recusada com qualquer decisão, sem remover nada.
    const reverter = () => pg('-f', arq('../sql/fase2-postgres-v3-reverter.sql'));
    reverter();
    assert.deepEqual(medir(), manifestoV2, 'v3 revertida == manifesto v2 (o runtime anterior volta a aceitar o banco)');
    pg('-f', arq('../sql/fase2-postgres-migracao-v2-v3.sql'));
    pg('-v', 'runtime_role=' + papel, '-f', arq('../sql/fase2-permissoes-runtime.sql'));
    const ap = pg('-c', "SELECT id FROM w9_avaliacao.apresentacao_manifesto WHERE evento_id='demo' LIMIT 1"), coord = pg('-c', "SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='coord'");
    pg('-c', `INSERT INTO w9_fase2.f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,usuario_id,em) VALUES('rev-i','demo','${ap}',1,'iniciar','${coord}','x'),('rev-e','demo','${ap}',1,'encerrar','${coord}','x')`);
    pg('-c', `INSERT INTO w9_fase2.f2_tpo_decisao(id,evento_id,apresentacao_id,encerramento_id,decisao,segundos,limite_minutos,sugerido,usuario_id,em) VALUES('rev-d','demo','${ap}','rev-e','confirmar',1265,20,2,'${coord}','x')`);
    assert.throws(reverter, e => /há decisões de TPO registradas/.test(e.stderr?.toString() ?? ''));
    assert.deepEqual(medir(), MANIFESTO.postgresql[16], 'a recusa não remove objeto nenhum');
    assert.equal(pg('-c', 'SELECT count(*) FROM w9_fase2.f2_tpo_decisao'), '1');
  });

  test('TPO sugerido em PostgreSQL: só desconta depois da decisão da coordenação, que é imutável e conferida pelo banco', async t => {
    pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login');
    const env = await iniciar(t, { banco: { db: abrir(), dir: mkdtempSync(join(tmpdir(), 'w9-f2pg-tpo-')) } });
    const { req, tokens } = env, db = adaptarBanco(env.db);
    if (!(await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados.versao)
      pg('-c', `INSERT INTO w9_fase2.f2_config_evento(evento_id,versao,payload,hash,usuario_id,criado_em) SELECT 'demo',1,p,encode(sha256(convert_to(p,'UTF8')),'hex'),'${pg('-c', "SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='coord'")}','x' FROM (SELECT $w9$${JSON.stringify(configRodeio())}$w9$::text p) s`);
    const m = await novaApresentacao(env, 'Grupo TPO PostgreSQL');
    await enviarTodas(env, m);
    const encerramento = dancou(db, m, 1265), posicao = async () => (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados.classificacao.flatMap(c => c.ranking).find(x => x.apresentacao_id === m.id);
    let r = await posicao();
    const cheia = r.resultado.total;
    assert.equal(r.tpoSituacao, 'pendente'); assert.equal(r.tpoSugerido, 2); assert.equal(r.descontos.tpo, 0);
    const decidir = (b, tk = tokens.coord) => req(`/api/fase2/tablado/${m.id}/tpo`, 'POST', { encerramento, sugerido: 2, ...b }, tk);
    assert.equal((await decidir({ decisao: 'confirmar' }, tokens['rev-interpretacao'])).status, 403);
    const c = await decidir({ decisao: 'confirmar' });
    assert.equal(c.status, 201, JSON.stringify(c.dados));
    r = await posicao();
    assert.equal(r.descontos.tpo, 2); assert.equal(Math.round((cheia - r.resultado.total) * 1000), 2000);
    assert.equal((await decidir({ decisao: 'afastar', anterior: c.dados.id, justificativa: 'Falha no som' })).status, 201);
    assert.equal((await posicao()).resultado.total, cheia);
    // Correção do tempo (achado 05): ciclo novo, decisão de TPO por tomar de novo e o registro antigo preservado.
    const corr = await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'corrigir', encerramento, segundos: 1321, justificativa: 'Vídeo mostra 22:01' }, tokens.coord);
    assert.equal(corr.status, 201, JSON.stringify(corr.dados));
    r = await posicao(); assert.equal(r.tpoSituacao, 'pendente'); assert.equal(r.tpoSugerido, 3); assert.equal(r.descontos.tpo, 0);
    assert.equal((await decidir({ decisao: 'confirmar' })).status, 409, 'o encerramento antigo não recebe mais decisão');
    assert.equal((await decidir({ encerramento: corr.dados.id, sugerido: 3, decisao: 'confirmar' })).status, 201);
    assert.equal((await posicao()).descontos.tpo, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM f2_tpo_decisao WHERE apresentacao_id=?').get(m.id).n, 3);
    for (const sql of ["UPDATE f2_tpo_decisao SET decisao=?", 'DELETE FROM f2_tpo_decisao WHERE id<>?'])
      assert.throws(() => transaction(db, () => db.prepare(sql).run('x')), e => e.code === '42501', sql);
    // Gatilhos e CHECKs, mesmo para o proprietário.
    const falha = (sql, trecho) => assert.throws(() => pg('-c', sql), e => String(e.stderr).includes(trecho), sql.slice(0, 120));
    const id = login => pg('-c', `SELECT id FROM w9_avaliacao.usuario WHERE evento_id='demo' AND login='${login}'`);
    const vigente = corr.dados.id, ins = ({ enc = vigente, seg = 1265, lim = 20, sug = 2, usuario = id('coord'), dec = 'confirmar' }) => `INSERT INTO w9_fase2.f2_tpo_decisao(id,evento_id,apresentacao_id,encerramento_id,decisao,segundos,limite_minutos,sugerido,usuario_id,em) VALUES('x','demo','${m.id}','${enc}','${dec}',${seg},${lim},${sug},'${usuario}','x')`;
    falha(ins({ usuario: id('rev-interpretacao') }), 'exige coordenação do evento');
    for (const enc of ['inexistente', encerramento]) falha(ins({ enc }), 'exige o encerramento vigente');
    for (const o of [{ sug: 3 }, { seg: 1200, sug: 1 }, { dec: 'afastar' }, { lim: 4 }]) falha(ins(o), 'violates check constraint');
    falha("UPDATE w9_fase2.f2_tpo_decisao SET decisao='afastar'", 'W9 fase 2'); falha('DELETE FROM w9_fase2.f2_tpo_decisao', 'W9 fase 2'); falha('TRUNCATE w9_fase2.f2_tpo_decisao', 'W9 fase 2');
    pg('-c', `INSERT INTO w9_fase2.f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,justificativa,usuario_id,em) VALUES('canc','demo','${m.id}',2,'cancelar','m','${id('coord')}','x')`);
    falha(ins({}), 'exige o encerramento vigente');
  });

  test('Auditoria da23173 (06): outra gravação em curso → a fase 2 espera a vez e, persistindo, avisa com 503 sem gravar nada', { timeout: 60000 }, async t => {
    pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login');
    const env = await iniciar(t, { banco: { db: abrir(), dir: mkdtempSync(join(tmpdir(), 'w9-f2pg-ocupado-')) } });
    const m = await novaApresentacao(env, 'Grupo da disputa PostgreSQL');
    const iniciarTablado = () => env.req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'iniciar' }, env.tokens.coord);
    const gravados = () => pg('-c', `SELECT count(*) FROM w9_fase2.f2_tablado WHERE apresentacao_id='${m.id}'`);
    // Outra conexão com a vez do escritor único: o mesmo bloqueio que o runtime pede antes de gravar.
    const outra = sessaoPsql(); t.after(() => outra.matar());
    await outra.executar('SELECT pg_advisory_lock(146337825, 8);');

    // Um pedido sozinho e depois 12 juntos (ressalva P3-DA23-05): cada um espera a vez, mas só até o limite, e as esperas não se somam.
    for (const pedidos of [1, 12]) await Promise.all(Array.from({ length: pedidos }, async () => {
      const t0 = performance.now(), recusado = await noMaximo(iniciarTablado(), ESPERA_MAXIMA, 'aviso de banco ocupado'), espera = performance.now() - t0;
      assert.equal(recusado.status, 503, 'antes da correção: 500 "Erro interno" em 9 ms');
      assert.equal(recusado.dados.codigo, 'W9_FASE2_BANCO_OCUPADO'); assert.match(recusado.dados.erro, /nada foi gravado, tente de novo/);
      assert.equal(recusado.headers.get('retry-after'), '2'); assert.ok(espera >= 1400, 'aguardou ' + espera.toFixed(0) + ' ms');
    }));
    assert.equal(gravados(), '0');

    // A vez sai durante a espera: o pedido é atendido uma vez e o cronômetro começa na chegada do pedido, não na liberação do banco.
    const marca = pg('-c', 'SELECT clock_timestamp()'), pedido = iniciarTablado();
    await ate(() => pg('-c', `SELECT count(*) FROM pg_stat_activity WHERE usename='${amb.papel.user}' AND query='ROLLBACK' AND query_start>'${marca}'`) !== '0', 1300, 'pedido esperando a vez');
    const liberou = Date.now(); await outra.fechar();
    const aceito = await pedido;
    assert.equal(aceito.status, 201, JSON.stringify(aceito.dados)); assert.equal(gravados(), '1');
    assert.ok(Date.parse(aceito.dados.em) <= liberou, 'início ' + (Date.parse(aceito.dados.em) - liberou) + ' ms depois da liberação');
    assert.equal((await env.req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'cancelar', ciclo: 1, justificativa: 'Fim do ensaio' }, env.tokens.coord)).status, 201);

    // Com o banco fora do ar o aviso é outro, na gravação e na leitura (antes também era 500 "Erro interno").
    pg('-c', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='${amb.papel.user}'`);
    await ate(() => pg('-c', `SELECT count(*) FROM pg_stat_activity WHERE usename='${amb.papel.user}'`) === '0', 5000, 'conexões do sistema encerradas');
    for (const r of [await iniciarTablado(), await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)])
      assert.deepEqual([r.status, r.dados.codigo], [503, 'W9_FASE2_BANCO_INDISPONIVEL'], JSON.stringify(r.dados));
  });

  test('Auditoria da23173 (07) em PostgreSQL: PIN errado de um terceiro não trava a conta, a espera cresce e o PIN novo libera', async t => {
    pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login');
    const db = abrir();
    const app = createApp({ db, secret: SEGREDO, proxyConfiavel: true });
    await new Promise(r => app.listen(0, '127.0.0.1', r));
    t.after(async () => { await new Promise(r => app.close(r)); db.close(); pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login'); });
    const entrar = async (pin, de) => {
      const r = await fetch('http://127.0.0.1:' + app.address().port + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': de }, body: JSON.stringify({ evento: 'demo', login: 'coord', pin }) });
      await r.arrayBuffer();
      return [r.status, Number(r.headers.get('retry-after'))];
    };
    const passar = ms => transaction(db, () => db.prepare('UPDATE tentativa_login SET desde=desde-?').run(ms));
    const TERCEIRO = '203.0.113.7', DONO = '198.51.100.9';
    for (let i = 0; i < 5; i++) assert.equal((await entrar('000000', TERCEIRO))[0], 401);
    let [status, espera] = await entrar(pins[2], TERCEIRO);
    assert.equal(status, 429); assert.ok(espera > 20 && espera <= 30, 'espera ' + espera);
    assert.equal((await entrar(pins[2], DONO))[0], 200);
    passar(30_000);
    assert.equal((await entrar('000000', TERCEIRO))[0], 401);
    [status, espera] = await entrar(pins[2], TERCEIRO);
    assert.equal(status, 429); assert.ok(espera > 50 && espera <= 60, 'espera ' + espera);
    for (let n = 0; n < 24; n++) assert.equal((await entrar('000000', '203.0.113.' + (100 + Math.floor(n / 5))))[0], 401); // com as 6 acima, 30
    assert.equal((await entrar(pins[2], '192.0.2.50'))[0], 429, '30 falhas somadas: endereço novo espera');
    assert.equal((await entrar(pins[2], DONO))[0], 200, 'onde a conta já entrou, não');
    transaction(db, () => esquecerConta(db, 'demo', 'coord'));
    assert.equal((await entrar(pins[2], TERCEIRO))[0], 200);
  });

  // Ressalva P3-DA23-06. Num processo só, os logins não se encontram: o runtime do PostgreSQL atende um inteiro antes do seguinte. Com dois
  // servidores de verdade no mesmo banco, um conta a tentativa enquanto o outro ainda confere o PIN.
  test('Auditoria da23173 (07) em PostgreSQL: logins simultâneos em dois servidores param exatamente nos três limites, e quem acerta entra', { timeout: 120000 }, async t => {
    const limpar = () => pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login'); limpar(); t.after(limpar);
    const servidor = { entrada: fileURLToPath(new URL('../src/servidor-integrado.js', import.meta.url)), dsn: amb.dsn, segredo: amb.segredo, env: { W9_PROXY_CONFIAVEL: '1' } };
    const bases = await Promise.all([servidorSeparado(t, servidor), servidorSeparado(t, servidor)]);
    // Todos saem juntos, um para cada servidor alternadamente. Devolve quantas respostas houve de cada código.
    const juntos = async pedidos => {
      const total = {};
      await Promise.all(pedidos.map(async ([login, pin, de], i) => {
        const r = await fetch(bases[i % 2] + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': de }, body: JSON.stringify({ evento: 'demo', login, pin }) });
        await r.arrayBuffer(); total[r.status] = (total[r.status] ?? 0) + 1;
      }));
      return total;
    };
    // Numa máquina muito lenta a vez do banco pode não chegar em 1,5 s, e alguém recebe 503. Essa rodada não mede os limites: zera tudo e repete.
    const rodada = async (pedidos, preparar = () => {}) => {
      for (let vez = 1; ; vez++) { limpar(); await preparar(); const total = await juntos(pedidos); if (!total[503] || vez === 5) return total; }
    };
    const contados = () => JSON.parse(pg('-c', "SELECT coalesce(jsonb_object_agg(tipo, n), '{}') FROM (SELECT split_part(chave, ':', 1) tipo, sum(quantidade) n FROM w9_avaliacao.tentativa_login GROUP BY 1) x"));
    const TERCEIRO = '203.0.113.7', errado = ['coord', '000000', TERCEIRO];

    // Outra conexão com a vez: os dois servidores esperam, avisam dentro do limite e não contam o que não conferiram.
    const outra = sessaoPsql(); t.after(() => outra.matar());
    await outra.executar('SELECT pg_advisory_lock(146337825, 8);');
    const t0 = performance.now(); assert.deepEqual(await noMaximo(juntos([errado, errado]), ESPERA_MAXIMA, 'login com o banco ocupado'), { 503: 2 });
    const espera = performance.now() - t0; assert.ok(espera >= 1400, 'aguardou ' + espera.toFixed(0) + ' ms');
    assert.deepEqual(contados(), {}); await outra.fechar();

    // Conta naquele endereço: 12 PINs errados, só 5 conferidos. No meio deles entram o dono da conta, de outro endereço, e quem divide a rede com o terceiro.
    const certos = [['coord', pins[2], '198.51.100.9'], ['a1', pins[0], TERCEIRO], ['a2', pins[1], '198.51.100.10'], ['h1', pins[3], TERCEIRO]];
    assert.deepEqual(await rodada([...certos.flatMap(certo => [errado, errado, certo]), errado, errado, errado, errado]), { 200: 4, 401: 5, 429: 7 });
    assert.deepEqual(contados(), { 'conta-ip': 5, conta: 5, ip: 5, entrou: 4 });

    // Conta inteira (30) e endereço (100), os dois a 3 falhas do limite, com 8 pedidos juntos: de 8 endereços novos, e em 8 contas que não existem.
    for (const [tipo, antes, limite, pedido] of [['conta', 27, 30, i => ['coord', '000000', '203.0.113.' + (100 + i)]], ['ip', 97, 100, i => ['ninguem' + i, '000000', TERCEIRO]]]) {
      const total = await rodada(Array.from({ length: 8 }, (_, i) => pedido(i + 1)), async () => {
        assert.deepEqual(await juntos([pedido(0)]), { 401: 1 });
        pg('-c', `UPDATE w9_avaliacao.tentativa_login SET quantidade=${antes} WHERE chave LIKE '${tipo}:%'`);
      });
      assert.deepEqual(total, { 401: 3, 429: 5 }, tipo); assert.equal(contados()[tipo], limite);
    }
  });

  test('Auditoria da23173 (03): PostgreSQL cai e o servidor integrado sai com erro; o processo seguinte atende sem repetir gravação', { timeout: 120000 }, async t => {
    const { ensaiarQueda } = await import('./queda-pg.js');
    await ensaiarQueda(t, { entrada: fileURLToPath(new URL('../src/servidor-integrado.js', import.meta.url)), dsn: amb.dsn, segredo: amb.segredo, papel: amb.papel.user, pg });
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
