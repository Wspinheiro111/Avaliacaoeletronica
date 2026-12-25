// Tela 08 — revisor por quesito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validas } from '../../fase1/src/calculo.js';
import { triagem, aplicarDesvios, indicadores } from '../src/revisao.js';
import { criarVerificador } from '../src/contexto.js';
import { conferirLiberacao } from '../src/revisao.js';
import { iniciar, novaApresentacao, enviarTodas, SEGREDO, configRodeio } from './apoio.js';

const ficha = (dados, extra = {}) => ({ escala_id: 'e1', hash: 'h1', desvio: 0, snapshot: { dados, regra: extra.regra }, ...extra });
const unidade = (completa = true, n = 3) => ({ completa, fichas: Array.from({ length: n }) });

test('Triagem: desvio só com unidade completa e limite configurado; id estável por ficha e hash', () => {
  const f = ficha({ itens: [] }, { desvio: -0.11 });
  assert.equal(triagem('correcao', f, unidade(), null).length, 0);
  assert.equal(triagem('correcao', f, unidade(false), 0.1).length, 0);
  assert.equal(triagem('correcao', f, unidade(true, 1), 0.1).length, 0);
  const [p] = triagem('correcao', f, unidade(), 0.1);
  assert.equal(p.tipo, 'desvio'); assert.equal(p.gravidade, 'urgente');
  assert.equal(triagem('correcao', { ...f, desvio: 0.1 }, unidade(), 0.1).length, 0, 'igual ao limite não é pendência');
  assert.equal(triagem('correcao', f, unidade(), 0.1)[0].id, p.id);
  assert.notEqual(triagem('correcao', { ...f, hash: 'h2' }, unidade(), 0.1)[0].id, p.id);
});

test('Triagem por quesito: nota máxima, descritivos, tradicionalidade, valorização e itens com desconto', () => {
  const itens = Array.from({ length: 9 }, (_, i) => ({ valor: i === 8 ? 4 : 3.8, descritivo: i < 3 ? 'ok' : '' }));
  const tipos = triagem('interpretacao', ficha({ itens, tradicionalidade: 0.05 }, { snapshot: { dados: { itens, tradicionalidade: 0.05 }, regra: { maximo: 4 } } }), unidade(), null).map(x => x.tipo).sort();
  assert.deepEqual(tipos, ['descritivo_ausente', 'nota_maxima', 'tradicionalidade']);
  const completo = Array.from({ length: 9 }, () => ({ valor: 3.8, descritivo: 'ok' }));
  assert.equal(triagem('interpretacao', ficha({ itens: completo, tradicionalidade: 0 }), unidade(), null).length, 0);
  assert.equal(triagem('harmonia', ficha({ itens: [], valorizacao: 0.02 }), unidade(), null)[0].tipo, 'valorizacao');
  const regra = { itens: [{ max: 3 }, { max: 2 }, { max: 3 }, { max: 2 }] };
  const ind = [{ valor: 3, descritivo: '' }, { valor: 1.5, descritivo: '' }, { valor: 2.5, descritivo: 'motivo' }, { valor: 2, descritivo: '' }];
  const [p] = triagem('indumentaria', ficha({ itens: ind }, { snapshot: { dados: { itens: ind }, regra } }), unidade(), null);
  assert.equal(p.tipo, 'descritivo_ausente'); assert.equal(p.detalhe, 'Itens 2');
  assert.equal(triagem('entrada', ficha({ itens: [{ valor: 10, descritivo: '' }] }), unidade(), null).length, 0);
});

test('Triagem da valorização (auditoria da23173, 12): o detalhe lembra o que o painel oficial condiciona aos descontos', () => {
  const nomes = ['Má disposição do grupo de dança na sala', 'Erro de Par', 'Outros'];
  const detalhe = (comDesconto, extra = {}) => triagem('harmonia', ficha({}, { snapshot: { ficha: nomes.map(item => ({ item })), dados: { valorizacao: 0.01, justificativaValorizacao: 'Evolução clara', itens: nomes.map((_, i) => ({ estado: i === comDesconto ? 'desconto' : 'zero' })), ...extra } } }), unidade(), null)[0].detalhe;
  assert.match(detalhe(0), /^Evolução clara · Com desconto em “Má disposição do grupo de dança na sala”.*até 0,015/);
  assert.match(detalhe(1), /^Evolução clara · Há desconto por erro individual ou de par/);
  assert.equal(detalhe(2), 'Evolução clara');
  assert.equal(detalhe(null, { justificativaValorizacao: '' }), '');
});

test('HTTP: escopo do revisor, fila de pendências, devolução, liberação e histórico imutável', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env, ri = tokens['rev-interpretacao'], rc = tokens['rev-correcao'];
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo revisão');
  const base = '/api/fase2/revisao/' + m.id;

  // Escopo e permissões.
  assert.equal((await req('/api/fase2/revisao', 'GET', null, tokens.a1)).status, 403);
  assert.equal((await req(base + '?quesito=correcao', 'GET', null, ri)).status, 404);
  assert.equal((await req(base, 'GET', null, tokens.coord)).status, 400);
  assert.equal((await req(base + '?quesito=interpretacao', 'GET', null, tokens.coord)).status, 200);
  assert.equal((await req(base + '/acoes', 'POST', { acao: 'comentar', texto: 'x' }, tokens.coord)).status, 403);
  assert.equal((await req('/api/fase2/revisao/nao-existe', 'GET', null, ri)).status, 404);
  let p = (await req(base, 'GET', null, ri)).dados;
  assert.equal(p.estado, 'avaliando');
  assert.equal(p.unidades.length, 3);
  assert.equal((await req(base + '/liberar', 'POST', { manifesto_hash: m.hash, versao: p.versao }, ri)).status, 409);

  const dancas = m.dancas.map(d => d.id);
  await enviarTodas(env, m, s => {
    if (s.quesito !== 'interpretacao') return {};
    const d = dancas.indexOf(s.danca_id);
    if (s.usuario_id === 'i4' && d === 0) return { interp: 3.5, semDescritivo: [4, 5, 6] };
    if (s.usuario_id === 'i3' && d === 1) return { tradicionalidade: 0.05 };
    if (s.usuario_id === 'i5' && d === 2) return { interp: [3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 3.9, 4], semDescritivo: [9] };
    return {};
  });

  p = (await req(base, 'GET', null, ri)).dados;
  const texto = JSON.stringify(p);
  for (const s of m.esperado.filter(x => x.quesito !== 'interpretacao')) assert.ok(!texto.includes(s.id), 'revisor não vê ficha de outro quesito');
  assert.ok(!texto.includes('assinatura_individual') && !texto.includes('"snapshot"'), 'snapshot bruto não sai');
  assert.equal(p.estado, 'pendencias');
  assert.deepEqual(p.pendencias.map(x => x.tipo).sort(), ['descritivo_ausente', 'desvio', 'nota_maxima', 'tradicionalidade']);
  const d1 = p.unidades[0];
  const i4 = d1.fichas.find(f => f.usuario_id === 'i4');
  assert.equal(i4.desvio, -0.32); assert.equal(d1.media, 3.82);
  assert.equal(i4.detalhe.descritivos.preenchidos, 6);
  assert.equal(i4.nota, 3.5);

  // Descarte previsto igual ao da prévia oficial da fase 1 (mesma função validas, mesmas fichas).
  const prev = (await req('/api/apresentacoes/' + m.id + '/previa', 'POST', { tpo: 0, reg: 0, justificativa: 'conferência' }, tokens.coord)).dados;
  for (const [i, u] of p.unidades.entries()) {
    const oficiais = prev.detalhes[i].quesitos.interpretacao.filter(x => x.descartada).map(x => x.id).sort();
    assert.deepEqual([...u.descarte].sort(), oficiais);
    assert.deepEqual(u.fichas.map(f => f.descartePrevisto), validas(u.fichas.map(f => f.nota)).map(x => x.descartada));
  }

  // Correção: o revisor de outro quesito vê só as suas fichas.
  const pc = (await req(base, 'GET', null, rc)).dados;
  assert.equal(pc.quesito, 'correcao'); assert.equal(pc.unidades.flatMap(u => u.fichas).length, 6); assert.equal(pc.estado, 'pronto');

  // Ações: toda ação leva a versão do painel conferido (P2-F2-05/09).
  const versao = async () => (await req(base, 'GET', null, ri)).dados.versao;
  const acao = async b => req(base + '/acoes', 'POST', { versao: await versao(), ...b }, ri);
  const liberar = async b => req(base + '/liberar', 'POST', { versao: await versao(), ...b }, ri);
  assert.equal((await acao({ acao: 'manter', pendencia_id: p.pendencias[0].id })).status, 400);
  assert.equal((await acao({ acao: 'manter', pendencia_id: 'x'.repeat(64), texto: 'ok' })).status, 409);
  assert.equal((await acao({ acao: 'apagar', texto: 'x' })).status, 400);
  assert.equal((await acao({ acao: 'comentar', escala_id: m.esperado.find(s => s.quesito === 'correcao').id, texto: 'x' })).status, 404);
  assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'Rever no vídeo e completar descritivos 4 a 6' })).status, 201);
  assert.equal((await acao({ acao: 'devolver', escala_id: i4.escala_id, texto: 'de novo' })).status, 409);
  p = (await req(base, 'GET', null, ri)).dados;
  assert.equal(p.estado, 'devolvido'); assert.equal(p.devolvidas.length, 1);
  assert.equal((await liberar({ manifesto_hash: m.hash })).status, 409);
  // P2-F2-04: o revisor não pode registrar confirmação do avaliador (depende de D3); só retirar a própria devolução.
  for (const a of ['confirmar_avaliador', 'encerrar_devolucao']) {
    const r = await acao({ acao: a, escala_id: i4.escala_id, texto: 'Avaliador manteve a nota' });
    assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3');
  }
  assert.equal((await acao({ acao: 'comentar', texto: 'Comentário geral do revisor' })).status, 201);
  assert.equal((await acao({ acao: 'retirar_devolucao', escala_id: i4.escala_id, texto: 'Revisor desiste da devolução após rever o vídeo' })).status, 201);
  assert.equal((await acao({ acao: 'retirar_devolucao', escala_id: i4.escala_id, texto: 'de novo' })).status, 409);
  for (const x of p.pendencias) assert.equal((await acao({ acao: 'manter', pendencia_id: x.id, texto: 'Conferido no vídeo: ' + x.tipo })).status, 201);
  assert.equal((await acao({ acao: 'manter', pendencia_id: p.pendencias[0].id, texto: 'repetido' })).status, 409);
  p = (await req(base, 'GET', null, ri)).dados;
  assert.equal(p.estado, 'pronto'); assert.equal(p.abertas, 0);

  // Liberação.
  assert.equal((await liberar({ manifesto_hash: 'outro' })).status, 409);
  assert.equal((await req(base + '/liberar', 'POST', { manifesto_hash: m.hash }, ri)).status, 400, 'sem versão do painel');
  assert.equal((await req(base + '/liberar', 'POST', {}, ri)).status, 400);
  const lib = await liberar({ manifesto_hash: m.hash });
  assert.equal(lib.status, 201, JSON.stringify(lib.dados));
  assert.equal((await liberar({ manifesto_hash: m.hash })).status, 409);
  assert.equal((await acao({ acao: 'comentar', texto: 'depois' })).status, 409);
  p = (await req(base, 'GET', null, ri)).dados;
  assert.equal(p.estado, 'liberado'); assert.equal(p.liberacao.valida, true);
  assert.equal(p.historico.length, 1 + 1 + 1 + 4);
  const retirada = p.historico.find(a => a.acao === 'retirar_devolucao');
  assert.equal(retirada.autoria, 'revisor'); assert.match(retirada.rotulo, /sem confirmação do avaliador/);
  assert.equal(retirada.usuario, 'Revisor interpretacao');
  assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao LIKE 'f2_revisao_%'").get().n, 7);
  assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao='f2_liberar_quesito'").get().n, 1);
  assert.throws(() => db.prepare('UPDATE f2_revisao_acao SET texto=?').run('x'), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM f2_liberacao').run(), /imutável/);
  const verificar = criarVerificador(db, SEGREDO);
  assert.equal(conferirLiberacao(db, 'demo', verificar, lib.dados.id).valida, true);

  // Revisor desligado (música): dispensado; ações recusadas mesmo para revisor existente do quesito.
  const mapa = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados.mapa[0];
  assert.equal(mapa.quesitos.musica.estado, 'dispensado');
  assert.equal(mapa.quesitos.interpretacao.estado, 'liberado');
  assert.equal(mapa.quesitos.correcao.estado, 'pronto');

  // Adulteração posterior de uma ficha liberada invalida a liberação.
  const alvo = d1.fichas[0].escala_id;
  db.exec('DROP TRIGGER registro_imutavel');
  db.prepare('UPDATE registro_enviado SET payload=? WHERE escala_id=?').run('{}', alvo);
  p = (await req(base, 'GET', null, ri)).dados;
  assert.equal(p.estado, 'integridade'); assert.equal(p.liberacao.valida, false);
  assert.ok(p.pendencias.some(x => x.tipo === 'integridade' && x.escala_id === alvo));
  assert.equal(conferirLiberacao(db, 'demo', verificar, lib.dados.id).valida, false);
  const al = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados.alertas;
  assert.ok(al.some(a => a.tipo === 'integridade' && a.quesito === 'interpretacao'));
});

test('HTTP: revisor desligado recusa ações; sessão revogada não grava; integridade não se resolve com "manter"', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env;
  const c = configRodeio(); c.quesitos.harmonia.revisor = false;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: c }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo desligado');
  await enviarTodas(env, m);
  const base = '/api/fase2/revisao/' + m.id;
  assert.equal((await req(base, 'GET', null, tokens['rev-harmonia'])).dados.estado, 'dispensado');
  const vh = (await req(base, 'GET', null, tokens['rev-harmonia'])).dados.versao;
  assert.equal((await req(base + '/acoes', 'POST', { acao: 'comentar', texto: 'x', versao: vh }, tokens['rev-harmonia'])).status, 409);
  assert.equal((await req(base + '/liberar', 'POST', { manifesto_hash: m.hash, versao: vh }, tokens['rev-harmonia'])).status, 409);

  const alvo = m.esperado.find(s => s.quesito === 'correcao').id;
  db.exec('DROP TRIGGER registro_imutavel');
  db.prepare('UPDATE registro_enviado SET payload=? WHERE escala_id=?').run('{}', alvo);
  const p = (await req(base, 'GET', null, tokens['rev-correcao'])).dados;
  const integ = p.pendencias.find(x => x.tipo === 'integridade');
  assert.equal(p.estado, 'integridade');
  assert.equal((await req(base + '/acoes', 'POST', { acao: 'manter', pendencia_id: integ.id, texto: 'ignorar', versao: p.versao }, tokens['rev-correcao'])).status, 409);
  assert.equal((await req(base + '/acoes', 'POST', { acao: 'devolver', escala_id: alvo, texto: 'x', versao: p.versao }, tokens['rev-correcao'])).status, 409);

  db.prepare("DELETE FROM sessao WHERE usuario_id='rev-correcao'").run();
  assert.equal((await req(base + '/acoes', 'POST', { acao: 'comentar', texto: 'x', versao: p.versao }, tokens['rev-correcao'])).status, 401);
  assert.equal(db.prepare("SELECT count(*) n FROM f2_revisao_acao WHERE usuario_id='rev-correcao'").get().n, 0);
});

// Achados do Codex no PR #11 (P2).
test('Desvio: o limite compara o valor sem arredondar; só a exibição usa 3 casas', () => {
  const fichas = [3.9, 3.712, 3.712, 3.712, 3.712].map((nota, i) => ({ escala_id: 'e' + i, hash: 'h' + i, nota, snapshot: { dados: { itens: [] } } }));
  aplicarDesvios(fichas);
  assert.equal(fichas[0].desvio, 0.15, 'exibição arredondada a 3 casas');
  assert.ok(fichas[0].desvioExato > 0.1503 && fichas[0].desvioExato < 0.1505);
  assert.ok(!Object.keys(fichas[0]).includes('desvioExato') && !JSON.stringify(fichas[0]).includes('desvioExato'), 'não vaza na API');
  const un = { completa: true, fichas };
  assert.equal(triagem('interpretacao', fichas[0], un, 0.15).filter(p => p.tipo === 'desvio').length, 1, 'excede 0,150 por menos de meio milésimo');
  assert.equal(triagem('interpretacao', fichas[0], un, 0.151).filter(p => p.tipo === 'desvio').length, 0);
});

test('Revisão de música: a ocorrência chega ao revisor com identificação e descritivo', () => {
  const snap = { dados: { itens: [{ estado: 'desconto', ocorrencias: [{ valor: 0.05, instrumento: 'Gaita', parte: 'Segunda', compasso: '12', descritivo: 'Entrada fora do tempo' }] }, { estado: 'zero', ocorrencias: [] }], parecer: 'x' }, ficha: [{ item: 'Melodias' }, { item: 'Letra' }] };
  const [d] = indicadores('musica', snap).descontos;
  assert.equal(d.item, 'Melodias'); assert.equal(d.valor, 0.05);
  assert.equal(d.quem, 'Gaita · Segunda · 12');
  assert.equal(d.descritivo, 'Entrada fora do tempo');
  const h = indicadores('harmonia', { dados: { itens: [{ ocorrencias: [{ valor: 0.01, quem: 'Par 3' }], descritivo: 'texto do item' }] }, ficha: [{ item: 'X' }] }).descontos[0];
  assert.equal(h.quem, 'Par 3'); assert.equal(h.descritivo, 'texto do item', 'Correção/Harmonia seguem iguais');
});
