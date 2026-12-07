// D5 · Recálculo dos resultados publicados (Sistema Avaliar, 39º ENART 2026) com o motor da fase 1, tolerância zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recalcularTudo, recalcularModalidade } from '../validacao/recalcular-publicados.mjs';

const dados = () => JSON.parse(readFileSync(new URL('./fixtures/publicados-anonimos.json', import.meta.url), 'utf8'));

test('D5: o motor da fase 1 reproduz todos os pontos e todas as colocações publicados (zero divergência)', () => {
  const rel = recalcularTudo(dados());
  assert.deepEqual(rel.map((m) => m.linhas), [20, 8, 39, 3]);
  assert.deepEqual(rel.flatMap((m) => m.achados), []);
});

test('D5: a fixture não é vazia nem identificável: só números, em ordem publicada', () => {
  const d = dados();
  const texto = JSON.stringify(d);
  assert.ok(!/CTG|DTG|PTG|CPF|Entidade|Cidade/i.test(texto.replace(/Notas publicadas.*?entidades\./, '')));
  // Força A: 3 correções × 3 danças, 5 interpretações × 3 danças, 3 harmonias × 3 danças em cada grupo.
  for (const g of d.dt_forca_a_finalissima) {
    assert.equal(g.correcaoPorDanca.length, 3);
    assert.equal(g.interpretacaoPorDanca[0].length, 5);
    assert.equal(g.harmoniaPorDanca[2].length, 3);
  }
});

test('D5: o recálculo detecta 0,001 de diferença e troca de colocação (o zero não é vácuo)', () => {
  const d = dados();
  const alterado = structuredClone(d.dt_forca_a_finalissima);
  alterado[4].publicado.interpretacao += 0.001;
  alterado[4].publicado.total += 0.001;
  const r = recalcularModalidade('x', alterado);
  assert.ok(r.achados.some((a) => a.tipo === 'pontos' && a.campo === 'interpretacao' && a.linha === 5));
  assert.ok(r.achados.some((a) => a.tipo === 'pontos' && a.campo === 'total' && a.linha === 5));

  const trocado = structuredClone(d.entrada_forca_a);
  [trocado[0], trocado[1]] = [{ ...trocado[1], pos: 1 }, { ...trocado[0], pos: 2 }];
  assert.ok(recalcularModalidade('y', trocado).achados.some((a) => a.tipo === 'colocacao'));

  const sem = structuredClone(d.dt_forca_b_bloco4);
  sem[2].publicado.total += 0.001;
  assert.ok(recalcularModalidade('z', sem).achados.some((a) => a.tipo === 'pontos' && a.campo === 'total'));
});
