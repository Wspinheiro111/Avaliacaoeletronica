// P2-007-02: recuperação do deploy quando a migração v1 -> v2 é interrompida entre a criação do schema v2 e a concessão
// das permissões ao runtime. Roda o importar.sh REAL contra um PostgreSQL descartável (banco renomeado para w9_demo_*,
// como o script exige), simulando a interrupção com os mesmos arquivos SQL. Nenhum registro existente é tocado.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.env.W9_PG_TEST_DISPOSABLE !== '1') {
  test('Recuperação do importar.sh (ignorado: exige banco descartável)', { skip: 'defina W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*' }, () => {});
} else {
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase2.mjs');
  const { pg } = await import('../../fase1/scripts/postgres-fixture.mjs');
  const arq = u => fileURLToPath(new URL(u, import.meta.url));
  const RAIZ = arq('../../..'), SCRIPT = arq('../deploy/importar.sh');
  const amb = prepararPostgres({ aplicarFase2: false });
  const nomeTeste = process.env.PGDATABASE, nomeDemo = 'w9_demo_' + nomeTeste.slice('w9_test_'.length);
  const dir = mkdtempSync(join(tmpdir(), 'w9-importar-'));
  const adminPostgres = sql => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-c', sql], { encoding: 'utf8' }).trim();
  const demo = (...args) => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', nomeDemo, ...args], { encoding: 'utf8' }).trim();
  const importar = () => execFileSync('sh', [SCRIPT], { encoding: 'utf8', env: { ...process.env, W9_DADOS: dir, W9_SRC: RAIZ, PGDATABASE: nomeDemo, PGUSER: process.env.PGUSER } }).trim();
  const tem = (rel, priv) => demo('-c', `SELECT has_table_privilege('w9_runtime','w9_fase2.${rel}','${priv}')`) === 't';
  const usa = seq => demo('-c', `SELECT has_sequence_privilege('w9_runtime','w9_fase2.${seq}','USAGE')`) === 't';
  const completo = () => tem('f2_reabertura', 'SELECT') && tem('f2_reabertura', 'INSERT') && tem('f2_ficha_versao', 'SELECT') && tem('f2_ficha_versao', 'INSERT') && usa('f2_reabertura_seq_seq') && usa('f2_ficha_versao_seq_seq');

  after(() => {
    try { demo('-c', 'DROP OWNED BY w9_runtime'); } catch { /* sem objetos */ }
    try { adminPostgres(`ALTER DATABASE ${nomeDemo} RENAME TO ${nomeTeste}`); } catch { /* já voltou */ }
    try { adminPostgres('DROP ROLE IF EXISTS w9_runtime'); } catch { /* papel em uso */ }
    amb.limpar();
    rmSync(dir, { recursive: true, force: true });
  });

  test('importar.sh recupera a migração interrompida antes das permissões e não altera os dados', () => {
    // Banco no estado v1 (antes da D3), com o runtime v1 e um registro de configuração para provar que nada é tocado.
    pg('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    adminPostgres("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='w9_runtime') THEN CREATE ROLE w9_runtime LOGIN; END IF; END $$");
    adminPostgres(`ALTER DATABASE ${nomeTeste} RENAME TO ${nomeDemo}`);
    writeFileSync(join(dir, 'preparado'), 'x'); writeFileSync(join(dir, 'importado'), 'x'); writeFileSync(join(dir, 'admin.pw'), process.env.PGPASSWORD ?? 'x');
    demo('-c', "GRANT USAGE ON SCHEMA w9_fase2 TO w9_runtime; GRANT SELECT, INSERT ON w9_fase2.f2_config_evento, w9_fase2.f2_revisao_acao, w9_fase2.f2_liberacao, w9_fase2.f2_tablado TO w9_runtime");
    const antes = demo('-c', "SELECT (SELECT count(*) FROM w9_fase2.f2_config_evento)||'/'||(SELECT count(*) FROM w9_fase2.f2_revisao_acao)||'/'||(SELECT count(*) FROM w9_avaliacao.planilha)");

    // Interrupção: a migração (uma transação) conclui, mas o processo cai antes da concessão das permissões.
    demo('-f', arq('../sql/fase2-postgres-migracao-v1-v2.sql'));
    assert.equal(demo('-c', "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_fase2' AND c.relname IN ('f2_reabertura','f2_ficha_versao')"), '2');
    assert.equal(completo(), false, 'estado interrompido: tabelas v2 sem permissão para o runtime');

    // Reinício: o script percebe que as permissões faltam e as reaplica, sem refazer a migração (que falharia).
    const saida = importar();
    assert.match(saida, /permissões reaplicadas/);
    assert.doesNotMatch(saida, /migrado/);
    assert.equal(completo(), true);
    assert.equal(demo('-c', "SELECT (SELECT count(*) FROM w9_fase2.f2_config_evento)||'/'||(SELECT count(*) FROM w9_fase2.f2_revisao_acao)||'/'||(SELECT count(*) FROM w9_avaliacao.planilha)"), antes, 'dados intactos');
    assert.ok(tem('f2_config_evento', 'INSERT') && !tem('f2_config_evento', 'UPDATE') && !tem('f2_reabertura', 'UPDATE') && !tem('f2_reabertura', 'DELETE'), 'sem UPDATE/DELETE para o runtime');

    // Segunda execução: tudo completo, nada a fazer.
    assert.match(importar(), /nada a fazer/);
  });

  test('importar.sh ainda migra e concede quando o banco está no v1 puro, e recusa o estado parcial de tabelas', () => {
    demo('-c', 'DROP SCHEMA w9_fase2 CASCADE');
    demo('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    demo('-c', "GRANT USAGE ON SCHEMA w9_fase2 TO w9_runtime; GRANT SELECT, INSERT ON w9_fase2.f2_config_evento, w9_fase2.f2_revisao_acao, w9_fase2.f2_liberacao, w9_fase2.f2_tablado TO w9_runtime");
    assert.match(importar(), /migrado e permissões reaplicadas/);
    assert.equal(completo(), true);
    // Estado parcial de tabelas (não é produzido pela migração transacional): o script recusa em vez de adivinhar.
    demo('-c', 'DROP TABLE w9_fase2.f2_ficha_versao');
    assert.throws(() => importar(), e => /estado parcial/.test(e.stderr?.toString() ?? ''));
  });
}
