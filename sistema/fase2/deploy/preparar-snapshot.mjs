// Prepara, UMA vez, o material do banco PostgreSQL de demonstração sintética do sistema integrado (fase 1 + fase 2).
// Gera as senhas e a chave de assinatura aqui mesmo, no servidor, com permissão 0600 no volume privado.
// Nada é impresso: nem senha, nem chave, nem PIN. Idempotente: se já existe `preparado`, não faz nada.
// Uso: node preparar-snapshot.mjs DIRETORIO_DE_DADOS PORTA_PG PORTA_APP
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, seedDemo } from '../../fase1/src/fase1-db.js';
import { exportarPostgres } from '../../fase1/src/exportar-postgres.js';
import { catalogoSintetico } from '../../fase1/scripts/catalogo-sintetico.mjs';

const [dir, portaPg, portaApp] = process.argv.slice(2);
if (!dir || !/^\d{4,5}$/.test(portaPg ?? '') || !/^\d{4,5}$/.test(portaApp ?? '')) { console.error('Uso: node preparar-snapshot.mjs DIRETORIO PORTA_PG PORTA_APP'); process.exit(2); }
if (existsSync(join(dir, 'preparado'))) { console.log('Material já preparado; nada a fazer.'); process.exit(0); }
mkdirSync(dir, { recursive: true, mode: 0o700 });
const escrever = (nome, dados) => writeFileSync(join(dir, nome), dados, { flag: 'w', mode: 0o600 });
const tmp = mkdtempSync(join(tmpdir(), 'w9-prep-'));
let db;
try {
  const segredo = randomBytes(32).toString('hex'), senhaAdmin = randomBytes(32).toString('hex'), senhaRuntime = randomBytes(32).toString('hex');
  const pins = []; while (pins.length < 9) { const p = String(randomInt(100000, 1000000)); if (!pins.includes(p)) pins.push(p); }
  const logins = ['a1', 'a2', 'coord', 'h1', 'i1', 'musica', 'entrada', 'saida', 'indumentaria'];
  const sqlite = join(tmp, 'origem.sqlite');
  db = openDb(sqlite); seedDemo(db, catalogoSintetico(), pins); db.close(); db = null;
  exportarPostgres(sqlite, join(dir, 'snapshot.sql'), segredo);
  escrever('admin.pw', senhaAdmin + '\n');
  escrever('runtime.pw', senhaRuntime + '\n');
  escrever('runtime.env', [
    'W9_DB_BACKEND=postgresql', 'W9_PG_DEMO=1',
    'W9_DATABASE_URL=postgresql://w9_runtime:' + senhaRuntime + '@127.0.0.1:' + portaPg + '/w9_demo_sistema',
    'W9_SIGNING_KEY=' + segredo, 'W9_HOST=127.0.0.1', 'PORT=' + portaApp, ''].join('\n'));
  escrever('credenciais-sinteticas.json', JSON.stringify({ evento: 'demo', contas: logins.map((login, i) => ({ login, pin: pins[i] })) }, null, 2) + '\n');
  escrever('preparado', new Date().toISOString() + '\n');
  console.log('Material sintético preparado em volume privado (' + logins.length + ' contas). Segredos não exibidos.');
} catch (e) {
  console.error('Falha ao preparar:', e.code ?? e.name); // sem mensagem: pode conter trechos de SQL ou segredos
  for (const n of ['snapshot.sql', 'admin.pw', 'runtime.pw', 'runtime.env', 'credenciais-sinteticas.json']) try { rmSync(join(dir, n), { force: true }); } catch { /* melhor esforço */ }
  process.exit(1);
} finally { try { db?.close(); } catch { /* já fechado */ } rmSync(tmp, { recursive: true, force: true }); }
