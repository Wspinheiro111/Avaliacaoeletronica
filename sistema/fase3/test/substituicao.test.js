import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, dadosValidos, PDF } from './apoio.js';

// Fixture aprovada(): dançarinos DOC0n000.. (base 1000, +10 por grupo). Pares: número par = prenda, ímpar = peão.
const entra = (documento, extra = {}) => ({ nome: 'Substituto fictício ' + documento, par: 'prenda', nascimento: '1999-07-20', documento, ...extra });
const pedido = (sai, e, motivo = 'Lesão no joelho (fictício)', anexos = []) => ({ sai, entra: e, motivo, anexos });
const AUT = { tipo: 'autorizacao_menor', nome: 'autorizacao.pdf', mime: 'application/pdf', conteudo: PDF };
const item = (p, id) => p.conferencia.itens.find(x => x.id === id);

test('Substituição: só em inscrição aprovada; menor exige autorização; ajuste, novo pedido, aprovação e lista vigente', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A'), ia = a.inscricao.id, url = '/api/fase3/inscricoes/' + ia + '/substituicoes';
  const SAI = a.inscricao.dados.dancarinos[0].documento; // prenda

  // Inscrição não aprovada: pedido recusado (a entidade corrige a própria lista).
  const b = await env.novaEntidade();
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'juvenil' }, b.token);
  const ib = r.dados.id;
  await env.req('/api/fase3/inscricoes/' + ib, 'PUT', { dados: dadosValidos(4, 7000), versao: r.dados.versao }, b.token);
  r = await env.req('/api/fase3/inscricoes/' + ib + '/substituicoes', 'POST', pedido('DOC07000', entra('XYZ-1')), b.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_SUBSTITUICAO');
  // Outra entidade não enxerga o grupo; a organização não pede substituição.
  assert.equal((await env.req(url, 'GET', undefined, b.token)).status, 404);
  assert.equal((await env.req(url, 'POST', pedido(SAI, entra('XYZ-2')), env.coord)).status, 403);

  r = await env.req(url, 'GET', undefined, a.token);
  assert.equal(r.status, 200); assert.equal(r.dados.vigentes.length, 4); assert.equal(r.dados.dentroDoPrazo, true); assert.deepEqual(r.dados.pedidos, []);

  // Validação do pedido: quem sai fora da lista, quem entra incompleto, mesma pessoa, motivo curto.
  assert.equal((await env.req(url, 'POST', pedido('DOC99999', entra('XYZ-3')), a.token)).status, 400);
  assert.equal((await env.req(url, 'POST', pedido(SAI, entra('XYZ-4', { nascimento: '2010-02-30' })), a.token)).status, 400);
  assert.equal((await env.req(url, 'POST', pedido(SAI, entra(SAI.toLowerCase())), a.token)).status, 400);
  assert.equal((await env.req(url, 'POST', pedido(SAI, entra('XYZ-5'), 'ok'), a.token)).status, 400);

  // Menor de 18 na data de referência (2026-01-01) sem autorização: pedido entra, mas a conferência bloqueia a aprovação.
  r = await env.req(url, 'POST', pedido(SAI, entra('SUB-001', { nascimento: '2010-05-01' })), a.token);
  assert.equal(r.status, 201); const p1 = r.dados;
  assert.equal(p1.situacao, 'em_analise'); assert.equal(p1.fora_do_prazo, false);
  assert.equal(item(p1, 'autorizacao_menor').estado, 'bloqueio'); assert.equal(p1.conferencia.podeAprovar, false);
  assert.equal((await env.req(url, 'POST', pedido(SAI, entra('SUB-009')), a.token)).status, 409, 'um pedido em análise por dançarino');
  r = await env.req('/api/fase3/substituicoes/' + p1.id + '/aprovar', 'POST', { versao: p1.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 422); assert.ok(r.dados.detalhes.some(x => x.id === 'autorizacao_menor'));
  assert.equal((await env.req('/api/fase3/substituicoes/' + p1.id + '/aprovar', 'POST', { versao: p1.versao, mensagem: null }, a.token)).status, 403);

  // Organização pede ajuste; a entidade manda um pedido novo com a autorização, que cancela o anterior.
  r = await env.req('/api/fase3/substituicoes/' + p1.id + '/ajuste', 'POST', { versao: p1.versao, mensagem: 'Falta a autorização do responsável' }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.situacao, 'ajuste'); assert.equal(r.dados.situacaoNome, 'aguardando entidade');
  r = await env.req(url, 'POST', pedido(SAI, entra('SUB-001', { nascimento: '2010-05-01' }), 'Lesão no joelho (fictício)', [AUT, { ...AUT, tipo: 'comprovante', nome: 'atestado.pdf' }]), a.token);
  assert.equal(r.status, 201); const p2 = r.dados;
  assert.equal(item(p2, 'autorizacao_menor').estado, 'ok'); assert.equal(p2.anexos.length, 2); assert.equal(p2.conferencia.podeAprovar, true);
  r = await env.req(url, 'GET', undefined, a.token);
  assert.deepEqual(r.dados.pedidos.map(p => p.situacao), ['em_analise', 'cancelada']);

  // Anexo: a entidade dona e a organização baixam; outra entidade não.
  const anexo = p2.anexos.find(x => x.tipo === 'autorizacao_menor');
  assert.equal((await env.req('/api/fase3/substituicoes/anexos/' + anexo.id, 'GET', undefined, env.coord)).status, 200);
  assert.equal((await env.req('/api/fase3/substituicoes/anexos/' + anexo.id, 'GET', undefined, a.token)).status, 200);
  assert.equal((await env.req('/api/fase3/substituicoes/anexos/' + anexo.id, 'GET', undefined, b.token)).status, 404);

  // Versão velha não aprova; versão atual aprova e troca o dançarino na lista vigente.
  assert.equal((await env.req('/api/fase3/substituicoes/' + p2.id + '/aprovar', 'POST', { versao: 99, mensagem: null }, env.coord)).status, 409);
  r = await env.req('/api/fase3/substituicoes/' + p2.id + '/aprovar', 'POST', { versao: p2.versao, mensagem: 'Conferido' }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.situacao, 'aprovada'); assert.equal(r.dados.sequencia, 1);
  r = await env.req(url, 'GET', undefined, a.token);
  assert.deepEqual(r.dados.vigentes.map(d => d.referencia), ['SUB001', ...a.inscricao.dados.dancarinos.slice(1).map(d => d.documento)]);
  assert.equal(r.dados.aprovadas, 1);
  assert.equal((await env.req('/api/fase3/substituicoes/' + p2.id + '/cancelar', 'POST', { versao: r.dados.pedidos[0].versao }, a.token)).status, 409);

  // A inscrição aprovada continua igual (imutável); o cartão tradicionalista (3C) passa a ser pedido de quem entrou.
  r = await env.req('/api/fase3/inscricoes/' + ia, 'GET', undefined, env.coord);
  assert.equal(r.dados.dados.dancarinos[0].documento, SAI);
  r = await env.req('/api/fase3/inscricoes/' + ia + '/documentos', 'GET', undefined, a.token);
  assert.deepEqual(r.dados.itens.map(x => x.referencia)[0], 'SUB001');

  // Pedido decidido é imutável no banco.
  assert.throws(() => env.db.prepare("UPDATE f3_substituicao SET mensagem='x', versao=versao+1 WHERE id=?").run(p2.id), /imutável/);
  assert.throws(() => env.db.prepare('DELETE FROM f3_substituicao WHERE id=?').run(p2.id), /apagado/);

  // Histórico: quem saiu, quem entrou e quando.
  r = await env.req('/api/fase3/inscricoes/' + ia + '/historico', 'GET', undefined, env.coord);
  const h = r.dados.find(x => x.acao === 'substituicao_aprovada');
  assert.equal(h.detalhe.sai.referencia, SAI); assert.equal(h.detalhe.entra.referencia, 'SUB001'); assert.ok(h.em);
});

test('Substituição: outro grupo da mesma categoria, mesma função, limite por grupo e pedido fora do prazo', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A'), b = await env.aprovada('CTG fictício B');
  const url = '/api/fase3/inscricoes/' + a.inscricao.id + '/substituicoes';
  const [prendaA, peaoA] = a.inscricao.dados.dancarinos.map(d => d.documento);
  const prendaB = b.inscricao.dados.dancarinos[0].documento;

  // Quem entra já dança no grupo B (mesma categoria): bloqueia; a organização vê onde, a entidade não.
  let r = await env.req(url, 'POST', pedido(prendaA, entra(prendaB)), a.token);
  assert.equal(item(r.dados, 'outro_grupo').estado, 'bloqueio'); assert.doesNotMatch(item(r.dados, 'outro_grupo').detalhe, /CTG/);
  r = await env.req('/api/fase3/substituicoes', 'GET', undefined, env.coord);
  assert.match(r.dados.pedidos[0].conferencia.itens.find(x => x.id === 'outro_grupo').detalhe, /CTG fictício B/);
  assert.equal(r.dados.contagem.em_analise, 1);
  const p0 = r.dados.pedidos[0];
  assert.equal((await env.req('/api/fase3/substituicoes/' + p0.id + '/cancelar', 'POST', { versao: p0.versao }, a.token)).status, 200);

  // Peão por prenda numa modalidade de pares iguais: bloqueia.
  r = await env.req(url, 'POST', pedido(peaoA, entra('SUB-100', { par: 'prenda' })), a.token);
  assert.equal(item(r.dados, 'mesma_funcao').estado, 'bloqueio');
  assert.equal((await env.req('/api/fase3/substituicoes/' + r.dados.id + '/cancelar', 'POST', { versao: r.dados.versao }, a.token)).status, 200);

  // Limite: 1 substituição por grupo.
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: 1, versao: 0 }, env.coord)).status, 200);
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: 2, versao: 0 }, env.coord)).status, 409);
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: 1, versao: 1 }, a.token)).status, 403);
  r = await env.req(url, 'POST', pedido(prendaA, entra('SUB-200')), a.token);
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 200);
  r = await env.req(url, 'POST', pedido(peaoA, entra('SUB-201', { par: 'peao' })), a.token);
  assert.equal(item(r.dados, 'limite').estado, 'bloqueio');
  const p3 = r.dados;
  assert.equal((await env.req('/api/fase3/substituicoes/' + p3.id + '/aprovar', 'POST', { versao: p3.versao, mensagem: null }, env.coord)).status, 422);
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: null, versao: 1 }, env.coord)).status, 200);

  // Depois do prazo de substituição: o pedido entra marcado; só aprova com a justificativa aceita no parecer.
  await env.req('/api/fase3/substituicoes/' + p3.id + '/cancelar', 'POST', { versao: p3.versao }, a.token);
  env.relogio.agora = Date.parse('2026-12-29T10:00:00-03:00');
  r = await env.req(url, 'GET', undefined, a.token); assert.equal(r.dados.dentroDoPrazo, false);
  r = await env.req(url, 'POST', pedido(peaoA, entra('SUB-300', { par: 'peao' })), a.token);
  assert.equal(r.status, 201); assert.equal(r.dados.fora_do_prazo, true); assert.equal(item(r.dados, 'prazo').estado, 'atencao');
  const p4 = r.dados;
  r = await env.req('/api/fase3/substituicoes/' + p4.id + '/aprovar', 'POST', { versao: p4.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 422); assert.match(r.dados.erro, /justificativa/);
  r = await env.req('/api/fase3/substituicoes/' + p4.id + '/aprovar', 'POST', { versao: p4.versao, mensagem: 'Atestado médico aceito' }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.sequencia, 2);

  // Quem saiu do grupo A pode entrar no B sem conflito (lista vigente); quem entrou no A agora conflita com o B.
  r = await env.req('/api/fase3/inscricoes/' + b.inscricao.id + '/substituicoes', 'POST', pedido(prendaB, entra(prendaA)), b.token);
  assert.equal(item(r.dados, 'outro_grupo').estado, 'ok');
  r = await env.req('/api/fase3/inscricoes/' + b.inscricao.id + '/substituicoes', 'POST', pedido(b.inscricao.dados.dancarinos[2].documento, entra('SUB-200')), b.token);
  assert.equal(item(r.dados, 'outro_grupo').estado, 'bloqueio');
});
