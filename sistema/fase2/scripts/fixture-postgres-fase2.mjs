// Ambiente PostgreSQL DESCARTÁVEL para a fase 2 (D1): importa o snapshot sintético da fase 1 (schema w9_avaliacao),
// cria o papel de runtime da fase 1 e aplica o schema w9_fase2 e as permissões da fase 2.
// Só roda com W9_PG_TEST_DISPOSABLE=1, PGHOST=127.0.0.1 e PGDATABASE=w9_test_* (mesmas travas da fase 1).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exportarPostgres } from '../../fase1/src/exportar-postgres.js';
import { bancoDescartavel, papelRuntime, pg } from '../../fase1/scripts/postgres-fixture.mjs';
import { criarBanco } from '../test/apoio.js';

export const SQL_FASE2 = fileURLToPath(new URL('../sql/fase2-postgres.sql', import.meta.url));
export const SQL_PERMISSOES = fileURLToPath(new URL('../sql/fase2-permissoes-runtime.sql', import.meta.url));

export function prepararPostgres({ aplicarFase2 = true } = {}) {
  bancoDescartavel();
  assert.equal(pg('-c', "SELECT count(*) FROM pg_namespace WHERE nspname IN ('w9_avaliacao','w9_fase2')"), '0', 'Schemas já existem; não serão sobrescritos');
  const segredo = randomBytes(32).toString('hex');
  const dir = mkdtempSync(join(tmpdir(), 'w9-pg-f2-'));
  const { db: origem, dir: dirOrigem } = criarBanco({}, { fecharAoFinal: false });
  const arquivo = join(dirOrigem, 'db.sqlite');
  origem.close();
  const saida = join(dir, 'snapshot.sql');
  exportarPostgres(arquivo, saida, segredo);
  pg('-f', saida);
  const papel = papelRuntime();
  papel.grants();
  if (aplicarFase2) {
    pg('-f', SQL_FASE2);
    pg('-v', 'runtime_role=' + papel.user, '-f', SQL_PERMISSOES);
  }
  return {
    segredo, papel, dsn: papel.dsn().href,
    limpar() { try { papel.close(); pg('-c', 'DROP SCHEMA IF EXISTS w9_fase2 CASCADE; DROP SCHEMA IF EXISTS w9_avaliacao CASCADE'); } finally { rmSync(dir, { recursive: true, force: true }); rmSync(dirOrigem, { recursive: true, force: true }); } },
  };
}
