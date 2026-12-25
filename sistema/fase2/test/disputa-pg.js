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
