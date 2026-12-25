// P2-006-01: ponto de entrada operacional integrado (fase 1 + fase 2), fail-closed, sem afetar a fase 1 isolada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createApp } from '../../fase1/src/server.js';
import { openDb, digest } from '../../fase1/src/fase1-db.js';
import { guardaManifestoRegistrada } from '../../fase1/src/apuracao.js';
import { criarAppIntegrado, CODIGO_INTEGRADO } from '../src/servidor-integrado.js';
import { guardaManifesto } from '../src/guarda-manifesto.js';
import { montarFase2 } from '../src/rotas.js';
import { criarBanco, SEGREDO, PIN_EXTRA } from './apoio.js';

const ENTRADA = new URL('../src/servidor-integrado.js', import.meta.url).pathname;

async function subir(t, env) {
  const filho = spawn(process.execPath, [ENTRADA], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => filho.kill('SIGKILL'));
  let saida = '', erro = '';
  filho.stdout.on('data', d => { saida += d; }); filho.stderr.on('data', d => { erro += d; });
  return new Promise(resolve => {
    const fim = (estado) => resolve({ estado, saida, erro, filho });
    const tick = setInterval(() => { const m = saida.match(/(http:\/\/127\.0\.0\.1:\d+)/); if (m) { clearInterval(tick); resolve({ estado: 'ouvindo', url: m[1], filho }); } }, 50);
    filho.once('exit', code => { clearInterval(tick); fim('saiu:' + code); });
  });
}

test('P2-006-01: criarAppIntegrado monta a fase 2 e registra a guarda D4 no banco da fase 1', t => {
  const { db } = criarBanco(t);
  assert.equal(guardaManifestoRegistrada(db, guardaManifesto), false, 'a fase 1 sozinha não tem a guarda');
  createApp({ db, secret: SEGREDO });
  assert.equal(guardaManifestoRegistrada(db, guardaManifesto), false, 'createApp isolado continua sem guarda');
  const { app, f2 } = criarAppIntegrado({ db, secret: SEGREDO });
  assert.equal(guardaManifestoRegistrada(db, guardaManifesto), true);
  assert.equal(typeof f2.desativarGuardaManifesto, 'function');
  assert.equal(app.listening, false, 'criarAppIntegrado não escuta');
});

test('P2-006-01: o programa integrado sobe, serve as rotas da fase 2 e RECUSA fechar manifesto sem configuração', async t => {
  const { db, dir } = criarBanco(t); db.close();
  const r = await subir(t, { W9_DB: dir + '/db.sqlite', W9_SIGNING_KEY: SEGREDO, PORT: '0' });
  assert.equal(r.estado, 'ouvindo', r.erro);
  const req = async (p, m = 'GET', b, tk) => { const x = await fetch(r.url + p, { method: m, headers: { ...(tk ? { Authorization: 'Bearer ' + tk } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) }); const tx = await x.text(); let d; try { d = JSON.parse(tx); } catch { d = tx; } return { status: x.status, dados: d }; };
  const { pins } = await import('./apoio.js');
  const login = await req('/api/login', 'POST', { evento: 'demo', login: 'coord', pin: pins[2] });
  assert.equal(login.status, 200);
  const tk = login.dados.token;
  assert.equal((await req('/api/fase2/configuracao', 'GET', null, tk)).status, 200, 'rotas da fase 2 montadas');
  const prep = (await req('/api/preparacao', 'GET', null, tk)).dados;
  const g = await req('/api/preparacao/grupos', 'POST', { nome: 'Grupo integrado', cidade: 'C', regiao: 'R', estado: 'RS', categoria: 'adulta', requisicao: randomBytes(16).toString('hex') }, tk);
  assert.equal(g.status, 201);
  const m = await req('/api/preparacao/apresentacoes', 'POST', { grupo_origem_id: g.dados.id, etapa: 'Final', dancas: prep.dancas.slice(0, 3).map(x => x.id), avaliadores: { correcao: ['a1', 'a2'], harmonia: ['h1'], interpretacao: ['i1', 'i2', 'i3', 'i4', 'i5'], musica: ['musica'], entrada: ['entrada'], saida: ['saida'], indumentaria: ['indumentaria'] } }, tk);
  assert.equal(m.status, 409); assert.match(m.dados.erro, /Cadastre a configuração do evento/);
});

test('P2-006-01: falha de banco impede o servidor integrado de abrir a porta', async t => {
  const r = await subir(t, { W9_DB: '/nao/existe/dir/db.sqlite', W9_SIGNING_KEY: SEGREDO, PORT: '0' });
  assert.match(r.estado, /^saiu:[1-9]/);
  assert.match(r.erro, /Servidor integrado recusado/);
});

test('P2-006-01: montagem que não deixa a guarda D4 registrada é recusada com código próprio (fail-closed)', t => {
  const { db } = criarBanco(t);
  const semGuarda = (app, opcoes) => { const f2 = montarFase2(app, opcoes); f2.desativarGuardaManifesto(); return f2; };
  assert.throws(() => criarAppIntegrado({ db, secret: SEGREDO, montar: semGuarda }), e => e.code === CODIGO_INTEGRADO);
  assert.throws(() => criarAppIntegrado({ db, secret: SEGREDO, montar: () => ({}) }), e => e.code === CODIGO_INTEGRADO);
});

// Auditoria da23173, achado 02: atrás do Traefik o limite de logins é de quem acessa. A opção sai do compose e chega ao login.
test('Auditoria da23173 (02): com W9_PROXY_CONFIAVEL=1 a falha de login conta no endereço informado pelo proxy local', async t => {
  for (const proxy of ['1', undefined]) {
    const { db, dir } = criarBanco(t); db.close();
    const r = await subir(t, { W9_DB: dir + '/db.sqlite', W9_SIGNING_KEY: SEGREDO, PORT: '0', ...(proxy ? { W9_PROXY_CONFIAVEL: proxy } : {}) });
    assert.equal(r.estado, 'ouvindo', r.erro);
    const x = await fetch(r.url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.1.1, 203.0.113.7' }, body: JSON.stringify({ evento: 'demo', login: 'nao-existe', pin: '000000' }) });
    assert.equal(x.status, 401);
    const leitura = openDb(dir + '/db.sqlite');
    try {
      const chaves = leitura.prepare("SELECT chave FROM tentativa_login WHERE chave LIKE 'ip:%'").all().map(l => l.chave);
      assert.deepEqual(chaves, ['ip:' + digest(proxy ? '203.0.113.7' : '127.0.0.1')]);
    } finally { leitura.close(); }
  }
  for (const c of ['../deploy/compose.vps.yml', '../../fase3/deploy/compose.vps.yml'])
    assert.match(readFileSync(new URL(c, import.meta.url), 'utf8'), /\n  app:\n(?:    .*\n)*?    environment:\n(?:      .*\n)*?      W9_PROXY_CONFIAVEL: "1"\n/, c);
});
