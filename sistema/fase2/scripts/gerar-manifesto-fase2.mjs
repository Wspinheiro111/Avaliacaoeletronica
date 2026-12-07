// Gera sql/schema-fase2-postgres-v2.json a partir do schema aplicado em PostgreSQL 16 DESCARTÁVEL.
// Uso: PGHOST=127.0.0.1 PGDATABASE=w9_test_x W9_PG_TEST_DISPOSABLE=1 node scripts/gerar-manifesto-fase2.mjs [--gravar]
import { writeFileSync } from 'node:fs';
import { openPostgres } from '../../fase1/src/postgres-db.js';
import { prepararPostgres } from './fixture-postgres-fase2.mjs';
import { medirSchemaFase2 } from '../src/esquema-pg.js';

const amb = prepararPostgres();
let db;
try {
  db = openPostgres(amb.dsn);
  const major = Math.floor(Number(db.prepare("SELECT current_setting('server_version_num') AS v").get().v) / 10000);
  const saida = { schema: 2, postgresql: { [major]: medirSchemaFase2(db) } };
  const texto = JSON.stringify(saida, null, 2) + '\n';
  if (process.argv.includes('--gravar')) writeFileSync(new URL('../sql/schema-fase2-postgres-v2.json', import.meta.url), texto);
  else process.stdout.write(texto);
} finally { db?.close(); amb.limpar(); }
