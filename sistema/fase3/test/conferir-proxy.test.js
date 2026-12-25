// Reauditoria do PR 24 (02): deploy/conferir-proxy.mjs diz se o proxy na frente do sistema entrega o endereço de quem acessa ao limite de logins.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { criarBanco, SEGREDO } from '../../fase2/test/apoio.js';
import { iniciarFase3 } from '../src/servidor.js';

const SCRIPT = fileURLToPath(new URL('../deploy/conferir-proxy.mjs', import.meta.url));
const EXTERNO = Object.values(networkInterfaces()).flat().find(x => x.family === 'IPv4' && !x.internal)?.address;
const rodar = (dir, url) => new Promise(resolve => {
  const p = spawn(process.execPath, [SCRIPT, dir, url], { env: { PATH: process.env.PATH } }); let saida = '';
  p.stdout.on('data', x => { saida += x; }); p.stderr.on('data', () => {});
  p.on('close', codigo => resolve({ codigo, saida }));
});

test('Endereço de quem acessa atrás do proxy: aprova o proxy certo e aponta cada configuração errada', { skip: EXTERNO ? false : 'sem interface de rede além do loopback' }, async t => {
  const { db, dir } = criarBanco(t); db.close();
  writeFileSync(join(dir, 'runtime.env'), 'W9_DB=' + join(dir, 'db.sqlite') + '\n');
  // Proxy mínimo com o cabeçalho escrito do jeito que cada caso pede. `escuta` é o endereço público do ensaio.
  const proxy = async (portaApp, cabecalho, escuta = EXTERNO) => {
    const s = http.createServer((req, res) => {
      const headers = { ...req.headers }; const xff = cabecalho(req); if (xff === null) delete headers['x-forwarded-for']; else headers['x-forwarded-for'] = xff;
      req.pipe(http.request({ host: '127.0.0.1', port: portaApp, path: req.url, method: req.method, headers }, up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); }));
    });
    await new Promise(r => s.listen(0, escuta, r)); t.after(() => s.close());
    return 'http://' + escuta + ':' + s.address().port;
  };
  const subir = async extra => { const { app } = await iniciarFase3({ W9_DB: join(dir, 'db.sqlite'), W9_SIGNING_KEY: SEGREDO, PORT: '0', ...extra }); t.after(() => new Promise(r => app.close(r))); return app.address().port; };
  const com = await subir({ W9_PROXY_CONFIAVEL: '1' }), sem = await subir({});
  const real = req => req.socket.remoteAddress.replace(/^::ffff:/, '');
  const casos = [
    ['só o endereço da conexão (Traefik padrão)', com, real, 0, /conta pelo endereço de quem acessa/],
    ['acrescenta ao que o cliente mandou', com, req => req.headers['x-forwarded-for'] + ', ' + real(req), 0, /ignora endereço inventado/],
    ['repassa o que o cliente mandou', com, req => req.headers['x-forwarded-for'], 1, /endereço inventado pelo cliente/],
    ['não informa o endereço', com, () => null, 1, /todos contam juntos/],
    ['opção desligada no sistema', sem, real, 1, /todos contam juntos/],
    ['outro proxy na frente', com, () => '198.51.100.9', 2, /outro proxy ou CDN/],
  ];
  for (const [nome, porta, cabecalho, codigo, texto] of casos) {
    const r = await rodar(dir, await proxy(porta, cabecalho));
    assert.equal(r.codigo, codigo, nome + ': ' + r.saida); assert.match(r.saida, texto, nome);
    assert.doesNotMatch(r.saida, /db\.sqlite|\d{6}/, nome);
  }
  // Pelo loopback não dá para distinguir: nunca aprova.
  const local = await rodar(dir, await proxy(com, real, '127.0.0.1'));
  assert.equal(local.codigo, 2, local.saida); assert.match(local.saida, /loopback/);
});
