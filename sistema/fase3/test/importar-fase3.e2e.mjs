// P2-GERAL-04 (auditoria geral, c20ce95): o instalador da fase 3 no PostgreSQL (deploy/importar-fase3.sh) precisa
// ser recuperável e idempotente se for interrompido em qualquer etapa. Roda o SCRIPT REAL (sh + psql + pg_dump) contra
// bancos w9_demo_* descartáveis criados a partir do ambiente de teste da fase 2 (fase 1 + fase 2, sem w9_fase3).
// Interrupções simuladas: falha do backup, falha dentro do schema, parada entre schema e permissões, falha dentro das
// permissões e parada depois das permissões e antes do marcador. Ao final, o runtime real sobe com o papel w9_runtime.
// Só com W9_FASE3_PG=1 (npm run test:postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { EM_PG } from './apoio.js';

const RAIZ = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = join(RAIZ, 'sistema/fase3/deploy/importar-fase3.sh');
const psql = (banco, ...args) => execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-qAt', '-d', banco, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const opcoes = { skip: !EM_PG && 'só no PostgreSQL (npm run test:postgres)' };

// Banco w9_demo_* com fase 1 + fase 2 e o papel w9_runtime com as permissões das fases 1 e 2 (como importar.sh da fase 2).
async function ambiente(t) {
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase3.mjs');
  const amb = prepararPostgres({ aplicarFase3: false });
  const banco = 'w9_demo_t' + randomBytes(4).toString('hex'), modelo = process.env.PGDATABASE;
  try {
    psql('postgres', '-c', `CREATE DATABASE ${banco} TEMPLATE ${modelo}`);
    // A cópia herda as permissões do papel aleatório do ambiente; retiradas para que ele possa ser removido.
    psql(banco, '-c', `DROP OWNED BY "${amb.papel.user}"`);
  } finally { amb.limpar(); }
  const senha = randomBytes(16).toString('hex');
  psql(banco, '-c', `DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='w9_runtime') THEN CREATE ROLE w9_runtime LOGIN; END IF; END$$`, '-c', `ALTER ROLE w9_runtime LOGIN PASSWORD '${senha}'`);
  psql(banco, '-v', 'runtime_role=w9_runtime', '-f', join(RAIZ, 'sistema/fase1/sql/permissoes-runtime.sql'));
  psql(banco, '-v', 'runtime_role=w9_runtime', '-f', join(RAIZ, 'sistema/fase2/sql/fase2-permissoes-runtime.sql'));
  const dados = mkdtempSync(join(tmpdir(), 'w9-dados-'));
  writeFileSync(join(dados, 'importado'), 'teste\n'); // Senha do administrador: a do ambiente quando houver (CI com senha); localmente, com trust, não é usada.
  writeFileSync(join(dados, 'admin.pw'), (process.env.PGPASSWORD || 'nao-usada-trust') + '\n');
  t.after(() => {
    rmSync(dados, { recursive: true, force: true });
    psql('postgres', '-c', `DROP DATABASE IF EXISTS ${banco} WITH (FORCE)`);
    psql('postgres', '-c', `DO $$BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='w9_runtime') THEN EXECUTE 'DROP OWNED BY w9_runtime'; END IF; END$$`);
  });
  return { banco, dados, senha };
}

// Cópia do código com uma falha injetada num dos SQL da fase 3 (o script lê os SQL de $W9_SRC).
function fonteComFalha(arquivo, antesDe = 'COMMIT;') {
  const s = mkdtempSync(join(tmpdir(), 'w9-src-'));
  for (const d of ['sistema/fase3/sql']) { mkdirSync(join(s, d), { recursive: true }); cpSync(join(RAIZ, d), join(s, d), { recursive: true }); }
  if (arquivo) {
    const p = join(s, 'sistema/fase3/sql', arquivo), txt = readFileSync(p, 'utf8'), i = txt.lastIndexOf(antesDe);
    writeFileSync(p, txt.slice(0, i) + "SELECT 1/0 AS falha_injetada_pelo_teste;\n" + txt.slice(i));
  }
  return s;
}

function importar(amb, { src = RAIZ, path = process.env.PATH } = {}) {
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', env: { ...process.env, PATH: path, PGDATABASE: amb.banco, W9_DADOS: amb.dados, W9_SRC: src } });
  return { status: r.status, saida: r.stdout + r.stderr };
}

const schemaExiste = amb => psql(amb.banco, '-c', "SELECT count(*) FROM pg_namespace WHERE nspname='w9_fase3'") === '1';
const backups = amb => existsSync(join(amb.dados, 'backups')) ? readdirSync(join(amb.dados, 'backups')).length : 0;
const marcador = amb => existsSync(join(amb.dados, 'schema-fase3-v1'));
// Mesma conferência que o runtime precisa: uso do schema, SELECT/INSERT em todas as tabelas, UPDATE/DELETE onde a fase 3 grava, sequências e função.
const permissoesOk = amb => psql(amb.banco, '-v', 'runtime_role=w9_runtime', '-f', join(RAIZ, 'sistema/fase3/sql/fase3-permissoes-conferir.sql')) === 't';

// O runtime real (worker PostgreSQL da fase 1 + instalarFase3) sobe com o papel w9_runtime e mede o manifesto.
async function runtimeSobe(amb) {
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { instalarFase3 } = await import('../src/esquema.js');
  const url = new URL('postgresql://127.0.0.1:' + process.env.PGPORT + '/' + amb.banco); url.username = 'w9_runtime'; url.password = amb.senha;
  const db = openPostgres(url.href);
  try {
    const f3 = instalarFase3(db);
    db.exec('BEGIN IMMEDIATE');
    try { return f3.prepare('SELECT count(*) n FROM f3_inscricao').get().n; } finally { db.exec('ROLLBACK'); }
  } finally { db.close(); }
}

test('P2-GERAL-04: instalação limpa completa schema, permissões e marcador; repetir não muda nada', opcoes, async t => {
  const amb = await ambiente(t);
  let r = importar(amb);
  assert.equal(r.status, 0, r.saida);
  assert.ok(schemaExiste(amb)); assert.ok(permissoesOk(amb)); assert.ok(marcador(amb)); assert.equal(backups(amb), 1);
  assert.equal(await runtimeSobe(amb), 0);
  r = importar(amb);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /completa/); assert.equal(backups(amb), 1, 'sem novo backup quando nada muda');
});

test('P2-GERAL-04: parada entre a criação do schema e as permissões é retomada na execução seguinte (reproduz a auditoria)', opcoes, async t => {
  const amb = await ambiente(t);
  // Simula a interrupção: o schema foi criado (transação própria concluída) e o processo parou antes das permissões.
  psql(amb.banco, '-f', join(RAIZ, 'sistema/fase3/sql/fase3-postgres.sql'));
  assert.ok(schemaExiste(amb)); assert.equal(permissoesOk(amb), false); assert.equal(marcador(amb), false);
  await assert.rejects(runtimeSobe(amb), 'sem permissões o runtime recusa o banco (fail-closed)');
  const r = importar(amb);
  assert.equal(r.status, 0, r.saida);
  assert.ok(permissoesOk(amb), 'em c20ce95 o script dizia "nada a fazer" e as permissões continuavam faltando');
  assert.ok(marcador(amb));
  assert.equal(await runtimeSobe(amb), 0);
});

test('P2-GERAL-04: falha no backup não muda o banco; a execução seguinte completa', opcoes, async t => {
  const amb = await ambiente(t);
  const bin = mkdtempSync(join(tmpdir(), 'w9-bin-'));
  writeFileSync(join(bin, 'pg_dump'), '#!/bin/sh\necho "pg_dump interrompido (teste)" >&2\nexit 1\n'); chmodSync(join(bin, 'pg_dump'), 0o755);
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  let r = importar(amb, { path: bin + ':' + process.env.PATH });
  assert.notEqual(r.status, 0); assert.equal(schemaExiste(amb), false); assert.equal(marcador(amb), false);
  r = importar(amb);
  assert.equal(r.status, 0, r.saida); assert.ok(permissoesOk(amb)); assert.ok(marcador(amb));
});

test('P2-GERAL-04: falha dentro do schema não deixa schema parcial; a execução seguinte completa', opcoes, async t => {
  const amb = await ambiente(t);
  const src = fonteComFalha('fase3-postgres.sql'); t.after(() => rmSync(src, { recursive: true, force: true }));
  let r = importar(amb, { src });
  assert.notEqual(r.status, 0); assert.equal(schemaExiste(amb), false, 'schema aplicado numa transação única'); assert.equal(marcador(amb), false);
  r = importar(amb);
  assert.equal(r.status, 0, r.saida); assert.ok(permissoesOk(amb)); assert.ok(marcador(amb));
  assert.equal(await runtimeSobe(amb), 0);
});

test('P2-GERAL-04: falha dentro das permissões não grava marcador; a execução seguinte conclui as permissões', opcoes, async t => {
  const amb = await ambiente(t);
  const src = fonteComFalha('fase3-permissoes-runtime.sql'); t.after(() => rmSync(src, { recursive: true, force: true }));
  let r = importar(amb, { src });
  assert.notEqual(r.status, 0, r.saida); assert.ok(schemaExiste(amb)); assert.equal(permissoesOk(amb), false); assert.equal(marcador(amb), false);
  r = importar(amb);
  assert.equal(r.status, 0, r.saida); assert.ok(permissoesOk(amb)); assert.ok(marcador(amb));
  assert.equal(backups(amb), 1, 'backup só antes de criar o schema');
  assert.equal(await runtimeSobe(amb), 0);
});

test('P2-GERAL-04: parada depois das permissões e antes do marcador: a execução seguinte confere e grava o marcador', opcoes, async t => {
  const amb = await ambiente(t);
  assert.equal(importar(amb).status, 0);
  rmSync(join(amb.dados, 'schema-fase3-v1'));
  // Permissão retirada à mão (deriva): a conferência detecta e reaplica.
  psql(amb.banco, '-c', 'REVOKE UPDATE ON w9_fase3.f3_ordem FROM w9_runtime');
  assert.equal(permissoesOk(amb), false);
  const r = importar(amb);
  assert.equal(r.status, 0, r.saida); assert.ok(permissoesOk(amb)); assert.ok(marcador(amb)); assert.equal(backups(amb), 1);
});

// Reauditoria do PR 24 (migração v2 -> v3): com as três fases no banco, o backup feito antes da migração é o OFICIAL
// (dump, inventário e sha256), e deploy/dados-depois-do-backup.sh diz o que se perderia ao voltar a ele.
test('Migração v2 -> v3 com as três fases: backup oficial antes de mudar o banco, e lista do que foi gravado depois dele', opcoes, async t => {
  const amb = await ambiente(t);
  assert.equal(importar(amb).status, 0);
  const pasta = join(amb.dados, 'backups'), antes = new Set(readdirSync(pasta));
  psql(amb.banco, '-f', join(RAIZ, 'sistema/fase2/sql/fase2-postgres-v3-reverter.sql')); // banco como o da versão publicada (v2)
  const sh = (script, ...args) => { const r = spawnSync('sh', [join(RAIZ, 'sistema', script), ...args], { encoding: 'utf8', env: { ...process.env, PGDATABASE: amb.banco, W9_DADOS: amb.dados, W9_SRC: RAIZ } }); return { status: r.status, saida: r.stdout + r.stderr }; };
  writeFileSync(join(amb.dados, 'preparado'), 'teste\n'); writeFileSync(join(amb.dados, 'runtime.env'), 'PORT=1\n'); // na porta 1 ninguém escuta: app parado
  const r = sh('fase2/deploy/importar.sh');
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /migrado e permissões reaplicadas/);
  const novos = readdirSync(pasta).filter(n => !antes.has(n)).sort();
  assert.deepEqual(novos.map(n => n.replace(/^w9-\d{8}T\d{6}Z/, '')), ['.dump', '.inventario', '.sha256'], novos.join(', '));
  execFileSync('sha256sum', ['-c', '--status', novos[2]], { cwd: pasta });
  const inventario = join(pasta, novos[1]), depois = () => sh('fase3/deploy/dados-depois-do-backup.sh', inventario);
  assert.doesNotMatch(readFileSync(inventario, 'utf8'), /f2_tpo_decisao/, 'o backup é do banco ANTES da v3');
  // Só a tabela nova, vazia, foi criada: nada se perde ao voltar.
  let d = depois(); assert.equal(d.status, 0, d.saida); assert.match(d.saida, /Nenhum dado gravado depois do backup/);
  // Um registro novo depois do backup aparece com a contagem dos dois lados.
  const n = Number(psql(amb.banco, '-c', 'SELECT count(*) FROM w9_fase2.f2_config_evento'));
  psql(amb.banco, '-c', "INSERT INTO w9_fase2.f2_config_evento(evento_id,versao,payload,hash,usuario_id,criado_em) SELECT evento_id,1,'{}',encode(sha256(convert_to('{}','UTF8')),'hex'),id,'2026-12-22T00:00:00Z' FROM w9_avaliacao.usuario ORDER BY id LIMIT 1");
  d = depois(); assert.equal(d.status, 3, d.saida);
  assert.ok(d.saida.includes(`w9_fase2.f2_config_evento: linhas no backup: ${n}; agora: ${n + 1}`), d.saida);
  assert.equal(d.saida.trim().split('\n').length, 2, 'só o que mudou é listado: ' + d.saida);
  // Inventário desconhecido: não compara e não diz que está tudo bem.
  writeFileSync(join(amb.dados, 'outro'), 'x\n'); d = sh('fase3/deploy/dados-depois-do-backup.sh', join(amb.dados, 'outro'));
  assert.equal(d.status, 1); assert.match(d.saida, /formato desconhecido/);
});
