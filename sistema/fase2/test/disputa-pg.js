// Apoio dos testes de disputa no PostgreSQL: o teste segura e solta os bloqueios quando manda e confirma no próprio banco que o
// outro lado já está esperando. Nenhuma ordem de chegada depende de espera fixa.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as esperar } from 'node:timers/promises';

// Repete a consulta até ela valer; se o prazo acabar, o teste falha dizendo o que faltou.
export async function ate(cond, prazoMs, motivo) {
  for (const fim = performance.now() + prazoMs; performance.now() < fim; await esperar(10)) { const v = await cond(); if (v) return v; }
  assert.fail('prazo esgotado: ' + motivo);
}

// Espera a resposta só até o limite: passou dele, o teste falha dizendo o quê, em vez de ficar parado até o tempo máximo do teste.
export function noMaximo(resposta, limiteMs, motivo) {
  let prazo;
  const passou = new Promise((_, falha) => { prazo = setTimeout(() => falha(new assert.AssertionError({ message: `${motivo}: passou de ${limiteMs} ms` })), limiteMs); });
  return Promise.race([resposta, passou]).finally(() => clearTimeout(prazo));
}

// O programa de verdade num processo separado, na porta que o sistema der. Devolve o endereço quando já atende; sai no fim do teste.
export async function servidorSeparado(t, { entrada, dsn, segredo, env = {} }) {
  const p = spawn(process.execPath, [entrada], { env: { PATH: process.env.PATH, W9_DB_BACKEND: 'postgresql', W9_PG_DEMO: '1', W9_DATABASE_URL: dsn, W9_SIGNING_KEY: segredo, W9_HOST: '127.0.0.1', PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => p.kill('SIGKILL')); let saida = '', erro = '';
  p.stdout.setEncoding('utf8').on('data', d => { saida += d; }); p.stderr.setEncoding('utf8').on('data', d => { erro += d; });
  return ate(() => { assert.equal(p.exitCode, null, 'o servidor saiu na subida: ' + erro); return saida.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0]; }, 20000, 'subida do servidor');
}

// Sessão psql que fica aberta até o teste fechar. executar() só devolve depois que o servidor respondeu (cada envio termina numa
// marca), então o bloqueio pedido está mesmo na mão da sessão. enviar() não espera: é para o comando que vai ficar bloqueado.
export function sessaoPsql({ args = [], env = process.env } = {}) {
  const p = spawn('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const marcas = new Map(); let saida = '', erro = '', n = 0;
  p.stdout.setEncoding('utf8').on('data', d => { saida += d; for (const [m, ok] of marcas) if (saida.includes(m)) { marcas.delete(m); ok(); } });
  p.stderr.setEncoding('utf8').on('data', d => { erro += d; });
  p.stdin.on('error', () => {}); // sessão já encerrada: quem conta é o código de saída, em fim
  const fim = new Promise((resolve, reject) => { p.once('error', reject); p.once('close', codigo => resolve({ codigo, saida, erro })); });
  const enviar = sql => { p.stdin.write(sql + '\n'); };
  return {
    fim, enviar,
    async executar(sql) {
      const marca = `marca-${++n}-${p.pid}`, chegou = new Promise(ok => marcas.set(marca, ok));
      enviar(`${sql}\n\\echo ${marca}`);
      await Promise.race([chegou, fim.then(r => { throw new Error(`psql encerrou antes de responder (código ${r.codigo}): ${r.erro}`); })]);
    },
    fechar() { p.stdin.end(); return fim; },
    matar() { p.kill('SIGKILL'); return fim; },
  };
}
