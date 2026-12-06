// Contratos da fase 1 de que a fase 2 depende. Se a fase 1 mudar algum deles, estes testes falham primeiro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { transaction } from '../../fase1/src/fase1-db.js';
import { fecharManifesto } from '../../fase1/src/apuracao.js';
import { LIMITES_AVALIADORES, QUESITOS, criarVerificador } from '../src/contexto.js';
import { exigirSqlite, instalarFase2, CODIGO_MIGRACAO_PENDENTE } from '../src/esquema.js';
import { criarBanco, iniciar, novaApresentacao, enviar, enviarTodas, SEGREDO } from './apoio.js';

const raiz = new URL('../../../', import.meta.url);

test('Motor de cálculo da fase 1 intacto (MOTOR.sha256)', () => {
  const [hash, arquivo] = readFileSync(new URL('sistema/fase1/MOTOR.sha256', raiz), 'utf8').trim().split(/\s+/);
  const atual = createHash('sha256').update(readFileSync(new URL('sistema/fase1/' + arquivo, raiz))).digest('hex');
  assert.equal(atual, hash);
});

// Base da fase 1 sobre a qual a fase 2 foi construída. Ao incorporar uma base validada nova, atualize este SHA
// (ou passe W9_FASE1_BASE) para que o teste continue provando que a fase 2 não altera a fase 1.
const BASE_FASE1 = process.env.W9_FASE1_BASE || '346b937ff1bf931a5e411a1ea1f8b8b12bec44f6';

// Caminhos que a fase 2 pode tocar. Todo o resto (fase 1, motor, workflows, docs existentes, raiz) é protegido.
const PERMITIDO = c => c.startsWith('sistema/fase2/') || /^docs\/W9-FASE2-[^/]+$/.test(c);
const git = (...a) => execFileSync('git', a, { cwd: raiz, encoding: 'utf8' });

test('Nenhum arquivo fora da fase 2 alterado em relação à base da fase 1 (inclui não rastreados)', () => {
  // Sem git ou sem a base o teste falha: a prova de isolamento não pode ser pulada em silêncio.
  // Em CI é preciso histórico completo (fetch-depth: 0); ver docs/W9-FASE2-PROPOSTA-CI.md.
  git('cat-file', '-e', BASE_FASE1 + '^{commit}');
  const alterados = git('diff', '--name-only', BASE_FASE1).split('\n').filter(Boolean);
  const novos = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
  const fora = [...new Set([...alterados, ...novos])].filter(c => !PERMITIDO(c));
  assert.deepEqual(fora, []);
});

test('Regra de isolamento: só sistema/fase2 e docs/W9-FASE2-* são permitidos', () => {
  for (const c of ['sistema/fase2/src/revisao.js', 'docs/W9-FASE2-DESENVOLVIMENTO.md']) assert.equal(PERMITIDO(c), true, c);
  for (const c of ['sistema/fase1/src/calculo.js', 'sistema/fase1/MOTOR.sha256', '.github/workflows/w9-fase1-validacao.yml', 'docs/W9-FASE1.md', 'docs/W9-FASE2-x/y.md', 'README.md', 'package.json', 'src/app.js'])
    assert.equal(PERMITIDO(c), false, c);
});

test('Limites de avaliadores espelham fecharManifesto() da fase 1', t => {
  const { db } = criarBanco(t);
  const u = db.prepare("SELECT * FROM usuario WHERE id='coord'").get();
  const dancas = db.prepare('SELECT DISTINCT danca_id FROM escala WHERE danca_id IS NOT NULL ORDER BY danca_id').all().map(x => x.danca_id);
  const base = { grupo_id: 'grupo-demo', grupo_origem_id: 'grupo-demo', etapa: 'Final', dancas };
  const roster = { correcao: ['a1', 'a2'], interpretacao: ['i1'], harmonia: ['h1'], musica: ['musica'], indumentaria: ['indumentaria'], entrada: ['entrada'], saida: ['saida'] };
  // Acima do máximo ou abaixo do mínimo: a fase 1 recusa por quantidade, antes de olhar a escala.
  for (const q of QUESITOS) {
    const [min, max] = LIMITES_AVALIADORES[q];
    const acima = Array.from({ length: max + 1 }, (_, i) => 'x' + i);
    assert.throws(() => transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: { ...roster, [q]: acima } })), /Quantidade ou avaliadores incompatíveis/, q + ' máximo');
    if (min > 0) assert.throws(() => transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: { ...roster, [q]: [] } })), /Quantidade ou avaliadores incompatíveis/, q + ' mínimo');
  }
  // Dentro dos limites o manifesto fecha (sem manifesto parcial em caso de erro).
  const m = transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: roster }));
  assert.equal(m.esperado.length, 18);
});

test('Backend PostgreSQL é recusado explicitamente até a migração da fase 2 ser alinhada', () => {
  assert.throws(() => exigirSqlite({ backend: 'postgresql' }), e => e.status === 503 && e.code === CODIGO_MIGRACAO_PENDENTE);
  assert.throws(() => instalarFase2({ backend: 'postgresql' }), e => e.code === CODIGO_MIGRACAO_PENDENTE);
});

test('instalarFase2 é aditivo e idempotente; não altera user_version nem tabelas da fase 1', t => {
  const { db } = criarBanco(t);
  const antes = db.prepare("SELECT name, sql FROM sqlite_master WHERE substr(tbl_name,1,3)<>'f2_' ORDER BY name").all();
  const versao = db.prepare('PRAGMA user_version').get().user_version;
  instalarFase2(db); instalarFase2(db);
  assert.deepEqual(db.prepare("SELECT name, sql FROM sqlite_master WHERE substr(tbl_name,1,3)<>'f2_' ORDER BY name").all(), antes);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, versao);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'f2_%' ORDER BY name").all().map(x => x.name), ['f2_config_evento', 'f2_liberacao', 'f2_revisao_acao', 'f2_tablado']);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('Verificador da fase 2 concorda com a integridade que a fase 1 publica em /api/planilhas', async t => {
  const env = await iniciar(t);
  const m = await novaApresentacao(env, 'Grupo contrato');
  await enviar(env, m, m.esperado[0]);
  const verificar = criarVerificador(env.db, SEGREDO);
  const lista = (await env.req('/api/planilhas', 'GET', null, env.tokens.coord)).dados;
  const enviada = lista.find(x => x.id === m.esperado[0].id);
  assert.equal(enviada.integridade, 'verificado');
  assert.equal(verificar('demo', m.esperado[0].id).estado, 'verificado');
  assert.equal(verificar('demo', m.esperado[0].id).snapshot.nota, enviada.nota);
  assert.equal(verificar('demo', m.esperado[1].id).estado, 'nao_iniciada');
  assert.equal(verificar('outro-evento', m.esperado[0].id).estado, 'inexistente');
  // Adulteração: a fase 1 deixa de publicar a nota e a fase 2 vê a ficha como inválida.
  env.db.exec('DROP TRIGGER registro_imutavel');
  env.db.prepare('UPDATE registro_enviado SET payload=? WHERE escala_id=?').run('{"x":1}', m.esperado[0].id);
  const depois = (await env.req('/api/planilhas', 'GET', null, env.tokens.coord)).dados.find(x => x.id === m.esperado[0].id);
  assert.equal(depois.integridade, 'invalido');
  assert.equal(verificar('demo', m.esperado[0].id).estado, 'invalido');
});

test('Rotas da fase 1 continuam respondendo com a fase 2 montada', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/', 'GET')).status, 200);
  assert.equal((await env.req('/api/preparacao', 'GET', null, env.tokens.coord)).status, 200);
  assert.equal((await env.req('/api/preparacao', 'GET', null, env.tokens['rev-interpretacao'])).status, 403);
  const m = await novaApresentacao(env, 'Grupo rotas');
  await enviarTodas(env, m);
  const p = await env.req('/api/apresentacoes/' + m.id + '/previa', 'POST', { tpo: 0, reg: 0, justificativa: 'teste' }, env.tokens.coord);
  assert.equal(p.status, 200);
  assert.equal(p.dados.completa, true);
  assert.equal(p.dados.homologavel, false);
});
