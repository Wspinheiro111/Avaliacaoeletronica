import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, dadosValidos, PDF, PNG, comIdentidade } from './apoio.js';
import { TIPOS } from '../src/documento.js';
import { pins } from '../../fase2/test/apoio.js';

const T = 'cartao_tradicionalista';
// Inscrição ainda não enviada (rascunho com dados válidos) de uma entidade nova; enviar() manda para análise.
async function preparada(env, modalidade = 'dancas_tradicionais', categoria = 'adulta', base = 3000) {
  const e = await env.novaEntidade();
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade, categoria }, e.token); let i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(4, base), versao: i.versao }, e.token); i = r.dados;
  return { e, i, enviar: () => env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token) };
}
const REF = 'DOC03000'; // documento do 1º dançarino de dadosValidos(4, 3000)
const item = (d, ref = REF) => d.itens.find(x => x.referencia === ref);
const envio = (nome = 'cartao.pdf', versao = 0, mime = 'application/pdf', conteudo = PDF, referencia = REF, numero_mtg = 'MTG-12345') => ({ referencia, numero_mtg, nome, mime, conteudo, versao });

test('Catálogo: por ora só o cartão tradicionalista, um por dançarino, aprovado pela coordenação', () => {
  assert.deepEqual(Object.keys(TIPOS), [T]);
  assert.equal(TIPOS[T].aprova, 'Coordenação'); assert.equal(TIPOS[T].porDancarino, true);
});

test('Documentos: só depois de enviar a inscrição; envio, versões imutáveis, devolução com parecer, reenvio e aprovação', async t => {
  const env = await iniciar(t); await env.abrir();
  const { e, i, enviar } = await preparada(env);
  const url = '/api/fase3/inscricoes/' + i.id + '/documentos';
  let r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio(), e.token), e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_DOCUMENTO_SITUACAO');
  assert.equal((await enviar()).status, 200);

  r = await env.req(url, 'GET', undefined, e.token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.map(x => [x.referencia, x.situacao]), [['DOC03000', 'faltando'], ['DOC03001', 'faltando'], ['DOC03002', 'faltando'], ['DOC03003', 'faltando']]);
  assert.equal(r.dados.completo, false); assert.equal(r.dados.faltam_aprovar, 4);

  // Tipo fora do catálogo (a pesquisa de indumentária não entra no sistema), dançarino de fora, nº MTG inválido, formato errado, versão velha.
  assert.equal((await env.req(url + '/pesquisa_indumentaria', 'POST', envio(), e.token)).status, 404);
  assert.equal((await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 0, 'application/pdf', PDF, 'DOC99999'), e.token), e.token)).status, 404);
  assert.equal((await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 0, 'application/pdf', PDF, REF, ''), e.token), e.token)).status, 400);
  assert.equal((await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 0, 'application/pdf', PDF, REF, 'MTG 1; x'), e.token), e.token)).status, 400);
  assert.equal((await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 0, 'image/png'), e.token), e.token)).status, 415);
  assert.equal((await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 3), e.token), e.token)).dados.codigo, 'W9_FASE3_CONFLITO');

  r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio(), e.token), e.token);
  assert.equal(r.status, 201);
  let c = item(r.dados);
  assert.equal(c.situacao, 'em_analise'); assert.equal(c.versao, 1); assert.equal(c.envios.length, 1); assert.equal(c.envios[0].numero, 1);
  assert.equal(c.numero_mtg, 'MTG-12345'); assert.equal(c.dancarino, 'Dançarino fictício 3000');
  // Os outros dançarinos seguem faltando (o reenvio abaixo usa o documento com outra grafia: é normalizado).
  assert.equal(item(r.dados, 'DOC03001').situacao, 'faltando');

  // Entidade não aprova; coordenação devolve com parecer curto demais e depois com parecer.
  assert.equal((await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: REF, versao: 1, documento_id: c.documento_id, parecer: null }, e.token)).status, 403);
  assert.equal((await env.req(url + '/' + T + '/devolver', 'POST', await comIdentidade(env, i.id, { referencia: REF, versao: 1, parecer: 'ok' }, env.coord), env.coord)).status, 400);
  r = await env.req(url + '/' + T + '/devolver', 'POST', await comIdentidade(env, i.id, { referencia: REF, versao: 1, parecer: 'Cartão vencido (teste).' }, env.coord), env.coord);
  assert.equal(r.status, 200); c = item(r.dados);
  assert.equal(c.situacao, 'devolvido'); assert.match(c.parecer, /vencido/); assert.ok(c.decidido_por);
  // Devolvido não se devolve de novo nem se aprova.
  assert.equal((await env.req(url + '/' + T + '/devolver', 'POST', await comIdentidade(env, i.id, { referencia: REF, versao: 2, parecer: 'De novo (teste).' }, env.coord), env.coord)).status, 409);
  assert.equal((await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: REF, versao: 2, documento_id: c.documento_id, parecer: null }, env.coord)).status, 409);

  // Reenvio: nova versão (2); a primeira continua guardada.
  r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('cartao-v2.png', 2, 'image/png', PNG, 'doc-03000', 'MTG-12346'), e.token), e.token);
  assert.equal(r.status, 201); c = item(r.dados);
  assert.equal(c.situacao, 'em_analise'); assert.deepEqual(c.envios.map(x => x.numero), [2, 1]); assert.equal(c.parecer, null); assert.equal(c.numero_mtg, 'MTG-12346');

  // Aprovar exige a versão que está na tela.
  r = await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: REF, versao: 3, documento_id: c.envios[1].id, parecer: null }, env.coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CONFLITO');
  r = await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: REF, versao: 3, documento_id: c.documento_id, parecer: 'Conferido (teste).' }, env.coord);
  assert.equal(r.status, 200); c = item(r.dados);
  assert.equal(c.situacao, 'aprovado'); assert.equal(c.versao, 4); assert.equal(r.dados.faltam_aprovar, 3);

  // Aprovado fica travado (API e banco).
  r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('x.pdf', 4), e.token), e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_DOCUMENTO_SITUACAO');
  assert.throws(() => env.db.prepare("UPDATE f3_documento_situacao SET versao=versao+1, parecer='x' WHERE inscricao_id=? AND referencia LIKE ?").run(i.id, REF + '~%'), /aprovado é imutável/);
  assert.throws(() => env.db.prepare('UPDATE f3_documento SET nome=? WHERE inscricao_id=?').run('x', i.id), /imutável/);
  assert.throws(() => env.db.prepare('DELETE FROM f3_documento WHERE inscricao_id=?').run(i.id), /não é apagado/);

  // Download: entidade e coordenação; outra entidade e avaliador não.
  r = await env.req('/api/fase3/documentos/' + c.envios[1].id, 'GET', undefined, e.token);
  assert.equal(r.status, 200); assert.deepEqual(Buffer.from(r.dados), Buffer.from(PDF, 'base64'));
  assert.equal((await env.req('/api/fase3/documentos/' + c.documento_id, 'GET', undefined, env.coord)).status, 200);
  const outra = await env.novaEntidade();
  assert.equal((await env.req('/api/fase3/documentos/' + c.documento_id, 'GET', undefined, outra.token)).status, 404);
  assert.equal((await env.req(url, 'GET', undefined, outra.token)).status, 404);
  const ind = await env.login('indumentaria', pins[8]);
  assert.equal((await env.req('/api/fase3/documentos/' + c.documento_id, 'GET', undefined, ind)).status, 403);
  assert.equal((await env.req(url, 'GET', undefined, ind)).status, 403);

  // Histórico append-only registra cada passo.
  const acoes = env.db.prepare("SELECT acao FROM f3_historico WHERE inscricao_id=? AND acao LIKE 'documento_%' ORDER BY rowid").all(i.id).map(x => x.acao);
  assert.deepEqual(acoes, ['documento_enviado', 'documento_devolvido', 'documento_enviado', 'documento_aprovado']);

  // Todos os cartões aprovados: completo.
  for (const ref of ['DOC03001', 'DOC03002', 'DOC03003']) {
    r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, envio('c.pdf', 0, 'application/pdf', PDF, ref, 'MTG-' + ref), e.token), e.token);
    r = await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: ref, versao: 1, documento_id: item(r.dados, ref).documento_id, parecer: null }, env.coord);
  }
  assert.equal(r.dados.completo, true); assert.equal(r.dados.faltam_aprovar, 0);
});

test('Documentos: painel da organização conta por situação; só a organização vê', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await preparada(env, 'dancas_tradicionais', 'adulta', 3100); await a.enviar();
  const b = await preparada(env, 'entrada_saida', 'adulta', 3200); await b.enviar();
  const rascunho = await preparada(env, 'dancas_tradicionais', 'juvenil', 3300);
  assert.equal((await env.req('/api/fase3/inscricoes/' + a.i.id + '/documentos/' + T, 'POST', await comIdentidade(env, a.i.id, envio('c.pdf', 0, 'application/pdf', PDF, 'DOC03100'), a.e.token), a.e.token)).status, 201);
  let r = await env.req('/api/fase3/documentos', 'GET', undefined, env.coord);
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.contagem, { faltando: 7, em_analise: 1, devolvido: 0, aprovado: 0 });
  assert.ok(!r.dados.inscricoes.some(x => x.id === rascunho.i.id), 'rascunho fora do painel');
  const la = r.dados.inscricoes.find(x => x.id === a.i.id);
  assert.equal(la.total, 4); assert.equal(la.em_analise, 1); assert.equal(la.faltam_aprovar, 4);
  assert.equal((await env.req('/api/fase3/documentos', 'GET', undefined, a.e.token)).status, 403);
  assert.equal((await env.req('/api/fase3/documentos-para-avaliacao', 'GET', undefined, env.coord)).status, 404);
});
