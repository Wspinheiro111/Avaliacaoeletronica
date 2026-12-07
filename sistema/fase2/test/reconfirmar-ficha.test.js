// D3 · P2-009-02 (rodada 3): a conferência integral cobre os sete quesitos e uma ficha ilegível nunca é "ok".
import test from 'node:test';
import assert from 'node:assert/strict';
import * as layout from '../../fase1/public/comprovante-layout.js';
import { prepararConferencia } from '../public/reconfirmar-ficha.js';
import { iniciar, novaApresentacao, enviarTodas, configRodeio } from './apoio.js';

const folhas = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach(x => folhas(x, out)); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (!['estado', 'quem', 'estadoFiscalizacao'].includes(k)) folhas(x, out); }); return out; };

test('D3 (P2-009-02 r3): a conferência mostra todos os textos assinados dos sete quesitos', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo conferência');
  await enviarTodas(env, m, s => ({ correcao: { descontoCorrecao: true }, harmonia: { valorizacao: 0.02 }, interpretacao: { tradicionalidade: 0.1 } }[s.quesito] ?? {}));
  const quesitos = new Set();
  for (const s of m.esperado) {
    const snap = JSON.parse(env.db.prepare('SELECT payload FROM registro_enviado WHERE escala_id=?').get(s.id).payload);
    const c = prepararConferencia(layout, { cabecalho: snap.cabecalho, ficha: snap.ficha, dados: snap.dados, nota: snap.nota });
    assert.equal(c.ok, true, s.quesito + ': ' + c.erro);
    const texto = c.rows.flat().join(' | ') + ' | ' + c.parecer;
    for (const f of folhas(snap.dados).filter(x => x.trim())) assert.ok(texto.includes(f), `${s.quesito}: "${f}" assinado mas não exibido`);
    quesitos.add(s.quesito);
  }
  assert.deepEqual([...quesitos].sort(), ['correcao', 'entrada', 'harmonia', 'indumentaria', 'interpretacao', 'musica', 'saida']);
});

test('D3 (P2-009-02 r3): ficha ilegível, módulo ausente ou linhas inválidas nunca são "ok"', () => {
  const snap = { cabecalho: { quesito: 'correcao' }, ficha: [{ item: 'x' }], dados: { itens: [{ ocorrencias: [], estado: 'zero' }] } };
  assert.equal(prepararConferencia(null, snap).ok, false);
  assert.equal(prepararConferencia({}, snap).ok, false);
  assert.equal(prepararConferencia({ linhasComprovante() { throw new Error('quebrou'); } }, snap).ok, false);
  assert.match(prepararConferencia({ linhasComprovante() { throw new Error('quebrou'); } }, snap).erro, /quebrou/);
  assert.equal(prepararConferencia({ linhasComprovante: () => ({ rows: [], parecer: '' }) }, snap).ok, false);
  assert.equal(prepararConferencia({ linhasComprovante: () => ({ rows: [['a', 'b', 'c']], parecer: 'p' }) }, snap).ok, false);
  assert.equal(prepararConferencia(layout, { cabecalho: { quesito: 'correcao' }, ficha: [], dados: {} }).ok, false);
});
