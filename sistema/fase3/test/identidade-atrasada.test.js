// Reauditoria 3 da auditoria geral, P2-GERAL-08: envio e devolução de cartão ATRASADOS (lidos antes de uma troca de
// identidade) não podem cair na pessoa nova. A tela recebe `identidade` em cada item; a API exige essa identidade no
// envio e na devolução e a confere na mesma transação: se os dados mudaram, 409 W9_FASE3_IDENTIDADE_MUDOU.
// Casos do auditor: envio atrasado, devolução atrasada, edição concorrente, troca por substituição e referência legada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, dadosValidos, PDF, comIdentidade } from './apoio.js';
import { digest, id as novoId, now } from '../../fase1/src/fase1-db.js';

const T = 'cartao_tradicionalista';
const IDENTIDADE = 'W9_FASE3_IDENTIDADE_MUDOU';
let contas = 0;
const corpo = (referencia, extra = {}) => ({ referencia, numero_mtg: 'MTG-ANTIGO', nome: 'cartao.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0, ...extra });

// Grupo adulto enviado e pago, sem cartões. Devolve ctx com a URL dos documentos e o documento do dançarino 1.
async function grupo(env) {
  const k = ++contas, dados = dadosValidos(4, 8000 + k * 10);
  const e = await env.novaEntidade('CTG fictício atraso ' + k, 'atr' + k + 'x');
  let i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
  await env.req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, env.coord);
  const doc = dados.dancarinos[1].documento;
  return { e, id: i.id, doc, norm: doc.replace(/[^0-9a-z]/gi, '').toUpperCase(), url: '/api/fase3/inscricoes/' + i.id + '/documentos' };
}
const itens = async (env, ctx, token) => (await env.req(ctx.url, 'GET', undefined, token)).dados.itens;
const item = async (env, ctx, token = env.coord, norm = ctx.norm) => (await itens(env, ctx, token)).find(x => x.referencia === norm);
// Organização devolve a inscrição; a entidade troca o NOME do dançarino 1 (mesmo documento) e salva.
async function trocarNome(env, ctx, nome = 'Outra pessoa fictícia') {
  let i = (await env.req('/api/fase3/inscricoes/' + ctx.id, 'GET', undefined, env.coord)).dados;
  if (i.situacao !== 'pendencia') i = (await env.req('/api/fase3/inscricoes/' + ctx.id + '/devolver', 'POST', { mensagem: 'Ajuste a lista (teste)', versao: i.versao }, env.coord)).dados;
  const dados = structuredClone(i.dados); dados.dancarinos[1].nome = nome;
  return env.req('/api/fase3/inscricoes/' + ctx.id, 'PUT', { dados, versao: i.versao }, ctx.e.token);
}

test('P2-GERAL-08 (rodada 3): ENVIO ATRASADO lido para a pessoa A não vira cartão da pessoa B (409)', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await grupo(env);
  const lidoA = await item(env, ctx, ctx.e.token);
  assert.equal(lidoA.situacao, 'faltando'); assert.equal(lidoA.versao, 0);
  assert.equal((await trocarNome(env, ctx)).status, 200);
  // Reprodução do auditor: o envio lido antes da troca (versão 0, sem identidade) era aceito (201) para a pessoa B.
  const semIdentidade = await env.req(ctx.url + '/' + T, 'POST', corpo(ctx.doc), ctx.e.token);
  assert.equal(semIdentidade.status, 400, 'envio sem a identidade lida não é aceito (antes: ' + semIdentidade.status + ')');
  assert.match(lidoA.identidade, new RegExp('^' + ctx.norm + '~[0-9a-f]{16}$'));
  // Com a identidade lida antes da troca: recusado, sem gravar nada.
  const r = await env.req(ctx.url + '/' + T, 'POST', corpo(ctx.doc, { identidade: lidoA.identidade }), ctx.e.token);
  assert.equal(r.status, 409, JSON.stringify(r.dados)); assert.equal(r.dados.codigo, IDENTIDADE);
  const b = await item(env, ctx);
  assert.equal(b.situacao, 'faltando'); assert.equal(b.envios.length, 0); assert.notEqual(b.identidade, lidoA.identidade);
  assert.equal(env.db.prepare('SELECT COUNT(*) n FROM f3_documento WHERE inscricao_id=?').get(ctx.id).n, 0);
  // Relendo (identidade nova), o envio vale para a pessoa B.
  const ok = await env.req(ctx.url + '/' + T, 'POST', corpo(ctx.doc, { identidade: b.identidade }), ctx.e.token);
  assert.equal(ok.status, 201); assert.equal(ok.dados.itens.find(x => x.referencia === ctx.norm).situacao, 'em_analise');
});

test('P2-GERAL-08 (rodada 3): DEVOLUÇÃO ATRASADA do cartão da pessoa A não devolve o cartão da pessoa B (409)', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await grupo(env);
  assert.equal((await env.req(ctx.url + '/' + T, 'POST', await comIdentidade(env, ctx.id, corpo(ctx.doc), ctx.e.token), ctx.e.token)).status, 201);
  const lidoA = await item(env, ctx); // a coordenação abre o cartão de A em análise (versão 1)
  assert.equal(lidoA.situacao, 'em_analise'); assert.equal(lidoA.versao, 1);
  assert.equal((await trocarNome(env, ctx)).status, 200);
  // A entidade manda o cartão da pessoa B, que também fica em análise na versão 1.
  assert.equal((await env.req(ctx.url + '/' + T, 'POST', await comIdentidade(env, ctx.id, corpo(ctx.doc, { numero_mtg: 'MTG-NOVO' }), ctx.e.token), ctx.e.token)).status, 201);
  const b = await item(env, ctx);
  assert.equal(b.situacao, 'em_analise'); assert.equal(b.versao, 1); assert.equal(b.numero_mtg, 'MTG-NOVO');
  // Reprodução: a devolução lida para A (versão 1, sem identidade) caía no cartão de B.
  let r = await env.req(ctx.url + '/' + T + '/devolver', 'POST', { referencia: ctx.doc, versao: lidoA.versao, parecer: 'Cartão vencido (teste).' }, env.coord);
  assert.equal(r.status, 400, 'devolução sem a identidade lida não é aceita (antes: ' + r.status + ')');
  // Devolução e aprovação lidas para A: recusadas; o cartão de B segue em análise.
  r = await env.req(ctx.url + '/' + T + '/devolver', 'POST', { referencia: ctx.doc, identidade: lidoA.identidade, versao: lidoA.versao, parecer: 'Cartão vencido (teste).' }, env.coord);
  assert.equal(r.status, 409, JSON.stringify(r.dados)); assert.equal(r.dados.codigo, IDENTIDADE);
  r = await env.req(ctx.url + '/' + T + '/aprovar', 'POST', { referencia: ctx.doc, versao: lidoA.versao, documento_id: lidoA.documento_id, parecer: null }, env.coord);
  assert.equal(r.status, 409);
  const depois = await item(env, ctx);
  assert.equal(depois.situacao, 'em_analise'); assert.equal(depois.versao, 1); assert.equal(depois.parecer, null);
  const acoes = env.db.prepare("SELECT acao FROM f3_historico WHERE inscricao_id=? AND acao LIKE 'documento_%' ORDER BY rowid").all(ctx.id).map(x => x.acao);
  assert.deepEqual(acoes, ['documento_enviado', 'documento_enviado']);
});

test('P2-GERAL-08 (rodada 3): EDIÇÃO CONCORRENTE: envio atrasado e troca de nome ao mesmo tempo nunca dão cartão à pessoa B', async t => {
  const env = await iniciar(t); await env.abrir();
  for (let n = 0; n < 3; n++) {
    const ctx = await grupo(env);
    const lidoA = await item(env, ctx, ctx.e.token);
    const [envio, troca] = await Promise.all([
      env.req(ctx.url + '/' + T, 'POST', corpo(ctx.doc, { identidade: lidoA.identidade }), ctx.e.token),
      trocarNome(env, ctx, 'Pessoa trocada em paralelo ' + n),
    ]);
    assert.equal(troca.status, 200);
    assert.ok([201, 409].includes(envio.status), JSON.stringify(envio.dados));
    const b = await item(env, ctx);
    assert.equal(b.situacao, 'faltando', 'o cartão da pessoa B continua faltando');
    assert.equal(b.envios.length, 0);
    // Se o envio entrou antes da troca, ele ficou com A e a tela pede reconferência.
    assert.equal(b.reconferir, envio.status === 201);
  }
  // Dois envios com a mesma leitura (mesma versão e identidade): um entra, o outro recebe conflito.
  const ctx = await grupo(env);
  const lido = await item(env, ctx, ctx.e.token);
  const rs = await Promise.all([1, 2].map(() => env.req(ctx.url + '/' + T, 'POST', corpo(ctx.doc, { identidade: lido.identidade }), ctx.e.token)));
  assert.deepEqual(rs.map(r => r.status).sort(), [201, 409]);
  assert.equal((await item(env, ctx)).envios.length, 1);
});

test('P2-GERAL-08 (rodada 3): troca por SUBSTITUIÇÃO aprovada: leitura antiga não envia cartão para quem saiu nem para quem entrou', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício substituição atrasada'), ia = a.inscricao.id, url = '/api/fase3/inscricoes/' + ia + '/documentos';
  const sai = a.inscricao.dados.dancarinos[0].documento, normSai = sai.replace(/[^0-9a-z]/gi, '').toUpperCase();
  const lido = (await env.req(url, 'GET', undefined, a.token)).dados.itens.find(x => x.referencia === normSai);
  let r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'POST',
    { sai, entra: { nome: 'Substituto fictício atrasado', par: 'prenda', nascimento: '1999-07-20', documento: 'SUB-ATR-1' }, motivo: 'Lesão no joelho (fictício)', anexos: [] }, a.token);
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  // Quem saiu não está mais na lista vigente: 404.
  assert.equal((await env.req(url + '/' + T, 'POST', corpo(sai, { identidade: lido.identidade }), a.token)).status, 404);
  // A identidade lida para quem saiu não serve para quem entrou: 409.
  r = await env.req(url + '/' + T, 'POST', corpo('SUB-ATR-1', { identidade: lido.identidade }), a.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, IDENTIDADE);
  const novo = (await env.req(url, 'GET', undefined, env.coord)).dados.itens.find(x => x.referencia === 'SUBATR1');
  assert.equal(novo.situacao, 'faltando'); assert.equal(novo.envios.length, 0);
});

test('P2-GERAL-08 (rodada 3): situação LEGADA guardada só pelo documento não vale para ninguém e pede reconferência', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await grupo(env);
  // Simula um cartão aprovado gravado antes da chave de identidade (referência = documento normalizado, sem "~").
  const conteudo = Buffer.from(PDF, 'base64'), docId = novoId(), u = env.db.prepare("SELECT id FROM usuario WHERE perfil='coordenador' LIMIT 1").get().id;
  const ev = env.db.prepare('SELECT evento_id FROM f3_inscricao WHERE id=?').get(ctx.id).evento_id;
  env.db.prepare('INSERT INTO f3_documento(id,evento_id,inscricao_id,tipo,referencia,numero,numero_mtg,nome,mime,tamanho,sha256,conteudo,usuario_id,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(docId, ev, ctx.id, T, ctx.norm, 1, 'MTG-LEGADO', 'legado.pdf', 'application/pdf', conteudo.length, digest(conteudo), conteudo, u, now());
  env.db.prepare('INSERT INTO f3_documento_situacao(inscricao_id,tipo,referencia,evento_id,situacao,documento_id,versao,parecer,decidido_por,decidido_em,atualizado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(ctx.id, T, ctx.norm, ev, 'aprovado', docId, 1, null, u, now(), now());
  const c = await item(env, ctx);
  assert.equal(c.situacao, 'faltando', 'a aprovação legada não é associada à identidade atual');
  assert.equal(c.reconferir, true, 'a tela avisa que há cartão de dados anteriores');
  assert.equal(c.envios.length, 0);
});
