// Reauditoria P3-GERAL-18 (rodada 4): o retrato publicado (coberto pelo SHA-256) traz também a abertura (compromisso
// inicial, participantes com a região usada pela regra, regras) e os ajustes; com as sementes reveladas,
// reconstruirCerimonia refaz candidatos, índices, sorteados e a ordem final SÓ a partir do retrato. Qualquer alteração
// no retrato (regra histórica, região, semente) aparece como divergência.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../../fase1/src/fase1-db.js';
import { reconstruirCerimonia } from '../src/sorteio.js';
import { iniciar, SEGUNDO } from './apoio.js';

const AQUI = dirname(fileURLToPath(import.meta.url));

async function cerimonia(t) {
  const env = await iniciar(t); await env.abrir();
  for (const [n, rt] of [['A', '1ª RT'], ['B', '1ª RT'], ['C', '2ª RT'], ['D', '2ª RT'], ['E', '3ª RT']]) await env.aprovada('CTG fictício reconstrução ' + n, rt);
  const ok = async (o, sub, corpo = {}) => { const r = await env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, ...corpo }, env.coord); assert.equal(r.status, 200, sub + ': ' + JSON.stringify(r.dados)); return r.dados; };
  const ajustar = async (o, mesma) => { const r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-02-20T08:00-03:00', tempoMin: 20, trocaMin: 5, regras: { mesmaRegiaoEmSequencia: mesma }, presentes: [] }, env.coord); assert.equal(r.status, 200, JSON.stringify(r.dados)); return r.dados; };
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  o = await ajustar(o, false);                                   // regra histórica da 1ª rodada: evita mesma região
  o = await ok(o, 'sortear'); o = await ok(o, 'sortear'); o = await ok(o, 'sortear');
  o = await ok(o, 'desfazer', { motivo: 'Desfazer (teste)', segundo: SEGUNDO });
  o = await ok(o, 'reiniciar', { motivo: 'Reinício (teste)', segundo: SEGUNDO });
  o = await ajustar(o, true);                                    // 2ª rodada: permite mesma região
  for (let i = 0; i < 5; i++) o = await ok(o, 'sortear');
  o = await ok(o, 'trocar', { a: 1, b: 5, motivo: 'Combinado antes (teste)', segundo: SEGUNDO });
  o = await ok(o, 'publicar');
  const pub = env.db.prepare('SELECT publicado, hash_publicado FROM f3_ordem WHERE id=?').all(o.id)[0];
  return { pub, retrato: JSON.parse(pub.publicado) };
}

test('P3-GERAL-18: abertura, ajustes, regras e compromisso inicial no retrato; reconstrução completa só a partir dele', async t => {
  const { pub, retrato } = await cerimonia(t);
  assert.equal(digest(pub.publicado), pub.hash_publicado, 'tudo dentro do resumo SHA-256');
  assert.deepEqual(retrato.cerimonia.map(x => x.acao),
    ['abrir', 'ajustar', 'sortear', 'sortear', 'sortear', 'desfazer', 'reiniciar', 'ajustar', 'sortear', 'sortear', 'sortear', 'sortear', 'sortear', 'trocar']);
  const abrir = retrato.cerimonia[0];
  assert.match(abrir.compromisso, /^[0-9a-f]{64}$/, 'compromisso inicial');
  assert.equal(abrir.participantesDados.length, 5); assert.ok(abrir.participantesDados.every(p => p.regiao), 'região usada pela regra');
  assert.deepEqual(retrato.cerimonia.filter(x => x.acao === 'ajustar').map(x => x.regras.mesmaRegiaoEmSequencia), [false, true], 'regras históricas de cada rodada');
  const r = reconstruirCerimonia(retrato);
  assert.deepEqual(r.divergencias, []); assert.equal(r.ok, true);
  assert.deepEqual(r.posicoes, retrato.posicoes.map(p => ({ posicao: p.posicao, inscricao_id: p.inscricao_id })), 'posições finais refeitas');
});

test('P3-GERAL-18: retrato alterado (regra histórica, região, semente, troca) não reconstrói', async t => {
  const { retrato } = await cerimonia(t);
  const copia = () => JSON.parse(JSON.stringify(retrato));
  let x = copia(); x.cerimonia.find(e => e.acao === 'ajustar').regras.mesmaRegiaoEmSequencia = true;
  // Na 1ª rodada a regra evitava a mesma região: com ela trocada, os candidatos do 2º sorteio deixam de ser filtrados.
  assert.match(reconstruirCerimonia(x).divergencias.join(), /candidatos diferentes/, 'regra histórica alterada');
  x = copia(); x.cerimonia[0].participantesDados.forEach(p => { p.regiao = 'mesma'; });
  assert.match(reconstruirCerimonia(x).divergencias.join(), /candidatos diferentes/, 'regiões alteradas');
  x = copia(); x.semente = '0'.repeat(32);
  assert.equal(reconstruirCerimonia(x).ok, false, 'semente que não confere com o compromisso');
  x = copia(); x.cerimonia = x.cerimonia.filter(e => e.acao !== 'trocar');
  assert.equal(reconstruirCerimonia(x).ok, false, 'troca omitida');
  x = copia(); x.cerimonia[0].compromisso = 'f'.repeat(64);
  assert.match(reconstruirCerimonia(x).divergencias.join(), /compromisso inicial/);
});

test('P3-GERAL-18: script de linha de comando refaz a cerimônia a partir do retrato publicado', async t => {
  const { retrato } = await cerimonia(t);
  const dir = mkdtempSync(join(tmpdir(), 'w9-retrato-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const arq = join(dir, 'retrato.json'); writeFileSync(arq, JSON.stringify(retrato));
  const saida = execFileSync(process.execPath, [join(AQUI, '../scripts/reconstruir-ordem.mjs'), arq], { encoding: 'utf8' });
  assert.match(saida, /RECONSTRUÇÃO CONFERE/);
  retrato.semente = '1'.repeat(32); writeFileSync(arq, JSON.stringify(retrato));
  assert.throws(() => execFileSync(process.execPath, [join(AQUI, '../scripts/reconstruir-ordem.mjs'), arq], { encoding: 'utf8', stdio: 'pipe' }), /DIVERG/);
});
