// Cria UM segundo coordenador SINTÉTICO na demonstração (PostgreSQL do projeto Docker), para exercitar a autorização dupla
// do sorteio (desfazer/trocar/reiniciar exigem outro coordenador). Só roda em banco w9_demo_*.
// Uso: node criar-coordenador-extra.mjs DIRETORIO_DE_DADOS PORTA_PG [LOGIN]
// Idempotente: se o login já existe, não muda nada. Grava o PIN em $DADOS/credenciais-sinteticas.json (0600) e o imprime
// UMA vez no log (conta sintética de demonstração; mesmo padrão usado para o PIN do `coord`).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { passwordHash } from '../../../fase1/src/fase1-db.js';
const pg = createRequire(new URL('../../../fase1/package.json', import.meta.url))('pg');

const [dir, porta, login = 'coord2'] = process.argv.slice(2);
if (!dir || !/^\d{4,5}$/.test(porta ?? '') || !/^[a-z0-9]{3,20}$/.test(login)) { console.error('Uso: node criar-coordenador-extra.mjs DIRETORIO PORTA_PG [LOGIN]'); process.exit(2); }
const BANCO = process.env.PGDATABASE ?? 'w9_demo_sistema';
if (!/^w9_demo_/.test(BANCO)) { console.error('Só em banco w9_demo_*'); process.exit(2); }
const senha = readFileSync(join(dir, 'admin.pw'), 'utf8').trim();
const c = new pg.Client({ host: process.env.PGHOST ?? '127.0.0.1', port: Number(porta), user: process.env.PGUSER ?? 'w9_admin', database: BANCO, password: senha });
await c.connect();
try {
  await c.query('BEGIN');
  const base = (await c.query(`SELECT evento_id FROM w9_avaliacao.usuario WHERE login='coord' AND perfil='coordenador'`)).rows;
  if (base.length !== 1) throw new Error('coordenador base não encontrado');
  const existe = (await c.query(`SELECT 1 FROM w9_avaliacao.usuario WHERE evento_id=$1 AND login=$2`, [base[0].evento_id, login])).rowCount;
  const arq = join(dir, 'credenciais-sinteticas.json');
  const cred = JSON.parse(readFileSync(arq, 'utf8'));
  if (existe) { const x = cred.contas.find((k) => k.login === login); console.log(`Conta ${login} já existe.` + (x ? ` PIN: ${x.pin}` : ' PIN não registrado (não alterado).')); await c.query('ROLLBACK'); }
  else {
    const usados = new Set(cred.contas.map((k) => k.pin)); let pin; do { pin = String(randomInt(100000, 1000000)); } while (usados.has(pin));
    await c.query(`INSERT INTO w9_avaliacao.usuario(id,evento_id,nome,login,hash,perfil,quesito) VALUES($1,$2,$3,$4,$5,'coordenador',NULL)`,
      [randomUUID(), base[0].evento_id, 'Segundo coordenador (demonstração)', login, passwordHash(pin)]);
    cred.contas.push({ login, pin }); writeFileSync(arq, JSON.stringify(cred, null, 2) + '\n', { mode: 0o600 });
    await c.query('COMMIT'); console.log(`Conta ${login} criada (coordenador, evento ${base[0].evento_id}). PIN: ${pin}`);
  }
} catch (e) { try { await c.query('ROLLBACK'); } catch {} console.error('Falha:', e.message); process.exitCode = 1; } finally { await c.end(); }
