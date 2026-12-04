import test from 'node:test';
import assert from 'node:assert/strict';
import { criarEntidade, cabecalhoPlanilha } from '../src/entidade.js';

test('entidade com nome, cidade, região e estado; organização padrão MTG-RS', () => {
  const e = criarEntidade({ nome: 'CTG Exemplo', cidade: 'Camaquã', regiao: '7ª RT', estado: 'rs' });
  assert.equal(e.estado, 'RS');
  assert.deepEqual(cabecalhoPlanilha(e), { entidade: 'CTG Exemplo', cidade: 'Camaquã', regiao: '7ª RT', estado: 'RS' });
  assert.equal(criarEntidade({ nome: 'CTG X', cidade: 'Curitiba', regiao: 'Região 2', estado: 'PR', organizacao: 'MTG-PR' }).organizacao, 'MTG-PR');
  assert.throws(() => criarEntidade({ nome: 'CTG', cidade: 'X' }), /regiao, estado/);
});
