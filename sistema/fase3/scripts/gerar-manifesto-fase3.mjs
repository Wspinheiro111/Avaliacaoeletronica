// Gera sql/schema-fase3-postgres-v2.json a partir do schema aplicado em PostgreSQL 16 DESCARTÁVEL (medido pelo papel de runtime).
// Uso: PGHOST=127.0.0.1 PGDATABASE=w9_test_x W9_PG_TEST_DISPOSABLE=1 node scripts/gerar-manifesto-fase3.mjs [--gravar]
import { writeFileSync } from 'node:fs';
import { openPostgres } from '../../fase1/src/postgres-db.js';
import { prepararPostgres } from './fixture-postgres-fase3.mjs';
import { CONSULTAS } from '../src/esquema-pg.js';
import { createHash } from 'node:crypto';

const amb = prepararPostgres();
let db;
try {
  db = openPostgres(amb.dsn);
  const major = Math.floor(Number(db.prepare("SELECT current_setting('server_version_num') AS v").get().v) / 10000);
  const medido = Object.fromEntries(Object.entries(CONSULTAS).map(([k, sql]) => [k, createHash('sha256').update(JSON.stringify(db.prepare(sql).all())).digest('hex')]));
  const texto = JSON.stringify({ schema: 2, postgresql: { [major]: medido } }, null, 2) + '\n';
  if (process.argv.includes('--gravar')) writeFileSync(new URL('../sql/schema-fase3-postgres-v2.json', import.meta.url), texto);
  else process.stdout.write(texto);
} finally { db?.close(); amb.limpar(); }
