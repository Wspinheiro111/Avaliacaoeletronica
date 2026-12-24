// P2-007-02 e auditoria da23173 (v3): recuperação do deploy quando a migração do schema w9_fase2 é interrompida entre a
// criação das tabelas e a concessão das permissões ao runtime, com backup feito antes de mudar o banco. Roda o importar.sh REAL contra um PostgreSQL descartável (banco renomeado para w9_demo_*,
// como o script exige), simulando a interrupção com os mesmos arquivos SQL. Nenhum registro existente é tocado.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, existsSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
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
  const importar = (extra = {}) => execFileSync('sh', [SCRIPT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extra, W9_DADOS: dir, W9_SRC: RAIZ, PGDATABASE: nomeDemo, PGUSER: process.env.PGUSER } }).trim();
  const tem = (rel, priv) => demo('-c', `SELECT has_table_privilege('w9_runtime','w9_fase2.${rel}','${priv}')`) === 't';
  const usa = seq => demo('-c', `SELECT has_sequence_privilege('w9_runtime','w9_fase2.${seq}','USAGE')`) === 't';
  const completo = () => ['f2_reabertura', 'f2_ficha_versao', 'f2_tpo_decisao'].every(x => tem(x, 'SELECT') && tem(x, 'INSERT') && usa(x + '_seq_seq'));
  const backups = () => existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')) : [];
  const temV3 = () => demo('-c', "SELECT to_regclass('w9_fase2.f2_tpo_decisao') IS NOT NULL") === 't';
  const contar = () => demo('-c', "SELECT (SELECT count(*) FROM w9_fase2.f2_config_evento)||'/'||(SELECT count(*) FROM w9_fase2.f2_revisao_acao)||'/'||(SELECT count(*) FROM w9_avaliacao.planilha)");
  const permissoesV1 = "GRANT USAGE ON SCHEMA w9_fase2 TO w9_runtime; GRANT SELECT, INSERT ON w9_fase2.f2_config_evento, w9_fase2.f2_revisao_acao, w9_fase2.f2_liberacao, w9_fase2.f2_tablado TO w9_runtime";

  after(() => {
    try { demo('-c', 'DROP OWNED BY w9_runtime'); } catch { /* sem objetos */ }
    try { adminPostgres(`ALTER DATABASE ${nomeDemo} RENAME TO ${nomeTeste}`); } catch { /* já voltou */ }
    try { adminPostgres('DROP ROLE IF EXISTS w9_runtime'); } catch { /* papel em uso */ }
    amb.limpar();
    rmSync(dir, { recursive: true, force: true });
  });

  test('importar.sh recupera a migração v2 -> v3 interrompida antes das permissões e não altera os dados', () => {
    // Banco no estado v1 (antes da D3), com o runtime v1 e um registro de configuração para provar que nada é tocado.
    pg('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    adminPostgres("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='w9_runtime') THEN CREATE ROLE w9_runtime LOGIN; END IF; END $$");
    adminPostgres(`ALTER DATABASE ${nomeTeste} RENAME TO ${nomeDemo}`);
    writeFileSync(join(dir, 'preparado'), 'x'); writeFileSync(join(dir, 'importado'), 'x'); writeFileSync(join(dir, 'admin.pw'), process.env.PGPASSWORD ?? 'x');
    writeFileSync(join(dir, 'runtime.env'), 'PORT=1\n'); // porta do app; na 1 ninguém escuta: app parado
    demo('-c', permissoesV1);
    const antes = contar();

    // Interrupção: as migrações (uma transação cada) concluem, mas o processo cai antes da concessão das permissões.
    demo('-f', arq('../sql/fase2-postgres-migracao-v1-v2.sql'));
    demo('-f', arq('../sql/fase2-postgres-migracao-v2-v3.sql'));
    assert.equal(completo(), false, 'estado interrompido: tabelas novas sem permissão para o runtime');

    // Reinício: o script percebe que as permissões faltam e as reaplica, sem refazer a migração (que falharia).
    const saida = importar();
    assert.match(saida, /permissões reaplicadas/);
    assert.doesNotMatch(saida, /migrado/);
    assert.equal(completo(), true);
    assert.equal(contar(), antes, 'dados intactos');
    assert.deepEqual(backups(), [], 'sem mudança de schema não há backup');
    for (const x of ['f2_reabertura', 'f2_tpo_decisao']) assert.ok(!tem(x, 'UPDATE') && !tem(x, 'DELETE') && !tem(x, 'TRUNCATE'), 'sem UPDATE/DELETE para o runtime: ' + x);
    assert.ok(tem('f2_config_evento', 'INSERT') && !tem('f2_config_evento', 'UPDATE'));

    // Segunda execução: tudo completo, nada a fazer.
    assert.match(importar(), /nada a fazer/);
  });

  test('importar.sh leva ao v3 o banco v2 da demonstração publicada: só com o app parado, backup conferido ANTES, migração, permissões e marcador', async () => {
    demo('-c', 'DROP SCHEMA w9_fase2 CASCADE');
    demo('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    demo('-f', arq('../sql/fase2-postgres-migracao-v1-v2.sql'));
    demo('-c', permissoesV1);
    // Reauditoria do PR 24: com o runtime conectado, o que fosse gravado entre o backup e a migração ficaria fora do backup.
    // O script recusa antes de fazer o backup e antes de mudar o schema; sem a conexão, segue.
    demo('-c', "ALTER ROLE w9_runtime LOGIN PASSWORD 'so_teste'");
    const conectados = () => Number(adminPostgres(`SELECT count(*) FROM pg_stat_activity WHERE datname='${nomeDemo}' AND usename='w9_runtime'`));
    const esperarConexoes = async n => { for (let i = 0; i < 100 && conectados() !== n; i++) await new Promise(r => setTimeout(r, 100)); assert.equal(conectados(), n); };
    const app = spawn('psql', ['-X', '-q', '-d', nomeDemo], { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, PGUSER: 'w9_runtime', PGPASSWORD: 'so_teste' } });
    try {
      await esperarConexoes(1);
      assert.throws(() => importar(), e => e.status === 1 && /O sistema está no ar \(1 conexão/.test(e.stderr?.toString() ?? '') && /schema não foi mudado/.test(e.stderr.toString()));
      assert.equal(temV3(), false, 'schema como estava'); assert.deepEqual(backups(), [], 'nenhum backup de um banco em uso');
    } finally { app.stdin.end(); }
    await esperarConexoes(0);
    // Rodada 3: sem uso por 10 s o app fecha a conexão com o banco e continua no ar. Sem nenhuma conexão, a porta dele basta para recusar;
    // e sem saber a porta o script não supõe que está parado.
    const web = createServer(); await new Promise(ok => web.listen(0, '127.0.0.1', ok));
    try {
      for (const [env, motivo] of [[`PORT=${web.address().port}\n`, new RegExp(`O sistema está no ar \\(app escutando na porta ${web.address().port}\\)`)], ['W9_HOST=127.0.0.1\n', /não deu para confirmar que está parado/]]) {
        writeFileSync(join(dir, 'runtime.env'), env); assert.equal(conectados(), 0);
        assert.throws(() => importar(), e => e.status === 1 && motivo.test(e.stderr?.toString() ?? '') && /schema não foi mudado/.test(e.stderr.toString()));
        assert.equal(temV3(), false, 'schema como estava'); assert.deepEqual(backups(), [], 'nenhum backup de um banco em uso');
      }
    } finally { await new Promise(ok => web.close(ok)); writeFileSync(join(dir, 'runtime.env'), 'PORT=1\n'); }
    // Sem backup não há migração: pg_dump falhando encerra o script com o banco como estava.
    const bin = mkdtempSync(join(tmpdir(), 'w9-bin-'));
    try {
      writeFileSync(join(bin, 'pg_dump'), '#!/bin/sh\necho "pg_dump interrompido (teste)" >&2\nexit 1\n'); chmodSync(join(bin, 'pg_dump'), 0o755);
      assert.throws(() => importar({ PATH: bin + ':' + process.env.PATH }), e => /interrompido/.test(e.stderr?.toString() ?? ''));
      assert.equal(temV3(), false, 'nada muda sem backup');
    } finally { rmSync(bin, { recursive: true, force: true }); }
    const saida = importar();
    assert.match(saida, /Backup feito antes de mudar o banco/); assert.match(saida, /migrado e permissões reaplicadas/);
    assert.equal(completo(), true); assert.ok(existsSync(join(dir, 'schema-fase2-v3')));
    const feitos = backups();
    assert.equal(feitos.filter(n => statSync(join(dir, 'backups', n)).size > 0).length, 1);
    for (const n of feitos) assert.equal(statSync(join(dir, 'backups', n)).mode & 0o777, 0o600, 'backup só para o dono');
    const bom = feitos.find(n => statSync(join(dir, 'backups', n)).size > 0);
    const indice = execFileSync('pg_restore', ['-l', join(dir, 'backups', bom)], { encoding: 'utf8' });
    assert.ok(indice.includes('f2_reabertura') && !indice.includes('f2_tpo_decisao'), 'o backup é do banco ANTES da v3');
    assert.match(importar(), /nada a fazer/); assert.equal(backups().length, feitos.length);
  });

  test('importar.sh ainda migra e concede quando o banco está no v1 puro, e recusa o estado parcial de tabelas', () => {
    demo('-c', 'DROP SCHEMA w9_fase2 CASCADE');
    demo('-f', arq('./fixtures/fase2-postgres-v1.sql'));
    demo('-c', permissoesV1);
    assert.match(importar(), /migrado e permissões reaplicadas/);
    assert.equal(completo(), true);
    // Estado parcial de tabelas (não é produzido pelas migrações transacionais): o script recusa em vez de adivinhar.
    demo('-c', 'DROP TABLE w9_fase2.f2_ficha_versao');
    assert.throws(() => importar(), e => /estado parcial/.test(e.stderr?.toString() ?? ''));
    demo('-c', 'DROP TABLE w9_fase2.f2_reabertura');
    assert.throws(() => importar(), e => /estado parcial/.test(e.stderr?.toString() ?? ''), 'v3 sem a v2 também é parcial');
  });
}
