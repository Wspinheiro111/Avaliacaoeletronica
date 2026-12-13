import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { instalarFase3, CODIGO_PG_PENDENTE } from '../src/esquema.js';
import { iniciar } from './apoio.js';

test('PostgreSQL: a fase 3 recusa o banco sem tocar nele (schema da fase 3 depende de alinhamento)', () => {
  let tocado = false;
  const falso = { backend: 'postgresql', exec: () => { tocado = true; }, prepare: () => { tocado = true; } };
  assert.throws(() => instalarFase3(falso), e => e.code === CODIGO_PG_PENDENTE);
  assert.equal(tocado, false);
});

test('Servidor da fase 3: rotas das fases 1 e 2 continuam respondendo; páginas da fase 3 com cabeçalhos de segurança', async t => {
  const { req, coord } = await iniciar(t);
  assert.equal((await req('/')).status, 200);
  assert.equal((await req('/fase2/rodeio')).status, 200);
  assert.equal((await req('/api/fase2/configuracao', 'GET', undefined, coord)).status, 200);
  assert.equal((await req('/api/planilhas', 'GET', undefined, coord)).status, 200);
  for (const p of ['/fase3/inscricao', '/fase3/inscricoes', '/fase3/inscricao.js', '/fase3/gestao.js', '/fase3/fase3.js', '/fase3/fase3.css']) {
    const r = await req(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.equal((await req('/api/fase3/nada', 'GET', undefined, coord)).status, 404);
  assert.equal((await req('/api/fase3/config', 'PUT', { versao: 0, config: 'x' }, coord)).status, 400);
});

// A fase 3 só consome contratos já públicos das fases 1 e 2. Esta lista é fechada: mudar exige revisão.
const PERMITIDOS = new Map([
  ['../../fase1/src/fase1-db.js', ['digest', 'id', 'now', 'passwordHash', 'transaction', 'openConfiguredDb']],
  ['../../fase1/src/calculo.js', ['CATEGORIAS']],
  ['../../fase1/src/rede-local.js', ['configuracaoRede']],
  ['../../fase2/src/rodeio.js', ['MODALIDADES']],
  ['../../fase2/src/contexto.js', ['usuarioDaSessao']],
  ['../../fase2/src/servidor-integrado.js', ['criarAppIntegrado']],
]);
// Única exceção fora de src: o gerador de QR já empacotado na fase 1 (licença Apache, só leitura), usado nos crachás da portaria (3D).
const VENDOR_PERMITIDO = { 'portaria.js': ["import QRCode from '../../fase1/vendor/qr/index.js';", "import niveisQR from '../../fase1/vendor/qr/QRErrorCorrectLevel.js';"] };
test('Isolamento: o código da fase 3 só importa contratos públicos listados das fases 1 e 2 e nunca usa innerHTML', () => {
  const dir = new URL('../src/', import.meta.url);
  for (const f of readdirSync(dir)) {
    let fonte = readFileSync(new URL(f, dir), 'utf8');
    for (const linha of VENDOR_PERMITIDO[f] ?? []) { assert.ok(fonte.includes(linha), f + ' deveria importar ' + linha); fonte = fonte.replace(linha, ''); }
    for (const [, nomes, origem] of fonte.matchAll(/import\s*\{([^}]*)\}\s*from\s*'(\.\.\/\.\.\/fase[12]\/[^']+)'/g)) {
      assert.ok(PERMITIDOS.has(origem), f + ' importa ' + origem);
      for (const n of nomes.split(',').map(x => x.trim()).filter(Boolean)) assert.ok(PERMITIDOS.get(origem).includes(n), f + ' importa ' + n + ' de ' + origem);
    }
    assert.doesNotMatch(fonte, /from\s*'\.\.\/\.\.\/fase[12]\/(?!src\/)/, f + ' importa fora de src');
  }
  const pub = new URL('../public/', import.meta.url);
  for (const f of readdirSync(pub).filter(x => x.endsWith('.js'))) assert.doesNotMatch(readFileSync(new URL(f, pub), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
});
