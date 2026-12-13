// Reauditoria P2-GERAL-14 (parte técnica): inventário de dados pessoais por evento, somente leitura e só contagens.
// Retenção, descarte e anonimização dependem de decisão do Will (lista em docs/W9-FASE3-AUDITORIA-GERAL-CORRECOES.md);
// os gatilhos de imutabilidade continuam: nada é apagado por aqui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inventarioDadosPessoais, CATEGORIAS } from '../scripts/inventario-dados-pessoais.mjs';
import { iniciar, PDF, comIdentidade } from './apoio.js';

test('P2-GERAL-14: inventário de dados pessoais conta o que existe por evento e nunca expõe nome, documento ou arquivo', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício inventário');
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const d0 = a.inscricao.dados.dancarinos[0];
  assert.equal((await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/documentos/cartao_tradicionalista', 'POST', await comIdentidade(env, a.inscricao.id, { referencia: d0.documento, numero_mtg: 'MTG-77', nome: 'c.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, a.token), a.token)).status, 201);
  const inv = inventarioDadosPessoais(env.db);
  const ev = inv.find(x => x.evento_id === 'demo');
  assert.ok(ev, 'evento demo no inventário');
  assert.deepEqual(ev.inscricoes, { aprovada: 1 });
  assert.equal(ev.pessoas_nas_listas.dancarinos, 4); assert.equal(ev.pessoas_nas_listas.musicos, 1);
  const tab = Object.fromEntries(ev.tabelas.map(x => [x.tabela, x]));
  assert.deepEqual(Object.keys(tab), Object.keys(CATEGORIAS));
  assert.equal(tab.f3_documento.linhas, 1); assert.ok(tab.f3_documento.bytes > 0);
  assert.equal(tab.f3_cracha.linhas, 7); assert.ok(tab.f3_historico.linhas >= 4);
  assert.ok(tab.f3_inscricao.desde && tab.f3_inscricao.ate);
  const txt = JSON.stringify(inv);
  for (const proibido of [d0.nome, d0.documento, d0.nascimento, 'MTG-77', PDF.slice(0, 40)]) assert.ok(!txt.includes(proibido), 'não expõe ' + proibido);
  // Só leitura: depois do inventário, nada mudou.
  assert.deepEqual(inventarioDadosPessoais(env.db), inv);
});

// ---------------------------------------------------------------- reauditoria 3 (P2-GERAL-14)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { openDb } from '../../fase1/src/fase1-db.js';
import { instalarFase3 } from '../src/esquema.js';
import { EM_PG, dadosValidos, dancarino } from './apoio.js';

const CLI = fileURLToPath(new URL('../scripts/inventario-dados-pessoais.mjs', import.meta.url));
// SQLite: tira do ambiente as variáveis de PostgreSQL (o runtime SQLite recusa ambiente com PG*).
const semPg = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PG[A-Z_]+|W9_DATABASE_URL|DATABASE_URL|W9_PG_DEMO|W9_DB_BACKEND)$/.test(k)));
const rodar = env => spawnSync(process.execPath, [CLI], { encoding: 'utf8', env });
const retrato = dir => Object.fromEntries(readdirSync(dir).sort().map(f => [f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex') + ':' + statSync(join(dir, f)).mtimeMs]));

test('P2-GERAL-14 (rodada 3): CLI do inventário recusa caminho inexistente e schema incompleto SEM criar nem alterar arquivo', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-inv-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Caminho inexistente: recusa e não cria o arquivo (antes: criava um SQLite novo com o schema todo).
  const novo = join(dir, 'nao-existe.sqlite');
  let r = rodar({ ...semPg(), W9_DB: novo });
  assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(r.stderr, /Inventário recusado: arquivo SQLite não existe/);
  assert.equal(existsSync(novo), false, 'nenhum arquivo criado'); assert.deepEqual(readdirSync(dir), []);
  // Schema incompleto: recusa e o arquivo continua idêntico (sem tabela nova, sem -wal/-shm).
  const parcial = join(dir, 'parcial.sqlite');
  const p = new DatabaseSync(parcial); p.exec('CREATE TABLE f3_inscricao(id TEXT PRIMARY KEY, evento_id TEXT, dados TEXT, situacao TEXT, criado_em TEXT)'); p.close();
  const antes = retrato(dir);
  r = rodar({ ...semPg(), W9_DB: parcial });
  assert.equal(r.status, 1); assert.match(r.stderr, /schema da fase 3 incompleto: faltam f3_entidade/);
  assert.deepEqual(retrato(dir), antes, 'arquivo intacto');
  // Banco completo: lê e não altera nada.
  const completo = join(dir, 'completo.sqlite');
  const c = openDb(completo); instalarFase3(c); c.exec('PRAGMA journal_mode=DELETE'); c.close();
  const antes2 = retrato(dir);
  r = rodar({ ...semPg(), W9_DB: completo });
  assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), []);
  assert.deepEqual(retrato(dir), antes2, 'leitura não alterou o arquivo nem criou -wal/-shm');
});

test('P2-GERAL-14 (rodada 3): CLI no PostgreSQL só lê; banco inexistente é recusado', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const env = await iniciar(t); await env.abrir();
  await env.aprovada('CTG fictício inventário PG');
  const pg = { ...semPg(), W9_DB_BACKEND: 'postgresql', W9_PG_DEMO: '1', W9_DATABASE_URL: env.amb.dsn };
  const ok = rodar(pg);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).find(x => x.evento_id === 'demo').inscricoes.aprovada, 1);
  assert.deepEqual(JSON.parse(rodar(pg).stdout), JSON.parse(ok.stdout), 'repetir dá o mesmo resultado');
  const url = new URL(env.amb.dsn); url.pathname = '/w9_test_nao_existe_inv';
  const r = rodar({ ...pg, W9_DATABASE_URL: url.href });
  assert.equal(r.status, 1); assert.match(r.stderr, /Inventário recusado: PostgreSQL indisponível/);
  // Banco que existe mas sem os schemas das fases (incompleto): recusado, e continua sem nenhum schema w9_.
  const vazio = 'w9_test_inv_vazio_' + process.pid;
  spawnSync('psql', ['-X', '-qc', `CREATE DATABASE ${vazio}`], { encoding: 'utf8' });
  t.after(() => spawnSync('psql', ['-X', '-qc', `DROP DATABASE IF EXISTS ${vazio} WITH (FORCE)`]));
  url.pathname = '/' + vazio;
  const r2 = rodar({ ...pg, W9_DATABASE_URL: url.href });
  assert.equal(r2.status, 1); assert.match(r2.stderr, /Inventário recusado/);
  assert.equal(spawnSync('psql', ['-X', '-qAt', '-d', vazio, '-c', "SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'w9_%'"], { encoding: 'utf8' }).stdout.trim(), '0');
});

test('P2-GERAL-14 (rodada 3): autorizações de menor separadas em guardadas, vigentes, obsoletas e removidas', async t => {
  const env = await iniciar(t); await env.abrir();
  const MENOR = '2011-02-02';
  const dados = dadosValidos(4, 6100); dados.dancarinos[0] = dancarino(6100, { nascimento: MENOR }); dados.dancarinos[1] = dancarino(6101, { nascimento: MENOR });
  const e = await env.novaEntidade('CTG fictício autorizações', 'autinv1');
  let i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token)).dados;
  for (const d of dados.dancarinos.slice(0, 2)) {
    const r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: d.documento, nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
    assert.equal(r.status, 201, JSON.stringify(r.dados)); i = r.dados;
  }
  // A do dançarino 0 é removida e enviada de novo (a anterior fica guardada como removida); o nome do 1 muda (obsoleta).
  const anterior = i.anexos.find(a => a.tipo === 'autorizacao_menor' && a.referencia?.startsWith(dados.dancarinos[0].documento.replace(/[^0-9a-z]/gi, '').toUpperCase()));
  assert.ok(anterior, JSON.stringify(i.anexos));
  let r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos/' + anterior.id, 'DELETE', { versao: i.versao }, e.token);
  assert.equal(r.status, 200, JSON.stringify(r.dados)); i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: dados.dancarinos[0].documento, nome: 'aut2.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
  assert.equal(r.status, 201, JSON.stringify(r.dados)); i = r.dados;
  const d2 = structuredClone(i.dados); d2.dancarinos[1].nome = 'Outra pessoa fictícia menor';
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: d2, versao: i.versao }, e.token);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const aut = inventarioDadosPessoais(env.db).find(x => x.evento_id === 'demo').autorizacoes_de_menor;
  assert.deepEqual(aut, { guardadas: 3, vigentes: 1, obsoletas: 1, removidas: 1, em_pedidos_de_substituicao: { de_quem_esta_na_lista: 0, outras: 0 } });
});
