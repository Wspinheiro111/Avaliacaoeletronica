import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretacao, entrada, correcao, harmonia } from '../src/calculo.js';

// Casos reais: planilha preenchida do 7º Rodeio Artístico (categoria Veterana). Sem nomes nem dados do grupo.
test('Interpretação: (A+B)/4 − C, nota exibida truncada em 3 casas', () => {
  assert.equal(interpretacao([3.82, 3.81, 3.82], [3.81, 3.82, 3.8, 3.81, 3.79, 3.8], 0, 'truncar'), 3.813);
  assert.equal(interpretacao([3.83, 3.82, 3.83], [3.82, 3.83, 3.81, 3.82, 3.8, 3.82], 0, 'truncar'), 3.824);
  assert.equal(interpretacao([3.82, 3.81, 3.81], [3.8, 3.81, 3.79, 3.8, 3.78, 3.8], 0, 'truncar'), 3.809);
});

test('Interpretação: o arredondamento comum diverge da planilha no 1º caso (3,8138)', () => {
  assert.equal(interpretacao([3.82, 3.81, 3.82], [3.81, 3.82, 3.8, 3.81, 3.79, 3.8]), 3.814);
});

test('Coreografia de entrada: média dos 4 critérios, truncada (9,7975 → 9,797)', () => {
  assert.equal(entrada([9.85, 9.75, 9.8, 9.79], 'truncar'), 9.797);
});

test('Correção sem descontos = 3,000', () => {
  assert.equal(correcao([]), 3);
});

test('Harmonia: 2,00 − descontos (sem valorização)', () => {
  assert.equal(harmonia([0.015, 0.02, 0.02, 0.03, 0.02]), 1.895);
  assert.equal(harmonia([0.02, 0.02, 0.01, 0.02, 0.015, 0.015]), 1.9);
  assert.equal(harmonia([0.03, 0.02, 0.02, 0.02, 0.015]), 1.895);
});
