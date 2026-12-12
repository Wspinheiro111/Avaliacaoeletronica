import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, dadosValidos, PDF, PNG } from './apoio.js';
import { CATALOGO, TIPOS } from '../src/documento.js';
import { pins } from '../../fase2/test/apoio.js';

// Inscrição enviada (em análise), sem aprovação, de uma entidade nova.
async function enviada(env, modalidade = 'dancas_tradicionais', categoria = 'adulta', base = 3000) {
  const e = await env.novaEntidade();
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade, categoria }, e.token); let i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(4, base), versao: i.versao }, e.token); i = r.dados;
  return { e, i, enviar: () => env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token) };
}
const item = (d, tipo) => d.itens.find(x => x.tipo === tipo);

test('Catálogo: cada modalidade pede documentos conhecidos; tipos com quem aprova', () => {
  for (const lista of Object.values(CATALOGO)) for (const [tipo, obrig] of lista) { assert.ok(TIPOS[tipo], tipo); assert.equal(typeof obrig, 'boolean'); }
  assert.deepEqual(CATALOGO.entrada_saida.map(([t]) => t), ['proposta_entrada', 'proposta_saida', 'termo_objetos']);
});

test('Documentos: só depois de enviar a inscrição; envio, versões imutáveis, devolução com parecer, reenvio e aprovação', async t => {
  const env = await iniciar(t); await env.abrir();
  const { e, i, enviar } = await enviada(env);
  const url = '/api/fase3/inscricoes/' + i.id + '/documentos';
  let r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'pesquisa.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_DOCUMENTO_SITUACAO');
  assert.equal((await enviar()).status, 200);

  r = await env.req(url, 'GET', undefined, e.token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.map(x => [x.tipo, x.situacao, x.obrigatorio]), [['pesquisa_indumentaria', 'faltando', true], ['letras_musicas', 'faltando', true], ['pedido_ritmo', 'faltando', false], ['termo_objetos', 'faltando', false]]);
  assert.equal(r.dados.completo, false); assert.equal(r.dados.faltam_obrigatorios, 2);

  // Tipo fora da modalidade, formato errado, versão velha.
  assert.equal((await env.req(url + '/proposta_entrada', 'POST', { nome: 'p.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token)).status, 404);
  assert.equal((await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'p.pdf', mime: 'image/png', conteudo: PDF, versao: 0 }, e.token)).status, 415);
  assert.equal((await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'p.pdf', mime: 'application/pdf', conteudo: PDF, versao: 3 }, e.token)).dados.codigo, 'W9_FASE3_CONFLITO');

  r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'pesquisa.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token);
  assert.equal(r.status, 201);
  let p = item(r.dados, 'pesquisa_indumentaria');
  assert.equal(p.situacao, 'em_analise'); assert.equal(p.versao, 1); assert.equal(p.envios.length, 1); assert.equal(p.envios[0].numero, 1);

  // Entidade não aprova; coordenação devolve com parecer curto demais e depois com parecer.
  assert.equal((await env.req(url + '/pesquisa_indumentaria/aprovar', 'POST', { versao: 1, documento_id: p.documento_id, parecer: null }, e.token)).status, 403);
  assert.equal((await env.req(url + '/pesquisa_indumentaria/devolver', 'POST', { versao: 1, parecer: 'ok' }, env.coord)).status, 400);
  r = await env.req(url + '/pesquisa_indumentaria/devolver', 'POST', { versao: 1, parecer: 'Faltam as fontes da pesquisa (teste).' }, env.coord);
  assert.equal(r.status, 200); p = item(r.dados, 'pesquisa_indumentaria');
  assert.equal(p.situacao, 'devolvido'); assert.match(p.parecer, /fontes/); assert.ok(p.decidido_por);

  // Reenvio: nova versão (2); a primeira continua guardada.
  r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'pesquisa-v2.png', mime: 'image/png', conteudo: PNG, versao: 2 }, e.token);
  assert.equal(r.status, 201); p = item(r.dados, 'pesquisa_indumentaria');
  assert.equal(p.situacao, 'em_analise'); assert.deepEqual(p.envios.map(x => x.numero), [2, 1]); assert.equal(p.parecer, null);

  // Aprovar exige a versão que está na tela.
  r = await env.req(url + '/pesquisa_indumentaria/aprovar', 'POST', { versao: 3, documento_id: p.envios[1].id, parecer: null }, env.coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CONFLITO');
  r = await env.req(url + '/pesquisa_indumentaria/aprovar', 'POST', { versao: 3, documento_id: p.documento_id, parecer: 'Conferida pela comissão (teste).' }, env.coord);
  assert.equal(r.status, 200); p = item(r.dados, 'pesquisa_indumentaria');
  assert.equal(p.situacao, 'aprovado'); assert.equal(p.versao, 4);

  // Aprovado fica travado (API e banco).
  r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'x.pdf', mime: 'application/pdf', conteudo: PDF, versao: 4 }, e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_DOCUMENTO_SITUACAO');
  assert.throws(() => env.db.prepare("UPDATE f3_documento_situacao SET versao=versao+1, parecer='x' WHERE inscricao_id=?").run(i.id), /aprovado é imutável/);
  assert.throws(() => env.db.prepare('UPDATE f3_documento SET nome=? WHERE inscricao_id=?').run('x', i.id), /imutável/);
  assert.throws(() => env.db.prepare('DELETE FROM f3_documento WHERE inscricao_id=?').run(i.id), /não é apagado/);

  // Download: entidade e coordenação; outra entidade não.
  r = await env.req('/api/fase3/documentos/' + p.envios[1].id, 'GET', undefined, e.token);
  assert.equal(r.status, 200); assert.deepEqual(Buffer.from(r.dados), Buffer.from(PDF, 'base64'));
  assert.equal((await env.req('/api/fase3/documentos/' + p.documento_id, 'GET', undefined, env.coord)).status, 200);
  const outra = await env.novaEntidade();
  assert.equal((await env.req('/api/fase3/documentos/' + p.documento_id, 'GET', undefined, outra.token)).status, 404);
  assert.equal((await env.req(url, 'GET', undefined, outra.token)).status, 404);

  // Histórico append-only registra cada passo.
  const acoes = env.db.prepare("SELECT acao FROM f3_historico WHERE inscricao_id=? AND acao LIKE 'documento_%' ORDER BY rowid").all(i.id).map(x => x.acao);
  assert.deepEqual(acoes, ['documento_enviado', 'documento_devolvido', 'documento_enviado', 'documento_aprovado']);
});

test('Documentos: "não se aplica" só em opcional, contestável pela organização; prazo e painel da organização', async t => {
  const env = await iniciar(t); await env.abrir();
  const { e, i, enviar } = await enviada(env, 'dancas_tradicionais', 'adulta', 3100); await enviar();
  const url = '/api/fase3/inscricoes/' + i.id + '/documentos';
  let r = await env.req(url + '/letras_musicas/nao-se-aplica', 'POST', { versao: 0 }, e.token);
  assert.equal(r.status, 409); assert.match(r.dados.erro, /obrigatório/);
  r = await env.req(url + '/pedido_ritmo/nao-se-aplica', 'POST', { versao: 0 }, e.token);
  assert.equal(r.status, 200); assert.equal(item(r.dados, 'pedido_ritmo').situacao, 'nao_se_aplica');
  r = await env.req(url + '/pedido_ritmo/devolver', 'POST', { versao: 1, parecer: 'O grupo usa ritmo fora da lista: envie o pedido (teste).' }, env.coord);
  assert.equal(r.status, 200); assert.equal(item(r.dados, 'pedido_ritmo').situacao, 'devolvido');
  // "Não se aplica" não é aprovado diretamente.
  await env.req(url + '/termo_objetos/nao-se-aplica', 'POST', { versao: 0 }, e.token);
  r = await env.req(url + '/termo_objetos/aprovar', 'POST', { versao: 1, documento_id: null, parecer: null }, env.coord);
  assert.equal(r.status, 409);

  // Painel: contagem por situação.
  await env.req(url + '/letras_musicas', 'POST', { nome: 'letras.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token);
  r = await env.req('/api/fase3/documentos', 'GET', undefined, env.coord);
  assert.equal(r.status, 200);
  const linha = r.dados.inscricoes.find(x => x.id === i.id);
  assert.equal(linha.em_analise, 1); assert.equal(linha.faltam_obrigatorios, 2);
  assert.deepEqual(r.dados.contagem, { faltando: 1, em_analise: 1, devolvido: 1, aprovado: 0, nao_se_aplica: 1 });
  assert.equal((await env.req('/api/fase3/documentos', 'GET', undefined, e.token)).status, 403);

  // Prazo vencido: novo envio recusado, mas documento devolvido ainda pode ser reenviado.
  env.relogio.agora = Date.parse('2027-01-06T00:00:00-03:00');
  r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'p.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_PRAZO_ENCERRADO');
  r = await env.req(url + '/pedido_ritmo', 'POST', { nome: 'pedido.pdf', mime: 'application/pdf', conteudo: PDF, versao: 2 }, e.token);
  assert.equal(r.status, 201); assert.equal(item(r.dados, 'pedido_ritmo').situacao, 'em_analise');
});

test('Documentos: avaliador lê só o aprovado do próprio quesito', async t => {
  const env = await iniciar(t); await env.abrir();
  const { e, i } = await env.aprovada('CTG Documentos (teste)').then(x => ({ e: x, i: x.inscricao }));
  const url = '/api/fase3/inscricoes/' + i.id + '/documentos';
  let r = await env.req(url + '/pesquisa_indumentaria', 'POST', { nome: 'pesquisa.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token);
  const docId = item(r.dados, 'pesquisa_indumentaria').documento_id;
  const ind = await env.login('indumentaria', pins[8]), mus = await env.login('musica', pins[5]);
  assert.equal((await env.req('/api/fase3/documentos/' + docId, 'GET', undefined, ind)).status, 404, 'em análise: avaliador não vê');
  assert.deepEqual((await env.req('/api/fase3/documentos-para-avaliacao', 'GET', undefined, ind)).dados.documentos, []);
  await env.req(url + '/pesquisa_indumentaria/aprovar', 'POST', { versao: 1, documento_id: docId, parecer: null }, env.coord);
  r = await env.req('/api/fase3/documentos-para-avaliacao', 'GET', undefined, ind);
  assert.equal(r.status, 200); assert.equal(r.dados.documentos.length, 1); assert.equal(r.dados.documentos[0].entidade, 'CTG Documentos (teste)');
  assert.equal((await env.req('/api/fase3/documentos/' + docId, 'GET', undefined, ind)).status, 200);
  assert.equal((await env.req('/api/fase3/documentos/' + docId, 'GET', undefined, mus)).status, 404, 'outro quesito');
  assert.deepEqual((await env.req('/api/fase3/documentos-para-avaliacao', 'GET', undefined, mus)).dados.documentos, []);
  assert.equal((await env.req('/api/fase3/documentos-para-avaliacao', 'GET', undefined, env.coord)).status, 403);
  assert.equal((await env.req(url, 'GET', undefined, ind)).status, 403);
});
