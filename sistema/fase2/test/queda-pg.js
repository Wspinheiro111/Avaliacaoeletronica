// Auditoria da23173, achado 03: ensaio de queda do PostgreSQL com o programa de verdade (processo separado) e um "Docker" de
// teste que, como `restart: unless-stopped`, sobe outro processo quando o anterior sai. Compartilhado com a fase 3.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { pins } from './apoio.js';

const APP = 'w9-avaliacao-demo';
async function ate(cond, prazoMs, motivo) {
  for (const fim = Date.now() + prazoMs; Date.now() < fim; await esperar(50)) { const v = await cond(); if (v) return v; }
  assert.fail('prazo esgotado: ' + motivo);
}

export async function ensaiarQueda(t, { entrada, dsn, segredo, papel, pg }) {
  const porta = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const env = { PATH: process.env.PATH, W9_DB_BACKEND: 'postgresql', W9_PG_DEMO: '1', W9_DATABASE_URL: dsn, W9_SIGNING_KEY: segredo, W9_HOST: '127.0.0.1', PORT: String(porta) };
  const processos = []; let manter = true;
  const subir = () => {
    const p = { filho: spawn(process.execPath, [entrada], { env, stdio: ['ignore', 'pipe', 'pipe'] }), erro: '', pronto: false, codigo: undefined };
    p.filho.stdout.on('data', d => { if (/http:\/\/127\.0\.0\.1:/.test(d)) p.pronto = true; });
    p.filho.stderr.on('data', d => { p.erro += d; });
    p.filho.once('exit', codigo => { p.codigo = codigo; if (manter) setTimeout(() => { if (manter) subir(); }, 200); });
    processos.push(p);
  };
  t.after(() => { manter = false; for (const p of processos) p.filho.kill('SIGKILL'); });
  const req = async (caminho, metodo = 'GET', corpo, token) => {
    const r = await fetch('http://127.0.0.1:' + porta + caminho, { method: metodo, headers: { Connection: 'close', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    return { status: r.status, dados: await r.json() };
  };
  const derrubar = () => Number(pg('-c', `WITH a AS MATERIALIZED (SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND usename='${papel}' AND application_name='${APP}') SELECT count(*) FROM a WHERE pg_terminate_backend(pid)`));
  const conectado = () => pg('-c', `SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND usename='${papel}' AND application_name='${APP}'`) !== '0';

  subir();
  await ate(() => processos[0].pronto || processos[0].codigo !== undefined, 20000, 'primeira subida');
  assert.equal(processos[0].codigo, undefined, processos[0].erro);
  pg('-c', 'DELETE FROM w9_avaliacao.tentativa_login');
  const login = await req('/api/login', 'POST', { evento: 'demo', login: 'coord', pin: pins[2] });
  assert.equal(login.status, 200);
  const { token } = login.dados;

  // 1. Queda sem ninguém usando: o processo percebe sozinho, sai com erro e o seguinte atende com a mesma sessão.
  assert.ok(conectado()); assert.ok(derrubar() >= 1, 'conexão real encerrada');
  await ate(() => processos[0].codigo !== undefined, 5000, 'o processo deveria sair sem receber nenhum pedido');
  assert.equal(processos[0].codigo, 1);
  assert.match(processos[0].erro, /PostgreSQL perdida/);
  assert.ok(!processos[0].erro.includes(new URL(dsn).password), 'a senha não vai para o log');
  await ate(() => processos[1]?.pronto, 20000, 'segunda subida');
  assert.equal((await req('/api/planilhas', 'GET', undefined, token)).status, 200, 'a sessão continua valendo');

  // 2. Queda no meio de uma gravação: quem gravava recebe 503, nada é gravado nem repetido, e reenviar grava uma vez.
  const grupo = { nome: 'Grupo da queda', cidade: 'Cidade', regiao: '1ª RT', estado: 'RS', categoria: 'adulta', requisicao: randomBytes(16).toString('hex') };
  const gravados = () => pg('-c', "SELECT count(*) FROM w9_avaliacao.grupo WHERE nome='Grupo da queda'");
  const trava = spawn('psql', ['-X', '-qAt', '-c', 'BEGIN; LOCK TABLE w9_avaliacao.grupo IN ACCESS EXCLUSIVE MODE; SELECT 1; SELECT pg_sleep(20)'], { stdio: 'ignore' });
  t.after(() => trava.kill('SIGKILL'));
  const travada = () => pg('-c', "SELECT count(*) FROM pg_locks WHERE relation='w9_avaliacao.grupo'::regclass AND mode='AccessExclusiveLock' AND granted") !== '0';
  await ate(travada, 5000, 'trava de teste');
  const emCurso = req('/api/preparacao/grupos', 'POST', grupo, token);
  await ate(() => pg('-c', `SELECT count(*) FROM pg_stat_activity WHERE usename='${papel}' AND wait_event_type='Lock'`) !== '0', 5000, 'gravação esperando');
  assert.ok(derrubar() >= 1);
  assert.equal((await emCurso).status, 503);
  await ate(() => processos[1].codigo !== undefined, 5000, 'saída depois da queda na gravação');
  assert.equal(processos[1].codigo, 1);
  pg('-c', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(20)%' AND pid<>pg_backend_pid()`);
  await ate(() => processos[2]?.pronto, 20000, 'terceira subida');
  assert.equal(gravados(), '0', 'nada foi repetido sozinho');
  assert.equal((await req('/api/preparacao/grupos', 'POST', grupo, token)).status, 201);
  assert.equal(gravados(), '1');
  assert.equal(processos.length, 3, 'uma troca de processo por queda');
}
