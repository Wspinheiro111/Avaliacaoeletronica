// Regressão dos achados da auditoria geral independente (GPT, main e1923f7, 19/12/2026).
// Cada teste reproduz o cenário do relatório e exige o comportamento corrigido; os de P2-E19-01 e P2-E19-02 falham em
// e1923f7 (evidência: logs/regressao-em-e1923f7.log no pacote de reauditoria). Servidor HTTP real e banco real, sem mocks;
// rodam em SQLite (npm test) e no PostgreSQL 16 (npm run test:postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, configExemplo } from './apoio.js';

// ------------------------------------------------------------------ P2-E19-01

test('P2-E19-01: instante com data inexistente, hora ou minuto fora da faixa é recusado (o Date.parse do V8 aceitaria)', async () => {
  // Import dinâmico: em e1923f7 a função não existe e só este teste falha (os de HTTP mostram o defeito por conta própria).
  const { instanteValido } = await import('../src/conferencia.js');
  assert.equal(typeof instanteValido, 'function', 'validador estrito de instante');
  for (const v of ['2026-02-31T10:00-03:00', '2026-02-29T10:00-03:00', '2026-04-31T23:59:00-03:00', '2026-06-31T08:00Z',
    '2026-12-20T24:00-03:00', '2026-12-20T23:60-03:00', '2026-12-20T23:59:60-03:00', '2026-12-20T23:59-03:60', '2026-00-10T10:00Z', '2026-13-10T10:00Z'])
    assert.equal(instanteValido(v), false, v);
  assert.ok(Number.isFinite(Date.parse('2026-02-31T10:00-03:00')), 'premissa do achado: o motor JS desloca a data em vez de recusar');
  for (const v of ['2028-02-29T10:00-03:00', '2026-12-20T23:59:00-03:00', '2026-12-20T23:59:59.999Z', '2027-01-08T19:00+05:30'])
    assert.equal(instanteValido(v), true, v);
  assert.equal(instanteValido('2026-12-20T23:59:59.5-03:00', { fracao: false }), false, 'início da ordem não aceita fração');
  assert.equal(instanteValido('2026-12-20T23:59:59-03:00', { fracao: false }), true);
});

test('P2-E19-01: prazos com data inexistente são recusados na configuração e a configuração vigente não muda', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const prazo of ['inscricao', 'substituicao', 'pesquisaIndumentaria', 'sorteio']) {
    for (const valor of ['2026-02-31T23:59:00-03:00', '2027-02-29T19:00:00-03:00', '2026-12-20T24:00:00-03:00']) {
      const c = configExemplo(); c.prazos[prazo] = valor;
      const r = await env.req('/api/fase3/config', 'PUT', { versao: 1, config: c }, env.coord);
      assert.equal(r.status, 400, prazo + ' = ' + valor);
    }
  }
  const vigente = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  assert.equal(vigente.versao, 1); assert.deepEqual(vigente.config.prazos, configExemplo().prazos);
});

test('P2-E19-01: início da ordem de apresentação com data inexistente é recusado ao abrir e ao ajustar', async t => {
  const env = await iniciar(t); await env.abrir();
  await env.aprovada('CTG fictício Horário A'); await env.aprovada('CTG fictício Horário B');
  const abrir = inicio => env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio, tempoMin: 25, trocaMin: 5 }, env.coord);
  for (const inicio of ['2027-02-30T19:00-03:00', '2027-02-29T19:00-03:00', '2027-04-31T08:00-03:00', '2027-01-08T24:00-03:00'])
    assert.equal((await abrir(inicio)).status, 400, inicio);
  let r = await abrir('2027-01-08T19:00-03:00');
  assert.equal(r.status, 201); const o = r.dados;
  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-02-31T20:00-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: [] }, env.coord);
  assert.equal(r.status, 400);
  r = await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord);
  assert.equal(r.dados.inicio, '2027-01-08T19:00-03:00', 'horário não foi deslocado para março');
});
