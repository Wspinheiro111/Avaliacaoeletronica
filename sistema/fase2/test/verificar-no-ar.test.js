// P3-007-04: o teste de fumaça do deploy exige HTTP 200 do coordenador nas rotas da fase 2, inclusive /api/fase2/reaberturas.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { iniciar, pins } from './apoio.js';

const SCRIPT = fileURLToPath(new URL('../deploy/verificar-no-ar.mjs', import.meta.url));
const rodar = (dir, porta) => new Promise(resolve => {
  const p = spawn(process.execPath, [SCRIPT, dir, String(porta)]); let saida = '';
  p.stdout.on('data', x => { saida += x; }); p.stderr.on('data', x => { saida += x; });
  p.on('close', codigo => resolve({ codigo, saida }));
});

test('Smoke do deploy: aprova com 200 em todas as rotas da fase 2 e reprova quando o coordenador recebe 403 em /api/fase2/reaberturas', async t => {
  const env = await iniciar(t);
  const dir = mkdtempSync(join(tmpdir(), 'w9-smoke-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'credenciais-sinteticas.json'), JSON.stringify({ evento: 'demo', contas: [{ login: 'coord', pin: pins[2] }] }));
  const porta = new URL(env.base).port;
  const bom = await rodar(dir, porta);
  assert.equal(bom.codigo, 0, bom.saida);
  assert.match(bom.saida, /OK\s+GET \/api\/fase2\/reaberturas \(D3\)/);
  assert.doesNotMatch(bom.saida, /FALHA/);

  // Proxy que repassa tudo ao servidor real, mas responde 403 à rota da D3: o antigo critério (200 ou 403) deixaria passar.
  const proxy = http.createServer((req, res) => {
    if (req.url.startsWith('/api/fase2/reaberturas')) { res.writeHead(403, { 'content-type': 'application/json' }); res.end('{"erro":"Sem acesso"}'); return; }
    const r = http.request({ host: '127.0.0.1', port: porta, path: req.url, method: req.method, headers: req.headers }, up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    req.pipe(r);
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r)); t.after(() => proxy.close());
  const ruim = await rodar(dir, proxy.address().port);
  assert.equal(ruim.codigo, 1, ruim.saida);
  assert.match(ruim.saida, /FALHA\s+GET \/api\/fase2\/reaberturas \(D3\) status 403/);
});
