// Design Bandeira (docs/W9-FASE3-DESIGN-BANDEIRA.md). A aparência é conferida nas telas; aqui ficam as partes que, se quebrarem,
// atingem o uso: um arquivo que falte impede o aparelho de guardar a tela para a falta de rede, e a impressão não pode mudar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { iniciar } from './apoio.js';

const ler = c => readFileSync(new URL('../../' + c, import.meta.url), 'utf8');

test('As letras do design saem do próprio sistema e tudo o que o aparelho guarda para a falta de rede existe', async t => {
  const { base } = await iniciar(t);
  const guardados = JSON.parse(ler('fase1/public/sw.js').match(/PATHS=(\[[^\]]+\])/)[1].replaceAll("'", '"'));
  const estilos = ['fase1/public/fase1.html', 'fase2/public/fase2.css', 'fase3/public/fase3.css'].map(ler).join('\n');
  const letras = [...new Set([...estilos.matchAll(/url\(([^)]+)\)/g)].map(m => m[1]))];
  assert.deepEqual([...letras].sort(), ['/fontes/roboto-slab.woff2', '/fontes/roboto.woff2'], 'os estilos só usam as duas letras do sistema');
  for (const c of new Set([...guardados, ...letras])) assert.equal((await fetch(base + c)).status, 200, c);
  for (const c of letras) {
    const r = await fetch(base + c);
    assert.equal(r.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString('latin1'), 'wOF2');
    assert.ok(guardados.includes(c), c + ' também fica guardada para a falta de rede');
  }
});

test('O estilo novo vale só na tela; a impressão continua com a folha anterior', () => {
  const html = ler('fase1/public/fase1.html');
  assert.deepEqual([...html.matchAll(/<style[^>]*>/g)].map(m => m[0]), ['<style media="screen">', '<style media="print">']);
  for (const c of ['fase2/public/fase2.css', 'fase3/public/fase3.css']) {
    // Fora dos dois blocos (tela e impressão) só podem sobrar as letras.
    let fora = '', bloco = '', nivel = 0; const blocos = [];
    for (const x of ler(c).replace(/\/\*[\s\S]*?\*\//g, '')) {
      if (x === '{') nivel++;
      (nivel || x === '}') ? bloco += x : fora += x;
      if (x === '}' && --nivel === 0) { blocos.push([fora.trim(), bloco]); fora = ''; bloco = ''; }
    }
    assert.equal(nivel, 0, c + ': chaves fechadas'); assert.equal(fora.trim(), '');
    assert.deepEqual(blocos.map(b => b[0]).filter(b => b !== '@font-face'), ['@media screen', '@media print'], c);
    assert.match(blocos[blocos.findIndex(b => b[0] === '@media screen')][1], c.includes('fase2') ? /\[hidden\]\{display:none!important\}/ : /telao-pos/);
  }
});

test('As letras novas têm nome próprio e a impressão não as usa', () => {
  const css = ler('fase2/public/fase2.css') + ler('fase3/public/fase3.css');
  // Declaradas fora dos blocos, valem também no papel: com o nome de sempre, trocariam a letra da impressão.
  assert.deepEqual([...css.matchAll(/@font-face\{font-family:"([^"]+)"/g)].map(m => m[1]), ['W9 Roboto Slab', 'W9 Roboto']);
  for (const c of ['fase2/public/fase2.css', 'fase3/public/fase3.css']) {
    const x = ler(c).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(x.slice(x.indexOf('@media print')), /W9 Roboto/, c);
  }
});
