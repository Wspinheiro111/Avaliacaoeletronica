// Apoio da segunda instância PostgreSQL do teste de recuperação (restauracao.e2e.mjs). Auditoria geral P3-E19-05.
//
// Rodada 2 (reauditoria de 9e14e2b): a porta livre do sistema ainda pode ser tomada entre a consulta e o "pg_ctl start".
// Essa janela não tem como ser fechada por fora do servidor, então a inicialização tenta de novo, com outra porta, até
// `tentativas` vezes, mas SÓ quando o log do servidor mostra colisão de porta; qualquer outra falha para na hora com o
// diagnóstico completo. Os papéis são carregados com ON_ERROR_STOP e numa transação, e depois conferidos contra a
// instância de origem: erro de SQL não passa mais em silêncio pelo código de saída 0 do psql.
import { createServer } from 'node:net';
import { existsSync, readFileSync, appendFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

// Colisão de porta no log do PostgreSQL (mensagens em inglês com --locale=C).
export const COLISAO_PORTA = /could not bind IPv[46] address .*Address already in use|could not create any TCP\/IP sockets|lock file "[^"]*\.s\.PGSQL\.\d+\.lock" already exists/;

// Rodada 3 (auditoria final de 08dbcdd): a causa de cada falha é decidida só pelo trecho do log escrito NA tentativa
// atual (a partir do tamanho do log antes do pg_ctl start, que grava em modo de acréscimo). O log inteiro continua no
// diagnóstico, mas uma colisão de uma tentativa anterior não faz repetir uma falha de outra natureza.
export const trechoDaTentativa = (log, desde) => existsSync(log) ? readFileSync(log).subarray(desde).toString('utf8') : '';
export const colisaoNaTentativa = (log, desde) => COLISAO_PORTA.test(trechoDaTentativa(log, desde));

// Texto do pg_dumpall -r pronto para a instância nova: tira só o CREATE ROLE do superusuário de bootstrap (já existe
// no initdb e, com ON_ERROR_STOP, abortaria a carga); o ALTER ROLE dele continua.
export function papeisParaNovaInstancia(dump, su) {
  const nome = su.replaceAll('"', '""');
  return dump.split('\n').filter(l => l !== `CREATE ROLE ${su};` && l !== `CREATE ROLE "${nome}";`).join('\n');
}

const listarPapeis = (porta, su, extra = []) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', ...(porta ? ['-p', porta] : []), '-U', su, '-d', 'postgres',
  '-c', "SELECT rolname FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1", ...extra], { encoding: 'utf8' }).split('\n').filter(Boolean);

// Sobe uma instância PostgreSQL 16 descartável e copia os papéis da instância de teste. Devolve { porta, pgenv, dir, tentativas }.
// opcoes.porta: função que dá a próxima porta (padrão portaLivre); opcoes.papeis: SQL dos papéis (padrão pg_dumpall -r).
// opcoes.diagnostico: recebe cada mensagem de falha (t.diagnostic no teste). A limpeza fica com quem chama, via t.after.
export async function iniciarSegundaInstancia(t, { tentativas = 3, porta: proximaPorta = portaLivre, papeis, diagnostico = m => t.diagnostic(m) } = {}) {
  const bin = [process.env.W9_PG_BIN, '/usr/lib/postgresql/16/bin'].find(d => d && existsSync(join(d, 'initdb')));
  if (!bin) return { motivo: 'initdb do PostgreSQL 16 indisponível (defina W9_PG_BIN)' };
  const raiz = process.getuid?.() === 0, su = process.env.PGUSER || 'postgres';
  const dir = mkdtempSync(join(tmpdir(), 'w9-inst2-')); if (raiz) execFileSync('chown', ['postgres', dir]);
  const data = join(dir, 'data'), log = join(dir, 'log');
  const bruto = (cmd, args) => execFileSync(raiz ? 'runuser' : join(bin, cmd), raiz ? ['-u', 'postgres', '--', join(bin, cmd), ...args] : args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const falhar = (cmd, args, e) => { const erro = falhaInstancia(cmd, args, e, log); diagnostico(erro.message); return erro; };
  const como = (cmd, args) => { try { return bruto(cmd, args); } catch (e) { throw falhar(cmd, args, e); } };
  let iniciada = false;
  t.after(() => { if (iniciada) { try { bruto('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* já parada */ } } rmSync(dir, { recursive: true, force: true }); });
  como('initdb', ['-D', data, '-U', su, '--auth=trust', '-E', 'UTF8', '--locale=C']);

  let porta, usadas = 0;
  for (;;) {
    porta = await proximaPorta(); usadas++;
    const desde = existsSync(log) ? statSync(log).size : 0;
    const args = ['-D', data, '-l', log, '-w', '-t', '60', '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir}`, 'start'];
    try { bruto('pg_ctl', args); iniciada = true; break; }
    catch (e) {
      const colisao = colisaoNaTentativa(log, desde);
      const erro = falhar('pg_ctl', args, e);
      try { bruto('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* não subiu */ }
      if (!colisao || usadas >= tentativas) throw Object.assign(erro, { tentativas: usadas, colisao });
      appendFileSync(log, `\n--- tentativa ${usadas} falhou por colisão na porta ${porta}; nova tentativa com outra porta ---\n`);
    }
  }

  // Os mesmos papéis da instância de teste (sem senhas; a segunda instância usa trust só em 127.0.0.1).
  const sql = papeisParaNovaInstancia(papeis ?? execFileSync('pg_dumpall', ['-r', '--no-role-passwords'], { encoding: 'utf8' }), su);
  const psqlArgs = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-h', '127.0.0.1', '-p', porta, '-U', su, '-d', 'postgres'];
  const p = spawnSync('psql', psqlArgs, { input: sql, encoding: 'utf8' });
  if (p.status !== 0 || p.error) throw falhar('psql', [...psqlArgs, '(papéis)'], { status: p.status, signal: p.signal, stderr: p.stderr || p.error?.message, stdout: p.stdout });
  if (papeis === undefined) {
    const origem = listarPapeis(null, su), copia = listarPapeis(porta, su);
    if (origem.join() !== copia.join()) throw falhar('psql', ['(conferência dos papéis)'], { status: 'divergente', stderr: `origem: ${origem.join(', ')}\ncópia: ${copia.join(', ')}` });
  }
  return { porta, dir, tentativas: usadas, pgenv: { PGHOST: '127.0.0.1', PGPORT: porta, PGUSER: su, PGPASSWORD: '' } };
}
