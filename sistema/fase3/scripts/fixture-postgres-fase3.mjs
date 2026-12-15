// Ambiente PostgreSQL DESCARTÁVEL para a fase 3: o da fase 2 (snapshot sintético da fase 1 + w9_fase2) mais o schema
// w9_fase3 e as permissões da fase 3. Só roda com W9_PG_TEST_DISPOSABLE=1, PGHOST=127.0.0.1 e PGDATABASE=w9_test_*.
import { fileURLToPath } from 'node:url';
import { prepararPostgres as prepararFase2 } from '../../fase2/scripts/fixture-postgres-fase2.mjs';
import { pg } from '../../fase1/scripts/postgres-fixture.mjs';

export const SQL_FASE3 = fileURLToPath(new URL('../sql/fase3-postgres.sql', import.meta.url));
export const SQL_FASE3_V2 = fileURLToPath(new URL('../sql/fase3-postgres-v2.sql', import.meta.url));
export const SQL_PERMISSOES = fileURLToPath(new URL('../sql/fase3-permissoes-runtime.sql', import.meta.url));
export const SQL_REVERTER = fileURLToPath(new URL('../sql/fase3-postgres-reverter.sql', import.meta.url));

export function prepararPostgres({ aplicarFase3 = true } = {}) {
  const amb = prepararFase2();
  try {
    if (aplicarFase3) {
      pg('-f', SQL_FASE3);
      pg('-f', SQL_FASE3_V2);
      pg('-v', 'runtime_role=' + amb.papel.user, '-f', SQL_PERMISSOES);
    }
  } catch (e) { amb.limpar(); throw e; }
  const limparF2 = amb.limpar;
  return { ...amb, limpar() { try { pg('-c', 'DROP SCHEMA IF EXISTS w9_fase3 CASCADE'); } finally { limparF2(); } } };
}
