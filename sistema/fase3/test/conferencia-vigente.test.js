// Reauditoria 3 da auditoria geral, P3-GERAL-16: na inscrição aprovada, a conferência "vigente" usa a composição ATUAL
// do grupo (substituições aprovadas aplicadas, dadosVigentes) e as autorizações de menor dos substitutos. A conferência
// da inscrição original continua sendo a gravada na aprovação.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, PDF } from './apoio.js';

const AUT = { tipo: 'autorizacao_menor', nome: 'autorizacao.pdf', mime: 'application/pdf', conteudo: PDF };
const item = (c, id) => c.itens.find(x => x.id === id);

test('P3-GERAL-16: conferência vigente da inscrição aprovada usa a composição atual e a autorização do substituto', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício conferência vigente'), ia = a.inscricao.id;
  const sai = a.inscricao.dados.dancarinos[0];
  let i = (await env.req('/api/fase3/inscricoes/' + ia, 'GET', undefined, env.coord)).dados;
  assert.equal(i.conferencia.base_conferencia, 'composicao_vigente');
  assert.equal(item(i.conferencia, 'autorizacao_menor').detalhe, null, 'grupo original só com adultos');
  // Entra um MENOR (com autorização no pedido) no lugar do dançarino 0.
  const entra = { nome: 'Substituto fictício menor', par: sai.par, nascimento: '2012-04-04', documento: 'SUBVIG-1' };
  let r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'POST', { sai: sai.documento, entra, motivo: 'Lesão no joelho (fictício)', anexos: [AUT] }, a.token);
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  i = (await env.req('/api/fase3/inscricoes/' + ia, 'GET', undefined, env.coord)).dados;
  // A inscrição original não muda; a conferência vigente enxerga o menor que entrou e a autorização dele.
  assert.equal(i.dados.dancarinos[0].documento, sai.documento, 'dados = inscrição original (imutável)');
  const aut = item(i.conferencia, 'autorizacao_menor');
  assert.equal(aut.estado, 'ok', JSON.stringify(aut)); assert.equal(aut.detalhe, '1 autorizada(s)');
  // A conferência gravada na aprovação (inscrição original) fica separada e não muda.
  assert.equal(i.conferencia_aprovacao.registrada, true);
  assert.equal(i.conferencia_aprovacao.itens.find(x => x.id === 'autorizacao_menor').detalhe, null);
  // A entidade vê a mesma conferência vigente.
  const ent = (await env.req('/api/fase3/inscricoes/' + ia, 'GET', undefined, a.token)).dados;
  assert.equal(item(ent.conferencia, 'autorizacao_menor').detalhe, '1 autorizada(s)');
});
