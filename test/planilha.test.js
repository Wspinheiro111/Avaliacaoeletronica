import test from 'node:test';
import assert from 'node:assert/strict';
import { criarPlanilhaCorrecao, assinar, verificar, payloadQR, regulamento } from '../src/planilha.js';

const chave = 'segredo-de-teste';
const base = () => criarPlanilhaCorrecao({
  cabecalho: { evento: 'Rodeio X', entidade: 'CTG Y' }, grupo: 'g1', danca: 'Anu', avaliador: { nome: 'Maria R.' },
  itens: [{ item: 'Posição inicial', quantidades: { 0.05: 1 }, descritivo: 'Fila desalinhada' }, { item: '1ª figura', quantidades: {}, descritivo: '' }],
});

test('nota da correção: 3 − descontos', () => { assert.equal(base().nota, 2.95); });
test('desconto sem descritivo bloqueia a assinatura', () => {
  const p = criarPlanilhaCorrecao({ ...base(), itens: [{ item: 'Posição inicial', quantidades: { 0.1: 1 }, descritivo: '' }] });
  assert.throws(() => assinar(p, { chave }), /descritivo obrigatório/);
});
test('assinada fica travada e verificável; qualquer alteração é detectada', () => {
  const s = assinar(base(), { chave, agora: new Date('2027-01-10T20:00:00Z') });
  assert.equal(s.assinatura.nome, 'Maria R.');
  assert.equal(verificar(s, chave), true);
  assert.throws(() => assinar(s, { chave }), /já assinada/);
  assert.equal(verificar({ ...s, nota: 3 }, chave), false);
  assert.equal(verificar(s, 'outra-chave'), false);
  assert.match(payloadQR(s, 'https://x.com.br'), /^https:\/\/x\.com\.br\/verificar\/[0-9a-f]{32}$/);
});
test('regulamento versionado por organização', () => {
  const r = regulamento({ organizacao: 'MTG-RS', ano: 2027, versao: 1, regras: {} });
  assert.equal(Object.isFrozen(r), true);
});
