import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../src/calculo.js';

test('correção e harmonia', () => {
  assert.equal(c.correcao([0.05, 0.1]), 2.85);
  assert.equal(c.harmonia([0.02, 0.01, 0.02], 0.015), 1.965);
  assert.equal(c.harmonia([], 0.03), 2);
  assert.equal(c.harmonia([0.5], 0, true), 0);
});
test('interpretação', () => {
  assert.equal(c.interpretacao([3.95, 3.9, 3.92], [3.95, 3.97, 3.9, 3.95, 3.93, 3.96], 0.05), 3.878);
});
test('música', () => {
  assert.equal(c.musica([0.01], [], [0.02]), 0.97);
});
test('descarte da maior e da menor por dança (5 avaliadores)', () => {
  assert.equal(c.somaValidas([3.95, 3.98, 3.883, 3.8, 3.9]), 11.733);
  assert.equal(c.somaValidas([9, 9.1, 8.9]), 27); // até 3 avaliadores: nada é descartado
});
test('nota final soma as válidas das 3 danças + música − descontos', () => {
  const r = c.notaFinal({
    correcaoPorDanca: [[9, 9, 9], [9, 9, 9], [9, 9, 9]],
    interpretacaoPorDanca: [[3.9, 3.9, 3.9], [3.9, 3.9, 3.9], [3.9, 3.9, 3.9]],
    harmoniaPorDanca: [[5.9, 5.9, 5.9], [5.9, 5.9, 5.9], [5.9, 5.9, 5.9]],
    musicaPorDanca: [1, 1, 1],
    ind: 0.1,
  });
  assert.equal(r.correcao, 81);
  assert.equal(r.total, 81 + 35.1 + 53.1 + 3 - 0.1);
});
test('tempo: −1,00 por minuto ou fração', () => {
  assert.equal(c.descontoTempo(20 * 60 + 41, 20), 1);
  assert.equal(c.descontoTempo(19 * 60, 20), 0);
});
// TODO: gabaritos com os PDFs oficiais (05-modelos-resultados) quando os dados forem digitalizados.

test('agregação soma ou média, 3 casas', () => {
  assert.equal(c.agregar([2.5, 2.75, 2.333]), 7.583);
  assert.equal(c.agregar([2.5, 2.75, 2.333], 'media'), 2.528);
});
