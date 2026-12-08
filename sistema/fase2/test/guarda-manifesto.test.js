// D4: fechar manifesto na fase 1 respeita a configuração do evento (tela 16) quando a fase 2 está montada.
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { iniciar, novaApresentacao, configRodeio, ROSTER } from './apoio.js';

const contar = env => env.db.prepare('SELECT count(*) n FROM apresentacao_manifesto').get().n;
// A fase 1 devolve só { erro } (sem código); o status 409 e a mensagem identificam a recusa.
async function tentar(env, nome, roster = ROSTER) {
  const { req, tokens } = env;
  const prep = (await req('/api/preparacao', 'GET', null, tokens.coord)).dados;
  const g = await req('/api/preparacao/grupos', 'POST', { nome, cidade: 'Cidade fictícia', regiao: 'Região', estado: 'RS', categoria: 'adulta', requisicao: randomBytes(16).toString('hex') }, tokens.coord);
  assert.equal(g.status, 201);
  return req('/api/preparacao/apresentacoes', 'POST', { grupo_origem_id: g.dados.id, etapa: 'Final', dancas: prep.dancas.slice(0, 3).map(x => x.id), avaliadores: roster }, tokens.coord);
}

test('D4: sem configuração, o manifesto NÃO fecha e nada é gravado', async t => {
  const env = await iniciar(t);
  const e = await tentar(env, 'Grupo sem config');
  assert.equal(e.status, 409); assert.match(e.dados.erro, /Cadastre a configuração do evento/);
  assert.equal(contar(env), 0);
});

test('D4: escala diferente da configurada é recusada com código próprio e nada é gravado', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const e = await tentar(env, 'Grupo divergente', { ...ROSTER, interpretacao: ['i1', 'i2', 'i3'] });
  assert.equal(e.status, 409); assert.match(e.dados.erro, /A escala diverge da configuração.*interpretacao: configurado 5, manifesto 3/);
  assert.equal(contar(env), 0);
});

test('D4: escala igual à configurada fecha normalmente e a configuração trava', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo regular');
  assert.ok(m.id); assert.equal(contar(env), 1);
  assert.equal((await env.req('/api/fase2/configuracao', 'GET', null, env.tokens.coord)).dados.travada, true);
});

test('D4: o gancho é restrito ao banco montado e pode ser removido só pelo teste (estado legado)', async t => {
  const env = await iniciar(t, { semGuarda: true });
  const m = await novaApresentacao(env, 'Grupo legado');
  assert.ok(m.id); assert.equal(contar(env), 1);
});
