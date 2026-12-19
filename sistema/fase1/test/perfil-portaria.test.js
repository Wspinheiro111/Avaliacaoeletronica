// v9 (13/12/2026, autorizado pelo Will): perfil 'portaria' em usuario, para a portaria da fase 3 (tela 21).
// A migração só amplia o CHECK: nenhuma linha muda, gatilhos e índices continuam, e o banco migrado fica idêntico a um novo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, seedDemo, passwordHash } from '../src/fase1-db.js';
import { createApp } from '../src/server.js';

const catalog = Object.fromEntries(Array.from({ length: 28 }, (_, i) => ['D' + i, { correcao: [{ item: 'Figura', pesos: [.1] }] }]));
const USUARIO_V8 = "CREATE TABLE usuario(id TEXT PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), nome TEXT NOT NULL, login TEXT NOT NULL, hash TEXT NOT NULL, perfil TEXT NOT NULL CHECK(perfil IN ('avaliador','coordenador','revisor','entidade','telao')), quesito TEXT, UNIQUE(evento_id,login), UNIQUE(evento_id,id))";
const estrutura = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type,name").all().map(x => ({ ...x }));

// Auditoria geral P3-E19-04: o SQLite do Node 24 abre em modo defensivo, que ignora PRAGMA writable_schema e faz o UPDATE
// em sqlite_master falhar ("SQL logic error"). Só estes fixtures precisam reescrever o esquema: abrem com defensive:false
// (aceito pelo Node 22, onde já era o padrão). A migração v9 de produção não usa writable_schema.
const bruto = file => new DatabaseSync(file, { defensive: false });

// Banco v8 de verdade: usuario com o texto exato da v8 (sem aspas, sem 'portaria'), dados e gatilho dele, user_version 8.
function bancoV8(dir) {
  const file = join(dir, 'v8.sqlite');
  const db = openDb(file); seedDemo(db, catalog, ['112233', '223344', '334455']); db.close();
  const raw = bruto(file);
  const gatilhos = raw.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='usuario' AND type='trigger'").all().map(x => x.sql);
  raw.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN;');
  raw.exec(USUARIO_V8.replace('CREATE TABLE usuario(', 'CREATE TABLE usuario_v8(') + '; INSERT INTO usuario_v8 SELECT * FROM usuario; DROP TABLE usuario; ALTER TABLE usuario_v8 RENAME TO usuario;');
  // RENAME grava "usuario" entre aspas; a v8 original tem o texto sem aspas. Reescreve só o nome, como a v8 gravou.
  raw.exec('PRAGMA writable_schema=ON;');
  raw.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='usuario'").run(USUARIO_V8);
  raw.exec('PRAGMA writable_schema=OFF;');
  for (const sql of gatilhos) raw.exec(sql);
  raw.exec('PRAGMA user_version=8; COMMIT; PRAGMA legacy_alter_table=OFF;');
  raw.close();
  const conf = new DatabaseSync(file);
  try {
    assert.equal(conf.prepare("SELECT sql FROM sqlite_master WHERE name='usuario'").get().sql, USUARIO_V8);
    assert.equal(conf.prepare('PRAGMA user_version').get().user_version, 8);
    assert.equal(conf.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { conf.close(); }
  return file;
}

test('Migração v8 para v9 preserva usuários, gatilho e chaves; banco migrado idêntico a um banco novo', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-v9-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = bancoV8(dir);
  const antes = new DatabaseSync(file);
  const usuarios = antes.prepare('SELECT * FROM usuario ORDER BY id').all(), escala = antes.prepare('SELECT * FROM escala ORDER BY id').all();
  assert.throws(() => antes.prepare("INSERT INTO usuario VALUES('p0','demo','P','p0','x','portaria',NULL)").run(), /CHECK constraint failed/);
  antes.close();
  const db = openDb(file);
  const novo = openDb(':memory:');
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 9);
    assert.deepEqual(db.prepare('SELECT * FROM usuario ORDER BY id').all(), usuarios);
    assert.deepEqual(db.prepare('SELECT * FROM escala ORDER BY id').all(), escala);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(estrutura(db), estrutura(novo)); // mesma referência que exportar-postgres exige
    db.prepare("INSERT INTO usuario VALUES('p1','demo','Portaria 1','portaria1',?,'portaria',NULL)").run(passwordHash('445566'));
    assert.throws(() => db.prepare("INSERT INTO usuario VALUES('x1','demo','X','x1','x','fiscal',NULL)").run(), /CHECK constraint failed/);
    // O gatilho da v8 continua valendo: usuário escalado não muda de perfil.
    assert.throws(() => db.prepare("UPDATE usuario SET perfil='portaria' WHERE id='a1'").run(), /usuário escalado/);
    // Reabrir não refaz nada.
    db.close();
    const de_novo = openDb(file);
    try { assert.equal(de_novo.prepare('PRAGMA user_version').get().user_version, 9); assert.equal(de_novo.prepare("SELECT perfil FROM usuario WHERE id='p1'").get().perfil, 'portaria'); }
    finally { de_novo.close(); }
  } finally { try { db.close(); } catch {} novo.close(); }
});

test('Migração v9 recusa tabela usuario diferente da v8 sem alterar o banco', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-v9x-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = bancoV8(dir);
  const raw = bruto(file), diferente = USUARIO_V8.replace("'telao'", "'telao','fiscal'");
  raw.exec('PRAGMA writable_schema=ON;');
  raw.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='usuario'").run(diferente);
  raw.exec('PRAGMA writable_schema=OFF;'); raw.close();
  const gravado = new DatabaseSync(file);
  try { assert.equal(gravado.prepare("SELECT sql FROM sqlite_master WHERE name='usuario'").get().sql, diferente, 'fixture: esquema v8 alterado gravado'); } finally { gravado.close(); }
  assert.throws(() => openDb(file), /Migração v9: tabela usuario diferente da v8/);
  const conf = new DatabaseSync(file);
  try { assert.equal(conf.prepare('PRAGMA user_version').get().user_version, 8); } finally { conf.close(); }
});

test('Banco de versão 10 é recusado', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-v10-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'db.sqlite'); openDb(file).close();
  const raw = new DatabaseSync(file); raw.exec('PRAGMA user_version=10;'); raw.close();
  assert.throws(() => openDb(file), /versão mais recente/);
});

test('Conta de portaria entra, mas não acessa nada da avaliação da fase 1', async t => {
  const db = openDb(':memory:'); seedDemo(db, catalog, ['112233', '223344', '334455']);
  db.prepare("INSERT INTO usuario VALUES('p1','demo','Portaria 1','portaria1',?,'portaria',NULL)").run(passwordHash('445566'));
  const s = createApp({ db, secret: 'test-only-secret-0123456789abcdef' });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(async () => { await new Promise(r => s.close(r)); db.close(); });
  const req = async (path, method = 'GET', body, token) => {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/api/${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const login = await req('login', 'POST', { evento: 'demo', login: 'portaria1', pin: '445566' });
  assert.equal(login.status, 200); assert.equal(login.data.perfil, 'portaria');
  const tk = login.data.token;
  const coord = (await req('login', 'POST', { evento: 'demo', login: 'coord', pin: '334455' })).data.token;
  const ficha = (await req('planilhas', 'GET', undefined, coord)).data[0].id;
  for (const [path, method, body] of [['planilhas', 'GET'], ['dancas', 'GET'], ['preparacao', 'GET'], ['planilhas/' + ficha, 'GET'], ['planilhas/' + ficha + '/enviar', 'POST', { versao: 0, dados: {} }], ['apresentacoes', 'POST', {}], ['classificacoes-demo', 'POST', {}]]) {
    const r = await req(path, method, body, tk);
    assert.ok([403, 404].includes(r.status), `${method} ${path} devolveu ${r.status}`);
  }
});
