// Lógica pura do cliente (sem navegador): setas de movimento com relógio controlado e estado da ligação ao vivo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarMovimentos, VALIDADE_MS } from '../public/movimento.js';
import { estadoLigacao, painelValido, silencioExcessivo, SEM_SINAL_MS, SILENCIO_MS } from '../public/ligacao.js';

const L = (...pos) => pos.map(([chave, posicao]) => ({ chave, posicao }));

test('P3-F2-16: seta expira na fronteira exata de 60 s (59 visível, 60 e 61 expirada)', () => {
  assert.equal(VALIDADE_MS, 60000);
  const m = criarMovimentos();
  const t0 = 1_000_000;
  m.atualizar(L(['A', 1], ['B', 2]), t0);
  assert.equal(m.seta('A', t0), null, 'primeiro ranking não gera seta');
  m.atualizar(L(['A', 2], ['B', 1]), t0 + 1000);          // movimento em t = 1000
  const em = t0 + 1000;
  assert.equal(m.seta('B', em), 1, 'B subiu uma posição');
  assert.equal(m.seta('A', em), -1, 'A desceu uma posição');
  assert.equal(m.seta('B', em + 59_000), 1, '59 s: visível');
  assert.equal(m.expirar(em + 59_000), false, '59 s: nada expira');
  assert.equal(m.seta('B', em + 59_999), 1, '59,999 s: visível');
  assert.equal(m.seta('B', em + 60_000), null, '60 s: expirada');
  assert.equal(m.expirar(em + 60_000), true, '60 s: a tela é avisada para redesenhar');
  assert.equal(m.expirar(em + 60_000), false, 'não avisa duas vezes');
  assert.equal(m.seta('B', em + 61_000), null, '61 s: expirada');
  assert.deepEqual(m.tamanho(), { posicoes: 2, setas: 0 });
});

test('P3-F2-16: novo movimento reinicia a contagem; mesma posição não cria seta; apresentação que some perde a seta', () => {
  const m = criarMovimentos();
  m.atualizar(L(['A', 1], ['B', 2], ['C', 3]), 0);
  m.atualizar(L(['A', 1], ['B', 2], ['C', 3]), 5000);
  assert.deepEqual(m.tamanho(), { posicoes: 3, setas: 0 }, 'ranking igual não gera seta');
  m.atualizar(L(['B', 1], ['A', 2], ['C', 3]), 10_000);
  assert.equal(m.seta('B', 10_000), 1);
  // Novo movimento de B aos 40 s: a contagem recomeça (vale até 100 s, não até 70 s).
  m.atualizar(L(['A', 1], ['B', 2], ['C', 3]), 40_000);
  assert.equal(m.seta('B', 40_000), -1, 'novo movimento substitui o anterior');
  assert.equal(m.seta('B', 70_000), -1, 'aos 70 s do 1º movimento ainda vale o 2º');
  assert.equal(m.seta('B', 99_999), -1);
  assert.equal(m.seta('B', 100_000), null, 'expira 60 s depois do SEGUNDO movimento');
  // Desaparecimento: C sai do ranking enquanto tem seta.
  m.atualizar(L(['A', 1], ['C', 2]), 100_000);
  m.atualizar(L(['C', 1], ['A', 2]), 101_000);
  assert.equal(m.seta('C', 101_000), 1);
  m.atualizar(L(['A', 1]), 102_000);
  assert.equal(m.seta('C', 102_000), null, 'linha desaparecida perde a seta');
  assert.deepEqual(m.tamanho(), { posicoes: 1, setas: 1 }, 'sem resíduo de C: resta só a seta de A, que ainda está no ranking');
  assert.equal(m.seta('A', 102_000), 1, 'A subiu ao ficar sozinha: seta legítima');
  // Reaparece como linha nova: sem seta.
  m.atualizar(L(['A', 1], ['C', 2]), 103_000);
  assert.equal(m.seta('C', 103_000), null);
  m.limpar();
  assert.deepEqual(m.tamanho(), { posicoes: 0, setas: 0 });
});

test('P3-F2-16: validade configurável respeita a mesma fronteira', () => {
  const m = criarMovimentos(1000);
  m.atualizar(L(['A', 1], ['B', 2]), 0); m.atualizar(L(['B', 1], ['A', 2]), 10);
  assert.equal(m.seta('B', 1009), 1); assert.equal(m.seta('B', 1010), null);
});

test('P3-F2-12: "ao vivo" exige conexão, painel válido nesta conexão e sinal recente', () => {
  const base = { aberta: true, painelNaConexao: true, semSinalMs: 0, tentando: false };
  assert.equal(estadoLigacao(base), 'ao vivo');
  assert.equal(estadoLigacao({ ...base, aberta: false, tentando: true }), 'conectando');
  assert.equal(estadoLigacao({ ...base, aberta: false }), 'reconectando');
  assert.equal(estadoLigacao({ ...base, painelNaConexao: false }), 'conectado · aguardando painel', 'cabeçalhos recebidos não bastam');
  assert.equal(estadoLigacao({ ...base, semSinalMs: SEM_SINAL_MS }), 'ao vivo', 'no limite ainda vale');
  assert.equal(estadoLigacao({ ...base, semSinalMs: SEM_SINAL_MS + 1 }), 'sem contato do servidor');
  assert.equal(estadoLigacao({ ...base, painelNaConexao: false, semSinalMs: 99_999 }), 'conectado · aguardando painel');
  assert.ok(SILENCIO_MS > SEM_SINAL_MS && SILENCIO_MS >= 2 * 15000, 'o vigia só derruba depois de perder duas batidas de 15 s');
  assert.equal(silencioExcessivo(SILENCIO_MS), false); assert.equal(silencioExcessivo(SILENCIO_MS + 1), true);
});

test('P3-F2-12: painel inválido nunca é aceito como atualização', () => {
  const ok = { versao: 'v', mapa: [], classificacao: [], alertas: [], numeros: { apresentacoes: 0, dancaram: 0, revisaoConcluida: 0, prontasParaHomologar: 0, pendenciasRevisao: 0, avaliadoresComSessao: 0, avaliadores: 0 },
    revisores: [], proximo: { motivo: 'm' }, homologacao: { revisadas: 0, total: 0, prontas: 0, motivo: 'm' }, tablado: null, impedimento: null, configuracao: null };
  assert.equal(painelValido(ok), true);
  for (const x of [null, undefined, 1, 'x', [], {}, { ...ok, versao: 1 }, { ...ok, mapa: null }, { ...ok, classificacao: {} }, { ...ok, alertas: undefined }, { ...ok, numeros: null }])
    assert.equal(painelValido(x), false, JSON.stringify(x));
});

test('P2-F2-19: vigia decide por prazo antes do primeiro painel (cabeçalhos, primeiro painel e silêncio)', async () => {
  const { motivoDeDerrubar, PRAZO_CABECALHOS_MS, PRAZO_PAINEL_MS } = await import('../public/ligacao.js');
  const L = { cabecalhos: 1000, painel: 2000, silencio: 4000 };
  const base = { aberta: false, tentando: true, painelNaConexao: false, desdeInicioMs: 0, desdeCabecalhosMs: 0, semSinalMs: 0 };
  assert.ok(PRAZO_CABECALHOS_MS > 0 && PRAZO_PAINEL_MS > 0);
  // Antes dos cabeçalhos: 1000 ms ainda vale, 1001 derruba.
  assert.equal(motivoDeDerrubar({ ...base, desdeInicioMs: 1000 }, L), null);
  assert.equal(motivoDeDerrubar({ ...base, desdeInicioMs: 1001 }, L), 'sem cabeçalhos');
  assert.equal(motivoDeDerrubar({ ...base, tentando: false, desdeInicioMs: 99999 }, L), null, 'entre conexões não há o que derrubar');
  // Cabeçalhos sem painel: 2000 ainda vale, 2001 derruba.
  const aberta = { ...base, aberta: true, tentando: false };
  assert.equal(motivoDeDerrubar({ ...aberta, desdeCabecalhosMs: 2000 }, L), null);
  assert.equal(motivoDeDerrubar({ ...aberta, desdeCabecalhosMs: 2001 }, L), 'sem primeiro painel');
  // Com painel, vale o silêncio.
  const comPainel = { ...aberta, painelNaConexao: true, desdeCabecalhosMs: 99999 };
  assert.equal(motivoDeDerrubar({ ...comPainel, semSinalMs: 4000 }, L), null);
  assert.equal(motivoDeDerrubar({ ...comPainel, semSinalMs: 4001 }, L), 'silêncio');
});

test('P3-F2-21: painelValido exige tudo o que a tela desenha (exemplo da reauditoria é recusado)', () => {
  const antigo = { versao: 'x', mapa: [], classificacao: [], alertas: [], numeros: {} };
  assert.equal(painelValido(antigo), false, 'o objeto da reauditoria deixou de ser aceito');
  const num = { apresentacoes: 1, dancaram: 0, revisaoConcluida: 0, prontasParaHomologar: 0, pendenciasRevisao: 0, avaliadoresComSessao: 0, avaliadores: 3 };
  const Q = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
  const completo = () => ({
    versao: 'v', mapa: [{ apresentacao_id: 'a', grupo: 'G', etapa: 'Final', categoria: 'adulta', bloqueios: [], divergencias: [], tablado: { estado: 'nao_iniciada' },
      quesitos: Object.fromEntries(Q.map(q => [q, { estado: 'avaliando', recebidas: 0, esperadas: 1 }])) }],
    classificacao: [{ etapa: 'Final', categoria: 'adulta', aviso: 'demonstrativo', ranking: [{ apresentacao_id: 'a', grupo: 'G', posicao: 1, resultado: { total: 9.5 }, situacao: 'em_revisao' }], aguardando: [] }],
    alertas: [{ texto: 'x' }], numeros: { ...num }, revisores: [{ nome: 'R', revisorLigado: true, revisores: ['r1'] }], proximo: { motivo: 'm' },
    homologacao: { revisadas: 0, total: 1, prontas: 0, motivo: 'm' }, tablado: null, impedimento: null, configuracao: null,
  });
  assert.equal(painelValido(completo()), true);
  const sem = (...caminho) => { const p = completo(); let o = p; for (const k of caminho.slice(0, -1)) o = o[k]; delete o[caminho.at(-1)]; return p; };
  for (const c of [['revisores'], ['proximo'], ['homologacao'], ['numeros', 'dancaram'], ['numeros', 'avaliadores'], ['homologacao', 'motivo'], ['proximo', 'motivo'],
    ['mapa', 0, 'quesitos', 'correcao'], ['mapa', 0, 'tablado'], ['mapa', 0, 'bloqueios'], ['mapa', 0, 'divergencias'], ['classificacao', 0, 'aviso'], ['classificacao', 0, 'aguardando'],
    ['classificacao', 0, 'ranking', 0, 'resultado'], ['revisores', 0, 'revisores'], ['alertas', 0, 'texto']])
    assert.equal(painelValido(sem(...c)), false, 'sem ' + c.join('.'));
  for (const [campo, valor] of [['revisores', {}], ['proximo', null], ['homologacao', []], ['numeros', { ...num, dancaram: '0' }], ['tablado', 'x'], ['impedimento', {}], ['mapa', [null]], ['classificacao', [{}]]])
    assert.equal(painelValido({ ...completo(), [campo]: valor }), false, campo + ' = ' + JSON.stringify(valor));
  assert.equal(painelValido({ ...completo(), tablado: { apresentacao_id: 'a', grupo: 'G', segundos: 3 } }), true);
  assert.equal(painelValido({ ...completo(), impedimento: { texto: 't' } }), true);
});
