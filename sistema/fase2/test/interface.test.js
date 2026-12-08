// Telas 08, 09 e 16: arquivos servidos na mesma origem, com CSP e sem inserção de HTML não confiável.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { iniciar } from './apoio.js';

const pub = new URL('../public/', import.meta.url);

test('Páginas e scripts servidos com CSP restritiva e sem cache', async t => {
  const env = await iniciar(t);
  for (const [caminho, tipo] of [['/fase2/revisor', 'text/html'], ['/fase2/coordenacao', 'text/html'], ['/fase2/rodeio', 'text/html'], ['/fase2/reabertura', 'text/html'], ['/fase2/reabertura.js', 'text/javascript'], ['/fase2/reconfirmar', 'text/html'], ['/fase2/reconfirmar.js', 'text/javascript'], ['/fase2/comum.js', 'text/javascript'], ['/fase2/revisor.js', 'text/javascript'], ['/fase2/coordenacao.js', 'text/javascript'], ['/fase2/rodeio.js', 'text/javascript'], ['/fase2/fase2.css', 'text/css']]) {
    const r = await env.req(caminho);
    assert.equal(r.status, 200, caminho);
    assert.match(r.headers.get('content-type'), new RegExp(tipo));
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.notEqual((await env.req('/fase2/../src/rotas.js')).status, 200);
  assert.notEqual((await env.req('/fase2/%2e%2e/src/rotas.js')).status, 200);
  assert.notEqual((await env.req('/fase2/inexistente.js')).status, 200); // segue para a fase 1, que exige sessão
  assert.equal((await env.req('/api/fase2/inexistente', 'GET', null, env.tokens.coord)).status, 404);
});

test('Scripts das telas não usam innerHTML/eval nem carregam recursos externos', () => {
  for (const f of readdirSync(pub)) {
    const s = readFileSync(new URL(f, pub), 'utf8');
    assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
    assert.doesNotMatch(s, /https?:\/\/(?!localhost)/, f);
  }
  for (const f of ['revisor.html', 'coordenacao.html', 'rodeio.html']) {
    const s = readFileSync(new URL(f, pub), 'utf8');
    assert.doesNotMatch(s, /<script(?![^>]*src="\/fase2\/)/, f + ': script inline');
  }
});
