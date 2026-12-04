import test from 'node:test';
import assert from 'node:assert/strict';
import { dancasDoAno, blocoExcluido } from '../src/dancas.js';
import { criarEvento as _criar, definirAvaliadores, notasAtivas, cabecalhoEvento } from '../src/evento.js';

const base = { promotora: 'CTG Anfitrião', cidade: 'Camaquã', regiao: '7ª RT', mtg: 'MTG-RS', estado: 'rs' };
const criarEvento = (x) => _criar({ ...base, ...x });

test('cabeçalho do evento', () => {
  const e = criarEvento({ nome: 'Rodeio X' });
  assert.deepEqual(cabecalhoEvento(e), { evento: 'Rodeio X', promotora: 'CTG Anfitrião', cidade: 'Camaquã', regiao: '7ª RT', mtg: 'MTG-RS', estado: 'RS' });
  assert.throws(() => _criar({ nome: 'Y' }), /promotora/);
});
test('2027 não sorteia o bloco 1: 21 danças dos blocos 2, 3 e 4', () => {
  assert.equal(blocoExcluido(2026), 2);
  assert.equal(blocoExcluido(2027), 1);
  assert.equal(blocoExcluido(2028), 4);
  const d = dancasDoAno(2027);
  assert.equal(d.length, 21);
  assert.ok(!d.some((x) => x.bloco === 1));
  assert.equal(d.find((x) => x.nome === 'Roseira').limiteMin, 25);
});
test('rodeio começa com 1 avaliador por quesito e pode mudar sem perder notas', () => {
  let e = criarEvento({ nome: 'Rodeio', avaliadores: { interpretacao: 2 } });
  assert.deepEqual(e.avaliadores, { correcao: 1, interpretacao: 2, harmonia: 1 });
  e.notas = { g1: { interpretacao: [[3, 3, 3], [2, 2, 2]] } };
  e = definirAvaliadores(e, 'interpretacao', 1);
  assert.equal(notasAtivas(e, 'g1', 'interpretacao').length, 1);
  e = definirAvaliadores(e, 'interpretacao', 2);
  assert.equal(notasAtivas(e, 'g1', 'interpretacao').length, 2);
  assert.throws(() => definirAvaliadores(e, 'harmonia', 6));
});

test('arredondamento é configurável por evento (padrão truncar)', () => {
  const base = { nome: 'E', promotora: 'P', cidade: 'C', regiao: 'R', mtg: 'MTG-RS', estado: 'rs' };
  assert.equal(criarEvento(base).arredondamento, 'truncar');
  assert.equal(criarEvento({ ...base, arredondamento: 'arredondar' }).arredondamento, 'arredondar');
  assert.throws(() => criarEvento({ ...base, arredondamento: 'x' }));
});
