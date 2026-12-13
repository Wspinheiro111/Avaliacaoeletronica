// Reauditoria P2-GERAL-09 (parte que não depende de decisão do Will): contador de tentativas visível e todas as rodadas
// (reinícios, desfeitos e trocas, com motivo, quem e quando) dentro do retrato publicado, coberto pelo resumo SHA-256.
// Rodada 3 (decisão do Will): desfazer, trocar e reiniciar com segundo responsável; ver dupla-autorizacao-ordem.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../../fase1/src/fase1-db.js';
import { iniciar, SEGUNDO } from './apoio.js';

test('P2-GERAL-09: contador de tentativas na ordem e no telão; todas as rodadas no retrato publicado e no hash', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const n of ['A', 'B', 'C']) await env.aprovada('CTG fictício rodadas ' + n, n === 'A' ? '1ª RT' : '2ª RT');
  const api = (o, sub, corpo = {}) => env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, ...corpo }, env.coord).then(r => { assert.equal(r.status, 200, sub + ': ' + JSON.stringify(r.dados)); return r.dados; });
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  assert.deepEqual(o.tentativas, { rodada: 1, reinicios: 0, desfeitos: 0, trocas: 0 });
  o = await api(o, 'sortear'); o = await api(o, 'reiniciar', { segundo: SEGUNDO, motivo: 'Representante chegou atrasado (teste)' });
  o = await api(o, 'sortear'); o = await api(o, 'reiniciar', { segundo: SEGUNDO, motivo: 'Falha de energia no telão (teste)' });
  o = await api(o, 'sortear'); o = await api(o, 'desfazer', { segundo: SEGUNDO, motivo: 'Clique duplo (teste)' });
  o = await api(o, 'sortear'); o = await api(o, 'sortear'); o = await api(o, 'sortear');
  o = await api(o, 'trocar', { segundo: SEGUNDO, a: 1, b: 2, motivo: 'Pedido combinado antes (teste)' });
  assert.deepEqual(o.tentativas, { rodada: 3, reinicios: 2, desfeitos: 1, trocas: 1 });
  // Telão (público no evento) também mostra a contagem.
  const tel = (await env.req('/api/fase3/telao/ordens', 'GET', undefined, env.coord)).dados.find(x => x.id === o.id);
  assert.deepEqual(tel.tentativas, o.tentativas);
  o = await api(o, 'publicar');
  assert.deepEqual(o.tentativas, { rodada: 3, reinicios: 2, desfeitos: 1, trocas: 1 });
  // Retrato publicado: contém as rodadas e a contagem, e o resumo SHA-256 publicado cobre esse conteúdo.
  const linha = env.db.prepare('SELECT publicado, hash_publicado FROM f3_ordem WHERE id=?').get(o.id);
  assert.equal(digest(linha.publicado), linha.hash_publicado); assert.equal(o.hash_publicado, linha.hash_publicado);
  const retrato = JSON.parse(linha.publicado);
  assert.deepEqual(retrato.tentativas, o.tentativas);
  assert.deepEqual(retrato.rodadas.map(r => r.acao), ['reiniciar', 'reiniciar', 'desfazer', 'trocar']);
  assert.deepEqual(retrato.rodadas.map(r => r.motivo), ['Representante chegou atrasado (teste)', 'Falha de energia no telão (teste)', 'Clique duplo (teste)', 'Pedido combinado antes (teste)']);
  assert.ok(retrato.rodadas.filter(r => r.acao === 'reiniciar').every(r => /^[0-9a-f]{32}$/.test(r.sementeAnterior)), 'semente de cada rodada anterior no retrato');
  assert.ok(retrato.rodadas.every(r => r.usuario_id === 'coord' && r.em));
});
