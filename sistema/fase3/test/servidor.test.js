import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { instalarFase3 } from '../src/esquema.js';
import { digest, openDb } from '../../fase1/src/fase1-db.js';
import { criarBanco, SEGREDO } from '../../fase2/test/apoio.js';
import { iniciarFase3 } from '../src/servidor.js';
import { iniciar } from './apoio.js';

test('PostgreSQL sem o schema w9_fase3: a fase 3 recusa o banco e não escreve nada', () => {
  const lidas = []; let escrito = false;
  const falso = { backend: 'postgresql', exec: () => { escrito = true; },
    prepare: sql => { lidas.push(sql); return { get: () => (/server_version_num/.test(sql) ? { v: '160004' } : { n: 0 }), all: () => [], run: () => { escrito = true; } }; } };
  assert.throws(() => instalarFase3(falso), e => e.code === 'W9_FASE3_SCHEMA_AUSENTE');
  assert.equal(escrito, false);
  assert.ok(lidas.every(s => /^\s*SELECT\b/i.test(s)), 'só leitura');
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

// Auditoria da23173, achado 02: o ponto de entrada que roda na VPS repassa W9_PROXY_CONFIAVEL até o login da fase 1.
test('Auditoria da23173 (02): iniciarFase3 com W9_PROXY_CONFIAVEL=1 conta a falha de login no endereço de quem acessou', async t => {
  const { db, dir } = criarBanco(t); db.close();
  const { app, url } = await iniciarFase3({ W9_DB: dir + '/db.sqlite', W9_SIGNING_KEY: SEGREDO, PORT: '0', W9_PROXY_CONFIAVEL: '1' });
  try {
    const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.7' }, body: JSON.stringify({ evento: 'demo', login: 'nao-existe', pin: '000000' }) });
    assert.equal(r.status, 401);
  } finally { await new Promise(r => app.close(r)); }
  const leitura = openDb(dir + '/db.sqlite');
  try { assert.equal(leitura.prepare('SELECT quantidade FROM tentativa_login WHERE chave=?').get('ip:' + digest('203.0.113.7'))?.quantidade, 1); } finally { leitura.close(); }
});

// A fase 3 só consome contratos já públicos das fases 1 e 2. Esta lista é fechada: mudar exige revisão.
const PERMITIDOS = new Map([
  // passwordMatches (rodada 3, P2-GERAL-09): conferir o PIN do segundo responsável com a mesma função do login da fase 1.
  ['../../fase1/src/fase1-db.js', ['digest', 'id', 'now', 'passwordHash', 'passwordMatches', 'transaction', 'openConfiguredDb']],
  ['../../fase1/src/calculo.js', ['CATEGORIAS']],
  ['../../fase1/src/rede-local.js', ['configuracaoRede']],
  // Auditoria da23173, achado 03: o ponto de entrada sai com erro quando a conexão com o PostgreSQL se perde.
  ['../../fase1/src/queda-banco.js', ['encerrarSemBanco']],
  ['../../fase2/src/rodeio.js', ['MODALIDADES']],
  ['../../fase2/src/contexto.js', ['usuarioDaSessao']],
  ['../../fase2/src/servidor-integrado.js', ['criarAppIntegrado']],
  // Tabelas da fase 3 no PostgreSQL (13/12): mesmas consultas de medição do schema que a fase 2 usa (só leitura do catálogo).
  ['../../fase2/src/esquema-pg.js', ['CONSULTAS']],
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
      for (const n of nomes.split(',').map(x => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) assert.ok(PERMITIDOS.get(origem).includes(n), f + ' importa ' + n + ' de ' + origem);
    }
    assert.doesNotMatch(fonte, /from\s*'\.\.\/\.\.\/fase[12]\/(?!src\/)/, f + ' importa fora de src');
    assert.doesNotMatch(fonte, /import\s*\*/, f + ' usa import *');
  }
  const pub = new URL('../public/', import.meta.url);
  for (const f of readdirSync(pub).filter(x => x.endsWith('.js'))) assert.doesNotMatch(readFileSync(new URL(f, pub), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, f);
});
