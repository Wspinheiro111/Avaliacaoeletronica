// Apoio da segunda instância PostgreSQL do teste de recuperação (restauracao.e2e.mjs). Auditoria geral P3-E19-05.
import { createServer } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';

// Porta TCP livre em 127.0.0.1, obtida do sistema (bind na porta 0), em vez de um número sorteado sem conferência.
export async function portaLivre() {
  const srv = createServer();
  await new Promise((ok, erro) => { srv.once('error', erro); srv.listen(0, '127.0.0.1', ok); });
  const { port } = srv.address(); await new Promise(ok => srv.close(ok));
  return String(port);
}
// Erro de diagnóstico de initdb/pg_ctl/psql: comando, status, sinal, stderr, stdout e as últimas 40 linhas do log do servidor.
export function falhaInstancia(cmd, args, e, log) {
  const trecho = log && existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(-40).join('\n') : '(log do servidor ainda não existe)';
  const texto = v => String(v ?? '').trim() || '(vazio)';
  return new Error(`segunda instância PostgreSQL: ${cmd} ${args.join(' ')} falhou (status ${e?.status ?? '?'}, sinal ${e?.signal ?? 'nenhum'})\n`
    + `stderr: ${texto(e?.stderr)}\nstdout: ${texto(e?.stdout)}\nlog do servidor (últimas 40 linhas):\n${trecho}`, { cause: e });
}
