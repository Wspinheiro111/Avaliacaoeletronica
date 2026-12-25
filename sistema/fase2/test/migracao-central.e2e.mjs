// P3-006-03: a migração do CHECK do central (D6) é testada de forma versionada: schema ANTIGO + migração (duas vezes)
// == instalação NOVA, e a migração muda de fato o schema antigo. PostgreSQL descartável; nunca toca o Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Migração do central (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { pg, bancoDescartavel } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const { TIPOS_FASE2 } = await import('../../fase1/src/sync-outbox.js');
  const { conferirCentral } = await import('../../fase1/src/sync-contrato-central.js');
  const driver = (await import('../../fase1/node_modules/pg/lib/index.js')).default;
  const conferir = async () => { const c = new driver.Client(); await c.connect(); try { return await conferirCentral(c); } finally { await c.end(); } };
  const arquivo = u => fileURLToPath(new URL(u, import.meta.url));
  const ANTIGO = arquivo('./fixtures/sync-central-antes-d6.sql');
  const NOVO = arquivo('../../fase1/sql/sync-central.sql');
  const MIGRACAO = arquivo('../../fase1/sql/sync-central-migracao-f2.sql');
  const assinatura = () => pg('-c', `SELECT md5(string_agg(x, '|' ORDER BY x)) || ' ' || count(*) FROM (
      SELECT 'k:' || conname || pg_get_constraintdef(oid) x FROM pg_constraint WHERE connamespace = 'w9_sync'::regnamespace
      UNION ALL SELECT 'i:' || indexdef FROM pg_indexes WHERE schemaname = 'w9_sync'
      UNION ALL SELECT 't:' || tgrelid::regclass::text || tgname::text || tgenabled::text FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'w9_sync.%'
      UNION ALL SELECT 'p:' || tablename || policyname || coalesce(qual,'') || coalesce(with_check,'') FROM pg_policies WHERE schemaname = 'w9_sync'
      UNION ALL SELECT 'c:' || table_name || column_name || data_type || coalesce(column_default,'') FROM information_schema.columns WHERE table_schema = 'w9_sync') s`);
  const checkTipo = () => pg('-c', "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'w9_sync.evento'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%provisionar_demo%'");

  test('Central antigo + migração (aplicada duas vezes) fica idêntico à instalação nova e passa a aceitar os tipos da fase 2', async () => {
    bancoDescartavel();
    assert.equal(pg('-c', "SELECT count(*) FROM pg_namespace WHERE nspname='w9_sync'"), '0', 'não reutiliza schema existente');
    try {
      pg('-f', ANTIGO);
      const antes = assinatura(), checkAntes = checkTipo();
      for (const t of TIPOS_FASE2) assert.ok(!checkAntes.includes(t), 'central antigo não conhece ' + t);
      assert.deepEqual(await conferir(), { restricoes: [], tipos: [...TIPOS_FASE2] }, 'central antigo está no contrato e só falta a migração');
      pg('-f', MIGRACAO);
      const depois1 = assinatura();
      pg('-f', MIGRACAO); // idempotência
      const depois2 = assinatura();
      for (const t of TIPOS_FASE2) assert.ok(checkTipo().includes(t), 'migrado aceita ' + t);
      assert.notEqual(antes, depois1, 'a migração altera o schema antigo');
      assert.equal(depois1, depois2, 'idempotente');
      assert.deepEqual(await conferir(), { restricoes: [], tipos: [] });
      pg('-c', 'DROP SCHEMA w9_sync CASCADE');
      pg('-f', NOVO);
      assert.equal(assinatura(), depois2, 'migrado == instalação nova (restrições, índices, gatilhos, políticas e colunas)');
    } finally { pg('-c', 'DROP SCHEMA IF EXISTS w9_sync CASCADE'); }
  });
}
