// Reauditoria P3-GERAL-13: a conferência que valeu para aprovar fica gravada e aparece separada da conferência pelas
// regras vigentes. Mudança posterior de regra não reabre nem desfaz a aprovação; só aparece como "mudou desde a aprovação".
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, configExemplo } from './apoio.js';

test('P3-GERAL-13: inscrição aprovada mostra a conferência da aprovação e a vigente, separadas', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício conferência histórica');
  const url = '/api/fase3/inscricoes/' + a.inscricao.id;
  let i = (await env.req(url, 'GET', undefined, env.coord)).dados;
  assert.equal(i.situacao, 'aprovada');
  assert.equal(i.conferencia_aprovacao.registrada, true);
  assert.equal(i.conferencia_aprovacao.config_versao, 1);
  assert.equal(i.conferencia_aprovacao.data_referencia_idade, '2026-01-01');
  assert.equal(i.conferencia_aprovacao.podeAprovar, true);
  assert.ok(i.conferencia_aprovacao.itens.every(x => x.estado === 'ok'));
  assert.deepEqual(i.conferencia_mudou_desde_aprovacao, []);
  // A organização muda a regra depois: máximo de 3 dançarinos (o grupo aprovado tem 4).
  const cfg = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  const nova = configExemplo(); nova.modalidades[0].dancarinos = { min: 2, max: 3 };
  assert.equal((await env.req('/api/fase3/config', 'PUT', { versao: cfg.versao, config: nova }, env.coord)).status, 200);
  for (const quem of [env.coord, a.token]) {
    i = (await env.req(url, 'GET', undefined, quem)).dados;
    assert.equal(i.situacao, 'aprovada', 'mudança de regra não reabre a aprovação');
    assert.equal(i.conferencia_aprovacao.itens.find(x => x.id === 'qtd_dancarinos').estado, 'ok', 'histórico: como estava na aprovação');
    assert.equal(i.conferencia.itens.find(x => x.id === 'qtd_dancarinos').estado, 'bloqueio', 'vigente: pela regra de hoje');
    assert.deepEqual(i.conferencia_mudou_desde_aprovacao, ['qtd_dancarinos']);
  }
  // O que ficou gravado no histórico é exatamente o que a API mostra como conferência da aprovação.
  const h = (await env.req(url + '/historico', 'GET', undefined, env.coord)).dados.find(x => x.acao === 'aprovada');
  assert.deepEqual(h.detalhe.conferencia.itens, i.conferencia_aprovacao.itens);
});

test('P3-GERAL-13: conflito com outro grupo fica gravado na aprovação sem revelar onde, e aprovação antiga sem registro é sinalizada', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício conferência antiga');
  const url = '/api/fase3/inscricoes/' + a.inscricao.id;
  const h = (await env.req(url + '/historico', 'GET', undefined, env.coord)).dados.find(x => x.acao === 'aprovada');
  assert.ok(!JSON.stringify(h.detalhe.conferencia).includes('também em'), 'gravada sem o "onde" dos conflitos');
  // Aprovação feita antes desta correção (registro só com hash e versão): a API diz que a conferência não foi gravada.
  env.db.prepare('INSERT INTO f3_historico(evento_id,inscricao_id,usuario_id,perfil,acao,detalhe,em) VALUES(?,?,?,?,?,?,?)')
    .run('demo', a.inscricao.id, 'coord', 'coordenador', 'aprovada', JSON.stringify({ hash: 'x', config_versao: 1 }), new Date().toISOString());
  const i = (await env.req(url, 'GET', undefined, env.coord)).dados;
  assert.equal(i.conferencia_aprovacao.registrada, false); assert.equal(i.conferencia_aprovacao.itens, null);
  assert.equal(i.conferencia_mudou_desde_aprovacao, null);
  assert.ok(Array.isArray(i.conferencia.itens), 'a conferência vigente continua disponível');
});

test('P3-GERAL-13: inscrição não aprovada não traz conferência de aprovação', async t => {
  const env = await iniciar(t); await env.abrir();
  const e = await env.novaEntidade();
  const i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  assert.equal(i.conferencia_aprovacao, undefined); assert.equal(i.conferencia_mudou_desde_aprovacao, undefined);
});
