import test from 'node:test';
import assert from 'node:assert/strict';
import * as a from '../src/apuracao.js';

test('descontos da correção por quantidade e peso', () => {
  assert.equal(a.descontoPorQuantidades({ 0.05: 2, 0.1: 1, 1: 1 }), 1.2);
});
test('total por quesito: soma simples e média', () => {
  const av = [[3, 3, 3], [3, 3, 3], [3, 3, 3]];
  assert.equal(a.totalQuesito({ avaliadores: av }), 27);
  assert.equal(a.totalQuesito({ avaliadores: av, modo: 'media' }), 9);
});
test('descarte por dança com 5 avaliadores', () => {
  const av = [[3.9, 3.9, 3.9], [3.8, 3.8, 3.8], [3.95, 3.95, 3.95], [3.7, 3.7, 3.7], [3.85, 3.85, 3.85]];
  // por dança sobram 3.8 + 3.85 + 3.9 = 11.55; ×3 danças
  assert.equal(a.totalQuesito({ avaliadores: av, descarteMaiorMenor: true }), 34.65);
});
test('resultado oficial: Força B Bloco 4, CTG Patrulha = 55,912', () => {
  const final = a.notaFinalGrupo({
    quesitos: [
      { avaliadores: [[3, 3, 3], [3, 3, 3]] },
      { avaliadores: [[3.9, 3.9, 3.9], [3.8, 3.8, 3.942]] },
      { avaliadores: [[1.95, 1.95, 1.95], [1.95, 1.95, 1.95]] },
    ],
    musica: 3, ind: 0.03,
  });
  assert.equal(final, 55.912);
});
test('desempate: correção, interpretação, harmonia, música', () => {
  const o = a.ordenar([{ n: 'A', final: 80, correcao: 26, interpretacao: 30, harmonia: 15, musica: 3 },
    { n: 'B', final: 80, correcao: 27, interpretacao: 29, harmonia: 15, musica: 3 }]);
  assert.equal(o[0].n, 'B');
});

test('valoresQuesito mostra total e média (Interpretação 3,950 e 3,970)', async () => {
  const { valoresQuesito } = await import('../src/apuracao.js');
  assert.deepEqual(valoresQuesito({ avaliadores: [[3.95], [3.97]] }), { total: 7.92, media: 3.96 });
});
