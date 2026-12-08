// Tela 16 — modo rodeio configurável.
import test from 'node:test';
import assert from 'node:assert/strict';
import { transaction } from '../../fase1/src/fase1-db.js';
import { validarConfiguracao, derivados, capacidades, salvarConfiguracao, duplicarConfiguracao, lerConfiguracao, divergenciasManifesto } from '../src/rodeio.js';
import { instalarFase2 } from '../src/esquema.js';
import { criarBanco, iniciar, novaApresentacao, configRodeio } from './apoio.js';

const comQ = (q, x) => { const c = configRodeio(); Object.assign(c.quesitos[q], x); return c; };
const comR = x => { const c = configRodeio(); Object.assign(c.regras, x); return c; };

test('Validação: forma canônica, categorias ordenadas como na fase 1 e derivados do motor', () => {
  const c = validarConfiguracao(configRodeio());
  assert.deepEqual(c.modalidades[0].categorias, ['mirim', 'juvenil', 'adulta']);
  assert.deepEqual(derivados(c).descarte, { correcao: false, interpretacao: true, harmonia: false, musica: false });
  assert.equal(derivados(c).agregacao, 'soma');
  assert.equal(derivados(c).descontoTempo.limiteMinutos, 20);
  assert.equal(derivados(validarConfiguracao(comQ('interpretacao', { avaliadores: 3 }))).descarte.interpretacao, false);
  assert.ok(capacidades(c).some(x => x.opcao === 'telão' && x.ativo === false));
  // P3-F2-14: danças de salão aparecem na tela, mas não são configuráveis (sem planilha no motor).
  const salao = configRodeio(); salao.modalidades.push({ id: 'dancas_salao', categorias: ['adulta'], gruposPrevistos: 9 });
  assert.throws(() => validarConfiguracao(salao), e => e.status === 409 && e.code === 'W9_FASE2_MODALIDADE_NAO_SUPORTADA');
  assert.ok(!capacidades(c).some(x => /salão/.test(x.opcao)));
});

test('Validação recusa o que a fase 1 não suporta ou o que é ambíguo', () => {
  const casos = [
    [{ ...configRodeio(), extra: 1 }, 400], [{ ...configRodeio(), esquema: 2 }, 400], [{ ...configRodeio(), tipo: 'festival' }, 400],
    [{ ...configRodeio(), modalidades: [] }, 400],
    [{ ...configRodeio(), modalidades: [{ id: 'dancas_salao', categorias: ['adulta'], gruposPrevistos: 1 }] }, 409],
    [{ ...configRodeio(), modalidades: [{ id: 'dancas_tradicionais', categorias: ['pre-mirim'], gruposPrevistos: 1 }, { id: 'entrada_saida', categorias: ['adulta'], gruposPrevistos: 1 }] }, 400],
    [{ ...configRodeio(), modalidades: [{ id: 'dancas_tradicionais', categorias: ['adulta'], gruposPrevistos: 1 }, { id: 'dancas_tradicionais', categorias: ['adulta'], gruposPrevistos: 1 }] }, 400],
    [{ ...configRodeio(), modalidades: [{ id: 'dancas_tradicionais', categorias: ['adulta'], gruposPrevistos: 1.5 }, { id: 'entrada_saida', categorias: ['adulta'], gruposPrevistos: 1 }] }, 400],
    [comQ('interpretacao', { avaliadores: 6 }), 400], [comQ('musica', { avaliadores: 2 }), 400], [comQ('correcao', { avaliadores: 0 }), 400],
    [comQ('correcao', { avaliadores: 4 }), 400], [comQ('harmonia', { revisor: 'sim' }), 400],
    [comQ('interpretacao', { limiteDesvio: 0 }), 400], [comQ('interpretacao', { limiteDesvio: 5 }), 400], [comQ('interpretacao', { limiteDesvio: 0.0001 }), 400],
    [comQ('entrada', { avaliadores: 0 }), 400],
    [comR({ tempoMinutos: 4 }), 400], [comR({ tempoMinutos: 20.5 }), 400], [comR({ notasCegas: false }), 409],
    [comR({ telao: 'sim' }), 400], [comR({ sorteioDancas: 'aleatorio' }), 400], [{ ...configRodeio(), tipo: 'enart' }, 400],
  ];
  for (const [c, status] of casos) assert.throws(() => validarConfiguracao(c), e => e.status === status, JSON.stringify(c).slice(0, 160));
  const semQ = configRodeio(); delete semQ.quesitos.saida; assert.throws(() => validarConfiguracao(semQ), /sete quesitos/);
  const semES = configRodeio(); semES.modalidades = semES.modalidades.slice(0, 1);
  assert.throws(() => validarConfiguracao(semES), /0 avaliadores/);
  semES.quesitos.entrada.avaliadores = 0; semES.quesitos.saida.avaliadores = 0;
  assert.equal(validarConfiguracao(semES).quesitos.entrada.avaliadores, 0);
  assert.equal(validarConfiguracao({ ...configRodeio(), tipo: 'enart', regras: { ...configRodeio().regras, sorteioDancas: 'importado' } }).tipo, 'enart');
});

test('Versões imutáveis, concorrência otimista, repetição idempotente e auditoria', t => {
  const { db } = criarBanco(t); instalarFase2(db);
  const coord = db.prepare("SELECT * FROM usuario WHERE id='coord'").get();
  const salvar = (c, v) => transaction(db, () => salvarConfiguracao(db, coord, c, { versaoEsperada: v }));
  assert.throws(() => salvar(configRodeio(), undefined), e => e.status === 400);
  assert.throws(() => salvar(configRodeio(), 1), e => e.status === 409);
  const v1 = salvar(configRodeio(), 0);
  assert.equal(v1.versao, 1);
  assert.equal(salvar(configRodeio(), 1).repeticao, true);
  assert.throws(() => salvar(comR({ tempoMinutos: 25 }), 0), /outra pessoa/);
  const v2 = salvar(comR({ tempoMinutos: 25 }), 1);
  assert.equal(v2.versao, 2); assert.notEqual(v2.hash, v1.hash);
  assert.equal(lerConfiguracao(db, coord).config.regras.tempoMinutos, 25);
  assert.throws(() => db.prepare('UPDATE f2_config_evento SET payload=? WHERE versao=1').run('{}'), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM f2_config_evento').run(), /imutável/);
  assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao='f2_configurar_evento'").get().n, 2);
  // Integridade: payload adulterado é detectado na leitura.
  db.exec('DROP TRIGGER f2_config_sem_update');
  db.prepare('UPDATE f2_config_evento SET payload=? WHERE versao=2').run(JSON.stringify(comR({ tempoMinutos: 60 })));
  assert.throws(() => lerConfiguracao(db, coord), e => e.status === 409);
});

test('Permissões: só coordenação grava; revisor lê; avaliador não acessa', t => {
  const { db } = criarBanco(t); instalarFase2(db);
  const u = id => db.prepare('SELECT * FROM usuario WHERE id=?').get(id);
  assert.throws(() => transaction(db, () => salvarConfiguracao(db, u('rev-interpretacao'), configRodeio(), { versaoEsperada: 0 })), e => e.status === 403);
  assert.throws(() => lerConfiguracao(db, u('a1')), e => e.status === 403);
  assert.equal(lerConfiguracao(db, u('rev-interpretacao')).versao, 0);
});

test('Duplicar de outro evento da mesma organização; recusa outra organização', t => {
  const { db } = criarBanco(t); instalarFase2(db);
  db.exec(`INSERT INTO evento VALUES('ev2','org-demo','reg-demo','Rodeio anterior','Promotora','Cidade','RT','RS','truncar');
    INSERT INTO usuario VALUES('coord2','ev2','Coord 2','coord','x','coordenador',NULL);
    INSERT INTO org VALUES('org-x','Outro','SC'); INSERT INTO regulamento VALUES('reg-x','org-x','1','{}');
    INSERT INTO evento VALUES('ev3','org-x','reg-x','Outro','P','C','R','SC','truncar');
    INSERT INTO usuario VALUES('coord3','ev3','Coord 3','coord','x','coordenador',NULL);`);
  const u = id => db.prepare('SELECT * FROM usuario WHERE id=?').get(id);
  transaction(db, () => salvarConfiguracao(db, u('coord2'), comR({ tempoMinutos: 15 }), { versaoEsperada: 0 }));
  transaction(db, () => salvarConfiguracao(db, u('coord3'), configRodeio(), { versaoEsperada: 0 }));
  assert.throws(() => transaction(db, () => duplicarConfiguracao(db, u('coord'), 'ev3', 0)), e => e.status === 404);
  assert.throws(() => transaction(db, () => duplicarConfiguracao(db, u('coord'), 'demo', 0)), e => e.status === 400);
  const r = transaction(db, () => duplicarConfiguracao(db, u('coord'), 'ev2', 0));
  assert.equal(r.versao, 1); assert.equal(r.origem_evento_id, 'ev2'); assert.equal(r.config.regras.tempoMinutos, 15);
});

test('HTTP: configuração trava ao fechar a primeira apresentação e diverge quando o manifesto difere (estado legado, sem o guarda D4)', async t => {
  const env = await iniciar(t, { semGuarda: true });
  const { req, tokens } = env;
  assert.equal((await req('/api/fase2/configuracao', 'GET', null, tokens.a1)).status, 403);
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens['rev-correcao'])).status, 403);
  const r = await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: comQ('correcao', { avaliadores: 3 }) }, tokens.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.headers.get('content-security-policy').includes("default-src 'self'"), true);
  const m = await novaApresentacao(env, 'Grupo trava');
  const l = (await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados;
  assert.equal(l.travada, true);
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 1, config: configRodeio() }, tokens.coord)).status, 409);
  assert.deepEqual(divergenciasManifesto(l.config, m), [{ quesito: 'correcao', configurado: 3, manifesto: 2 }]);
  const painel = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  assert.ok(painel.alertas.some(a => a.tipo === 'divergencia_configuracao'));
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 1, config: '{' }, tokens.coord)).status, 409);
  const bruto = await fetch(env.base + '/api/fase2/configuracao', { method: 'PUT', headers: { Authorization: 'Bearer ' + tokens.coord, 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(bruto.status, 400);
  const texto = await fetch(env.base + '/api/fase2/configuracao', { method: 'PUT', headers: { Authorization: 'Bearer ' + tokens.coord, 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(texto.status, 415);
});
