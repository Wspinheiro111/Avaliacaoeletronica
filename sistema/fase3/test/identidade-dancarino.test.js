// Reauditoria da auditoria geral, P2-GERAL-08: aprovação do cartão e autorização de menor ficam presas à IDENTIDADE do
// dançarino (documento normalizado + nome canônico + nascimento), não só ao documento. Mudou nome ou nascimento com o
// mesmo documento: o cartão volta a faltar e a autorização anterior não vale para a pessoa nova. Os envios, aprovações e
// anexos anteriores continuam guardados (imutáveis) e a troca fica no histórico.
// Cenários pedidos pelo auditor: só nome, só nascimento, troca de documento, menor para outro menor, adulto para menor,
// remoção e reinclusão, formatação irrelevante e aprovação concorrente à edição.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, dadosValidos, dancarino, PDF, comIdentidade } from './apoio.js';

const T = 'cartao_tradicionalista';
let contas = 0;
const MENOR = '2010-01-01', OUTRO_MENOR = '2011-06-15', ADULTO = '1990-05-05';

// Grupo enviado e pago; o dançarino 0 tem o documento DOC-ID-<n>, cartão aprovado e (se menor) autorização anexada.
async function cenario(env, { nascimento = MENOR, nome } = {}) {
  const k = ++contas, doc = 'ID-' + k + '.77', norm = 'ID' + k + '77';
  const dados = dadosValidos(4, 7000 + k * 10); dados.dancarinos[0] = { ...dancarino(7000 + k * 10, { nascimento, documento: doc }), ...(nome ? { nome } : {}) };
  const e = await env.novaEntidade('CTG fictício identidade ' + k, 'idt' + k + 'x');
  let i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, env.coord)).dados;
  if (nascimento === MENOR || nascimento === OUTRO_MENOR) {
    const r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: doc, nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
    assert.equal(r.status, 201, JSON.stringify(r.dados)); i = r.dados;
  }
  const url = '/api/fase3/inscricoes/' + i.id + '/documentos';
  let r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, i.id, { referencia: doc, numero_mtg: 'MTG-' + k, nome: 'cartao.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token), e.token);
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const c = r.dados.itens.find(x => x.referencia === norm);
  r = await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: doc, versao: c.versao, documento_id: c.documento_id, parecer: null }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const ctx = { e, id: i.id, doc, norm, url };
  assert.equal((await cartao(env, ctx)).situacao, 'aprovado');
  assert.equal(itemAut(await ler(env, ctx)).estado, 'ok', 'antes da troca: autorização vale');
  return ctx;
}
const ler = async (env, ctx) => (await env.req('/api/fase3/inscricoes/' + ctx.id, 'GET', undefined, env.coord)).dados;
const itemAut = i => i.conferencia.itens.find(x => x.id === 'autorizacao_menor');
const cartao = async (env, ctx, norm = ctx.norm) => (await env.req(ctx.url, 'GET', undefined, env.coord)).dados.itens.find(x => x.referencia === norm);
// Organização devolve; a entidade aplica `muda` no dançarino 0 e salva. Devolve a resposta do PUT.
async function editar(env, ctx, muda) {
  let i = await ler(env, ctx);
  if (i.situacao !== 'pendencia') i = (await env.req('/api/fase3/inscricoes/' + ctx.id + '/devolver', 'POST', { mensagem: 'Ajuste a lista (teste)', versao: i.versao }, env.coord)).dados;
  const dados = structuredClone(i.dados); muda(dados);
  return env.req('/api/fase3/inscricoes/' + ctx.id, 'PUT', { dados, versao: i.versao }, ctx.e.token);
}
async function reenviarEAprovar(env, ctx) {
  let i = (await env.req('/api/fase3/inscricoes/' + ctx.id, 'GET', undefined, ctx.e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + ctx.id + '/enviar', 'POST', { versao: i.versao }, ctx.e.token)).dados;
  return env.req('/api/fase3/inscricoes/' + ctx.id + '/aprovar', 'POST', { versao: i.versao }, env.coord);
}

test('P2-GERAL-08: chave de identidade ignora formatação e muda com nome, nascimento ou documento', async () => {
  const { chaveIdentidade } = await import('../src/conferencia.js');
  assert.equal(typeof chaveIdentidade, 'function', 'chaveIdentidade não existe');
  const a = { nome: 'Maria  da Silva ', nascimento: '2010-01-01', documento: '12.345.678-9' };
  assert.equal(chaveIdentidade(a), chaveIdentidade({ nome: 'MARIA DA SILVA', nascimento: '2010-01-01', documento: '123456789' }));
  assert.match(chaveIdentidade(a), /^123456789~[0-9a-f]{16}$/);
  assert.notEqual(chaveIdentidade(a), chaveIdentidade({ ...a, nome: 'Mária da Silva' }), 'acento é dado, não formatação');
  assert.notEqual(chaveIdentidade(a), chaveIdentidade({ ...a, nascimento: '2010-01-02' }));
  assert.notEqual(chaveIdentidade(a), chaveIdentidade({ ...a, documento: '123456780' }));
  assert.equal(chaveIdentidade({ ...a, documento: '..' }), '');
});

test('P2-GERAL-08: troca só do NOME (mesmo documento): cartão volta a faltar e a autorização não vale', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  const r = await editar(env, ctx, d => { d.dancarinos[0].nome = 'Pessoa fictícia diferente'; });
  assert.equal(r.status, 200);
  const c = await cartao(env, ctx);
  assert.equal(c.situacao, 'faltando'); assert.equal(c.reconferir, true); assert.equal(c.envios.length, 0);
  const aut = itemAut(r.dados);
  assert.equal(aut.estado, 'pendencia'); assert.deepEqual(aut.faltando, [ctx.norm]);
  const anexo = r.dados.anexos.find(a => a.tipo === 'autorizacao_menor');
  assert.equal(anexo.referencia, ctx.norm); assert.equal(anexo.identidade_atual, false, 'o anexo continua guardado, marcado como de dados anteriores');
  const hist = (await env.req('/api/fase3/inscricoes/' + ctx.id + '/historico', 'GET', undefined, env.coord)).dados;
  const h = hist.find(x => x.acao === 'identidade_alterada');
  assert.ok(h, 'troca de identidade registrada no histórico');
  assert.equal(h.detalhe.documento, ctx.norm); assert.deepEqual(h.detalhe.campos, ['nome']);
  assert.equal(h.detalhe.cartoes_anteriores[0].situacao, 'aprovado'); assert.equal(h.detalhe.autorizacoes_anteriores, 1);
});

test('P2-GERAL-08: troca só do NASCIMENTO (continua menor): autorização anterior não vale e o cartão volta a faltar', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  const r = await editar(env, ctx, d => { d.dancarinos[0].nascimento = OUTRO_MENOR; });
  assert.equal(itemAut(r.dados).estado, 'pendencia');
  assert.equal((await cartao(env, ctx)).situacao, 'faltando');
});

test('P2-GERAL-08: troca do DOCUMENTO: o novo documento começa sem cartão e sem autorização', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  const r = await editar(env, ctx, d => { d.dancarinos[0].documento = 'NOVO-' + ctx.doc; });
  const novo = 'NOVO' + ctx.norm;
  assert.equal((await cartao(env, ctx, novo)).situacao, 'faltando');
  assert.equal(await cartao(env, ctx), undefined, 'documento antigo saiu da lista');
  assert.deepEqual(itemAut(r.dados).faltando, [novo]);
});

test('P2-GERAL-08: MENOR trocado por OUTRO MENOR com o mesmo documento: a inscrição NÃO é aprovada com a autorização antiga', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  await editar(env, ctx, d => { d.dancarinos[0].nome = 'Outra criança fictícia'; d.dancarinos[0].nascimento = OUTRO_MENOR; });
  let r = await reenviarEAprovar(env, ctx);
  assert.equal(r.status, 422, 'aprovação final recusada: ' + JSON.stringify(r.dados).slice(0, 200));
  assert.equal(itemAut(r.dados.conferencia ? r.dados : await ler(env, ctx)).estado, 'pendencia');
  // Com a autorização da pessoa nova, aprova.
  const i = await ler(env, ctx);
  r = await env.req('/api/fase3/inscricoes/' + ctx.id + '/devolver', 'POST', { mensagem: 'Anexe a autorização da nova pessoa', versao: i.versao }, env.coord);
  r = await env.req('/api/fase3/inscricoes/' + ctx.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: ctx.doc, nome: 'aut2.pdf', mime: 'application/pdf', conteudo: PDF, versao: r.dados.versao }, ctx.e.token);
  assert.equal(r.status, 201); assert.equal(itemAut(r.dados).estado, 'ok');
  r = await reenviarEAprovar(env, ctx);
  assert.equal(r.status, 200, JSON.stringify(r.dados).slice(0, 300));
});

test('P2-GERAL-08: ADULTO passa a MENOR com o mesmo documento: exige autorização e reconferência do cartão', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env, { nascimento: ADULTO });
  const r = await editar(env, ctx, d => { d.dancarinos[0].nascimento = MENOR; });
  assert.equal(itemAut(r.dados).estado, 'pendencia');
  assert.equal((await cartao(env, ctx)).situacao, 'faltando');
  assert.equal((await reenviarEAprovar(env, ctx)).status, 422);
});

test('P2-GERAL-08: remoção e reinclusão: com os MESMOS dados a aprovação volta a valer; com dados diferentes, não', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  let original;
  let r = await editar(env, ctx, d => { original = d.dancarinos.shift(); d.dancarinos.push(dancarino(9900, { documento: 'TMP-' + ctx.doc })); });
  assert.equal(r.status, 200); assert.equal(await cartao(env, ctx), undefined);
  r = await editar(env, ctx, d => { d.dancarinos[d.dancarinos.length - 1] = { ...original }; });
  assert.equal((await cartao(env, ctx)).situacao, 'aprovado', 'mesma pessoa (mesmo documento, nome e nascimento): o cartão aprovado é dela');
  assert.equal(itemAut(r.dados).estado, 'ok');
  r = await editar(env, ctx, d => { d.dancarinos.pop(); d.dancarinos.push(dancarino(9900, { documento: 'TMP-' + ctx.doc })); });
  r = await editar(env, ctx, d => { d.dancarinos[d.dancarinos.length - 1] = { ...original, nome: 'Reincluída com outro nome' }; });
  assert.equal((await cartao(env, ctx)).situacao, 'faltando');
  assert.equal(itemAut(r.dados).estado, 'pendencia');
});

test('P2-GERAL-08: mudança só de FORMATAÇÃO (espaços, maiúsculas, pontuação do documento) não invalida nada', async t => {
  const env = await iniciar(t); await env.abrir();
  const ctx = await cenario(env);
  const r = await editar(env, ctx, d => { const x = d.dancarinos[0]; x.nome = '  ' + x.nome.toUpperCase().replace(/ /g, '   ') + ' '; x.documento = ctx.norm.split('').join(' '); });
  assert.equal(r.status, 200);
  assert.equal((await cartao(env, ctx)).situacao, 'aprovado');
  assert.equal(itemAut(r.dados).estado, 'ok');
  const hist = (await env.req('/api/fase3/inscricoes/' + ctx.id + '/historico', 'GET', undefined, env.coord)).dados;
  assert.ok(!hist.some(x => x.acao === 'identidade_alterada'));
});

test('P2-GERAL-08: aprovação do cartão CONCORRENTE à troca de identidade nunca aprova a pessoa nova', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const ordem of ['aprovar_depois', 'simultaneo']) {
    const ctx = await cenario(env, { nascimento: ADULTO });
    // Novo cartão do mesmo dançarino em análise (a coordenação devolveu o anterior? não: usamos outro dançarino do grupo).
    const doc2 = (await ler(env, ctx)).dados.dancarinos[1].documento, norm2 = doc2.replace(/[^0-9a-z]/gi, '').toUpperCase();
    let r = await env.req(ctx.url + '/' + T, 'POST', await comIdentidade(env, ctx.id, { referencia: doc2, numero_mtg: 'MTG-X', nome: 'c.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, ctx.e.token), ctx.e.token);
    const lido = r.dados.itens.find(x => x.referencia === norm2);
    assert.equal(lido.situacao, 'em_analise');
    const aprovar = () => env.req(ctx.url + '/' + T + '/aprovar', 'POST', { referencia: doc2, versao: lido.versao, documento_id: lido.documento_id, parecer: null }, env.coord);
    const trocar = () => editar(env, ctx, d => { d.dancarinos[1].nome = 'Pessoa trocada durante a análise'; });
    if (ordem === 'aprovar_depois') { assert.equal((await trocar()).status, 200); r = await aprovar(); assert.equal(r.status, 409, 'a aprovação lida antes da troca é recusada'); }
    else { const [a, b] = await Promise.all([aprovar(), trocar()]); assert.ok([200, 409].includes(a.status)); assert.equal(b.status, 200); }
    const c = await cartao(env, ctx, norm2);
    assert.equal(c.situacao, 'faltando', ordem + ': a pessoa nova não herda aprovação');
  }
});
