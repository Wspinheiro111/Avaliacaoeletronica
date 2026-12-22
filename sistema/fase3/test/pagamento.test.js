// Auditoria da23173 (04, P2): a confirmação do pagamento grava o valor. O total arrecadado usa o que foi pago (não a taxa
// de hoje) e a diferença, quando a taxa fica maior que o valor pago, volta como pendência e impede aprovar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularQuitacao, conferir } from '../src/conferencia.js';
import { iniciar, configExemplo, dadosValidos } from './apoio.js';

const TAXA_NOVA = { grupo: 50000, porDancarino: 3000 }; // 4 dançarinos: de R$ 380,00 para R$ 620,00
const itemPagamento = i => i.conferencia.itens.find(x => x.id === 'pagamento');
const semNbsp = s => s?.replace(/\u00a0/g, ' ');

// Inscrição enviada com 4 dançarinos (taxa de R$ 380,00) e o comando curto de cada passo.
async function enviada(t, base = 500) {
  const env = await iniciar(t); await env.abrir();
  const e = await env.novaEntidade();
  let i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  const url = '/api/fase3/inscricoes/' + i.id;
  const passo = async (sub, metodo, corpo, token, esperado = 200) => {
    const r = await env.req(url + sub, metodo, { ...corpo, versao: i.versao }, token);
    assert.equal(r.status, esperado, sub + ' ' + JSON.stringify(r.dados).slice(0, 300));
    if (esperado === 200) i = r.dados;
    return r.dados;
  };
  const p = {
    salvar: n => passo('', 'PUT', { dados: dadosValidos(n, base) }, e.token),
    enviar: () => passo('/enviar', 'POST', {}, e.token),
    confirmar: () => passo('/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total }, env.coord),
    pagar: (corpo, esperado) => passo('/pagamento', 'POST', corpo, env.coord, esperado),
    devolver: () => passo('/devolver', 'POST', { mensagem: 'Ajuste a lista de dançarinos.' }, env.coord),
    aprovar: esperado => passo('/aprovar', 'POST', {}, env.coord, esperado),
  };
  await p.salvar(4); await p.enviar();
  return { env, e, p, get i() { return i; },
    ler: async (token = env.coord) => (await env.req(url, 'GET', undefined, token)).dados,
    numeros: async () => (await env.req('/api/fase3/gestao', 'GET', undefined, env.coord)).dados,
    pagamentos: async () => (await env.req(url + '/historico', 'GET', undefined, env.coord)).dados.filter(h => h.acao === 'pagamento').map(h => h.detalhe),
    mudarTaxa: async (taxas, versao = 1) => assert.equal((await env.req('/api/fase3/config', 'PUT', { versao, config: configExemplo({ taxas }) }, env.coord)).status, 200) };
}

test('Quitação: falta, sobra, isenção e pagamento não confirmado', () => {
  assert.deepEqual(calcularQuitacao('confirmado', 46000, 38000), { devido: 46000, pago: 38000, falta: 8000, aMais: 0 });
  assert.deepEqual(calcularQuitacao('confirmado', 38000, 46000), { devido: 38000, pago: 46000, falta: 0, aMais: 8000 });
  assert.deepEqual(calcularQuitacao('comprovante_enviado', 38000, null), { devido: 38000, pago: 0, falta: 38000, aMais: 0 });
  assert.deepEqual(calcularQuitacao('isento', 38000, null), { devido: 0, pago: 0, falta: 0, aMais: 0 });
  const pag = (pagamento, quitacao) => conferir(dadosValidos(4), undefined, { pagamento, quitacao }).itens.find(x => x.id === 'pagamento');
  assert.deepEqual([pag('confirmado', calcularQuitacao('confirmado', 46000, 38000))].map(x => [x.estado, semNbsp(x.detalhe)]), [['pendencia', 'pago R$ 380,00 de R$ 460,00, falta R$ 80,00']]);
  assert.equal(pag('confirmado', calcularQuitacao('confirmado', 38000, 38000)).estado, 'ok');
  assert.equal(pag('isento', calcularQuitacao('isento', 38000, null)).estado, 'ok');
  assert.equal(pag('pendente', calcularQuitacao('pendente', 0, null)).estado, 'pendencia', 'taxa zero ainda depende da confirmação');
});

test('da23173 (04) A: mudar a tabela depois não reescreve o que já foi pago nem cobra de novo quem foi aprovado', async t => {
  const c = await enviada(t);
  await c.p.confirmar(); await c.p.aprovar();
  await c.mudarTaxa(TAXA_NOVA);
  const g = await c.numeros();
  assert.deepEqual([g.numeros.valorPago, g.numeros.valorTotal], [38000, 38000]);
  assert.deepEqual(g.inscricoes.map(x => [x.taxa, x.pago, x.falta]), [[38000, 38000, 0]]);
  for (const token of [c.env.coord, c.e.token]) {
    const i = await c.ler(token);
    assert.equal(i.situacao, 'aprovada'); assert.equal(i.taxa.total, 38000);
    assert.equal(itemPagamento(i).estado, 'ok'); assert.deepEqual(i.conferencia_mudou_desde_aprovacao, []);
  }
});

test('da23173 (04) A: taxa que sobe antes da aprovação deixa só a diferença pendente, e confirmar a diferença libera', async t => {
  const c = await enviada(t);
  await c.p.pagar({ situacao: 'confirmado', valor: 38000 });
  assert.equal(c.i.conferencia.podeAprovar, true);
  await c.mudarTaxa(TAXA_NOVA);
  let g = await c.numeros();
  assert.deepEqual([g.numeros.valorPago, g.numeros.valorTotal, g.numeros.comPendencia], [38000, 62000, 1]);
  assert.deepEqual(g.inscricoes.map(x => [x.pagamento, x.taxa, x.pago, x.falta]), [['confirmado', 62000, 38000, 24000]]);
  const i = await c.ler(c.e.token);
  assert.deepEqual([i.quitacao.pago, i.quitacao.falta, i.quitacao.reconstruido], [38000, 24000, false]);
  assert.equal(semNbsp(itemPagamento(i).detalhe), 'pago R$ 380,00 de R$ 620,00, falta R$ 240,00');
  const recusa = await c.p.aprovar(422); assert.equal(recusa.codigo, 'W9_FASE3_CONFERENCIA');

  await c.p.pagar({ situacao: 'confirmado', valor: 62000 }); await c.p.aprovar();
  g = await c.numeros(); assert.deepEqual([g.numeros.valorPago, g.numeros.valorTotal], [62000, 62000]);
  assert.deepEqual((await c.pagamentos()).map(d => [d.antes, d.depois, d.valor_anterior, d.valor, d.config_versao]),
    [['pendente', 'confirmado', 0, 38000, 1], ['confirmado', 'confirmado', 38000, 62000, 2]]);
});

test('da23173 (04) B: grupo que pagou por 4 e voltou com 8 não é aprovado sem a diferença', async t => {
  const c = await enviada(t);
  await c.p.confirmar(); await c.p.devolver();
  await c.p.salvar(8);
  assert.equal(c.i.quitacao.falta, 8000, 'a entidade já vê a diferença ao salvar'); assert.equal(c.i.conferencia.podeEnviar, true, 'pendência não impede reenviar');
  await c.p.enviar();
  await c.p.aprovar(422);
  assert.equal((await c.numeros()).numeros.valorPago, 38000);
  await c.p.pagar({ situacao: 'confirmado', valor: 46000 }); await c.p.aprovar();
  assert.equal((await c.numeros()).numeros.valorPago, 46000);
});

test('da23173 (04): grupo que diminui mostra o que pagou a mais e pode ser aprovado', async t => {
  const c = await enviada(t);
  await c.p.devolver(); await c.p.salvar(8); await c.p.enviar();
  await c.p.confirmar(); await c.p.devolver(); await c.p.salvar(4); await c.p.enviar();
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.falta, c.i.quitacao.aMais], [46000, 0, 8000]);
  assert.equal(semNbsp(itemPagamento(c.i).detalhe), 'pago R$ 460,00, R$ 80,00 acima da taxa');
  await c.p.aprovar();
  assert.equal((await c.numeros()).numeros.valorPago, 46000);
});

test('da23173 (04): confirmação com valor diferente do que vale agora é recusada; valor só cabe na confirmação', async t => {
  const c = await enviada(t);
  await c.mudarTaxa(TAXA_NOVA); // a tela da organização ainda mostra R$ 380,00
  const r = await c.p.pagar({ situacao: 'confirmado', valor: 38000 }, 409);
  assert.equal(r.codigo, 'W9_FASE3_CONFLITO');
  assert.equal((await c.ler()).pagamento, 'pendente'); assert.deepEqual(await c.pagamentos(), []);
  for (const corpo of [{ situacao: 'isento', valor: 62000 }, { situacao: 'pendente', valor: 0 }, { situacao: 'confirmado', valor: '62000' },
    { situacao: 'confirmado', valor: -1 }, { situacao: 'confirmado', valor: null }, { situacao: 'confirmado', valor: 1.5 }, { situacao: 'confirmado' }, { situacao: 'confirmado', valor: 62000, outro: 1 }, { valor: 62000 }]) await c.p.pagar(corpo, 400);

  await c.p.pagar({ situacao: 'confirmado', valor: 62000 }); await c.p.pagar({ situacao: 'pendente' });
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.falta], [0, 62000], 'voltar a pendente desfaz o valor pago');
  await c.p.pagar({ situacao: 'isento' });
  const g = await c.numeros(); assert.deepEqual([g.numeros.valorPago, g.numeros.valorTotal, g.inscricoes[0].falta], [0, 0, 0]);
  await c.p.aprovar();
});

// Confirmação gravada pela versão anterior do sistema: o histórico só tem a situação, sem o valor.
async function confirmarSemValor(c) {
  const { env, i } = c, u = env.db.prepare("SELECT id,evento_id FROM usuario WHERE login='coord'").all()[0], em = new Date().toISOString();
  env.db.prepare("UPDATE f3_inscricao SET pagamento='confirmado', versao=versao+1 WHERE id=?").run(i.id);
  env.db.prepare('INSERT INTO f3_historico(evento_id,inscricao_id,usuario_id,perfil,acao,detalhe,em) VALUES(?,?,?,?,?,?,?)')
    .run(u.evento_id, i.id, u.id, 'coordenador', 'pagamento', JSON.stringify({ antes: 'pendente', depois: 'confirmado' }), em);
  i.versao++;
}

test('da23173 (04): confirmação antiga, sem valor gravado, é refeita pelo que valia na hora', async t => {
  const c = await enviada(t);
  await confirmarSemValor(c);
  await c.mudarTaxa(TAXA_NOVA); await c.p.devolver(); await c.p.salvar(8); await c.p.enviar();
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.falta, c.i.quitacao.reconstruido], [38000, 74000 - 38000, true]);
  // Reauditoria do PR 24 (04): a conferência e a lista dizem que o valor é calculado; não é prova do que foi recebido.
  const item = () => c.i.conferencia.itens.find(x => x.id === 'pagamento');
  assert.match(item().detalhe, /^pago R\$\s380,00 \(calculado, confira o comprovante\) de R\$\s740,00, falta R\$\s360,00$/);
  let g = await c.numeros(); assert.equal(g.numeros.valorPago, 38000); assert.equal(g.inscricoes[0].reconstruido, true);
  await c.p.aprovar(422);
  await c.p.pagar({ situacao: 'confirmado', valor: 74000 });
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.falta, c.i.quitacao.reconstruido], [74000, 0, false]);
  assert.equal(item().detalhe, null); g = await c.numeros(); assert.equal(g.inscricoes[0].reconstruido, false);
  await c.p.aprovar();
});

test('Reauditoria do PR 24 (04): confirmação antiga sem diferença não bloqueia, avisa que é cálculo e pode ser gravada depois de conferida', async t => {
  const c = await enviada(t);
  await confirmarSemValor(c); await c.p.devolver(); await c.p.enviar();
  const item = () => c.i.conferencia.itens.find(x => x.id === 'pagamento');
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.falta, c.i.quitacao.reconstruido, item().estado], [38000, 0, true, 'ok']);
  assert.match(item().detalhe, /^pago R\$\s380,00 \(calculado, confira o comprovante\)$/);
  await c.p.pagar({ situacao: 'confirmado', valor: 38000 });
  assert.deepEqual([c.i.quitacao.pago, c.i.quitacao.reconstruido, item().detalhe], [38000, false, null]);
  await c.p.aprovar();
});
