// Lógica pura do cliente (sem navegador): setas de movimento com relógio controlado e estado da ligação ao vivo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarMovimentos, VALIDADE_MS } from '../public/movimento.js';
import { estadoLigacao, painelValido, tempoNoTablado, silencioExcessivo, comPrazo, GRAVIDADES, PRAZO_RESERVA_MS, SEM_SINAL_MS, SILENCIO_MS } from '../public/ligacao.js';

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
  const ok = { versao: 'v', mapa: [], classificacao: [], alertas: [], numeros: { apresentacoes: 0, dancaram: 0, revisaoConcluida: 0, prontasParaHomologar: 0, pendenciasRevisao: 0, avaliadoresComSessao: 0, avaliadores: 0, gruposPrevistos: null },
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
  const num = { apresentacoes: 1, dancaram: 0, revisaoConcluida: 0, prontasParaHomologar: 0, pendenciasRevisao: 0, avaliadoresComSessao: 0, avaliadores: 3, gruposPrevistos: null };
  const Q = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
  const completo = () => ({
    versao: 'v', mapa: [{ apresentacao_id: 'a', grupo: 'G', etapa: 'Final', categoria: 'adulta', bloqueios: [], divergencias: [], tablado: { estado: 'aguardando', ciclo: 0 },
      quesitos: Object.fromEntries(Q.map(q => [q, { estado: 'avaliando', recebidas: 0, esperadas: 1 }])) }],
    classificacao: [{ etapa: 'Final', categoria: 'adulta', aviso: 'demonstrativo', ranking: [{ apresentacao_id: 'a', grupo: 'G', posicao: 1, empate: false, resultado: { total: 9.5 }, situacao: 'em_revisao', tpoApurado: false, tpoSituacao: 'nao_apurado', tpoSugerido: null, regRegistrado: false }], aguardando: [] }],
    alertas: [{ texto: 'x', gravidade: 'urgente' }], numeros: { ...num }, revisores: [{ nome: 'R', revisorLigado: true, revisores: ['r1'], abertas: 0, aguardandoLiberacao: 0 }], proximo: { motivo: 'm' },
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
  assert.equal(painelValido({ ...completo(), servidorEm: '2026-12-22T20:00:03.000Z', tablado: { apresentacao_id: 'a', grupo: 'G', estado: 'em_curso', ciclo: 1, inicio: '2026-12-22T20:00:00.000Z', segundos: 3, limiteSegundos: null, tpoSugerido: null, dancasEspeciais: [] } }), true);
  assert.equal(painelValido({ ...completo(), impedimento: { texto: 't' } }), true);
});

// ---- Rodada 5 ----
const Q5 = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
const painelCompleto = () => ({
  versao: 'v', servidorEm: '2026-12-22T20:00:30.900Z',
  mapa: [{ apresentacao_id: 'a', grupo: 'G', etapa: 'Final', categoria: 'adulta', bloqueios: ['cronômetro não encerrado'], divergencias: [], tablado: { estado: 'encerrado', ciclo: 1, inicio: 'i', fim: 'f', segundos: 1210, limiteSegundos: 1200, tpoSugerido: 1, dancasEspeciais: [], encerramento: 'e', tpo: { estado: 'pendente', aplicado: 0 } },
    quesitos: Object.fromEntries(Q5.map(q => [q, { estado: 'avaliando', recebidas: 0, esperadas: 1, abertas: 0 }])) }],
  classificacao: [{ etapa: 'Final', categoria: 'adulta', aviso: 'demonstrativo', ranking: [{ apresentacao_id: 'a', grupo: 'G', posicao: 1, empate: false, resultado: { total: 9.5 }, situacao: 'em_revisao', tpoApurado: false, tpoSituacao: 'pendente', tpoSugerido: 1, regRegistrado: false }], aguardando: [{ grupo: 'H', motivo: 'm' }] }],
  alertas: [{ tipo: 'aguarda_revisor', texto: 'x', gravidade: 'em_curso', minutos: 3 }],
  numeros: { apresentacoes: 1, dancaram: 1, revisaoConcluida: 0, prontasParaHomologar: 0, pendenciasRevisao: 0, avaliadoresComSessao: 0, avaliadores: 3, gruposPrevistos: 12 },
  revisores: [{ quesito: 'correcao', nome: 'R', revisorLigado: true, revisores: ['r1'], abertas: 2, aguardandoLiberacao: 1 }], proximo: { motivo: 'm' },
  homologacao: { revisadas: 0, total: 1, prontas: 0, motivo: 'm' },
  tablado: { apresentacao_id: 'a', grupo: 'G', estado: 'em_curso', ciclo: 1, inicio: '2026-12-22T20:00:00.000Z', segundos: 30, limiteSegundos: 1200, tpoSugerido: 0, dancasEspeciais: ['Anu'], tpo: { estado: 'nao_apurado', aplicado: 0 } },
  impedimento: null, configuracao: { versao: 2, hash: 'h', tipo: 'rodeio', tempoMinutos: 20, tempoEspecialMinutos: 25 },
});
const alterar = (caminho, valor) => { const p = painelCompleto(); let o = p; for (const k of caminho.slice(0, -1)) o = o[k]; if (valor === undefined) delete o[caminho.at(-1)]; else o[caminho.at(-1)] = valor; return p; };

test('P3-F2-21 (rodada 5): configuracao: {} é recusada; versão, tipo e tempo são exigidos', () => {
  assert.equal(painelValido(painelCompleto()), true);
  assert.equal(painelValido({ ...painelCompleto(), configuracao: {} }), false, 'o exemplo da reauditoria (configuracao: {}) deixou de ser aceito');
  assert.equal(painelValido({ ...painelCompleto(), configuracao: null }), true, 'evento sem configuração: o servidor envia null');
  for (const [k, v] of [['versao', undefined], ['versao', '2'], ['versao', 0], ['versao', 1.5], ['tipo', undefined], ['tipo', 'outro'], ['tipo', 3], ['tempoMinutos', undefined], ['tempoMinutos', null], ['tempoMinutos', '20'], ['tempoMinutos', 0], ['tempoMinutos', NaN], ['tempoEspecialMinutos', undefined], ['tempoEspecialMinutos', '25'], ['tempoEspecialMinutos', 19]])
    assert.equal(painelValido(alterar(['configuracao', k], v)), false, `configuracao.${k} = ${String(v)}`);
  for (const v of [[], 'x', 1, undefined]) assert.equal(painelValido({ ...painelCompleto(), configuracao: v }), false, 'configuracao = ' + JSON.stringify(v));
});

test('P3-F2-21 (rodada 5): gravidade dos alertas, contadores dos revisores e indicadores de TPO e REG', () => {
  for (const g of GRAVIDADES) assert.equal(painelValido(alterar(['alertas', 0, 'gravidade'], g)), true, g);
  for (const v of [undefined, null, '', 'critico', 1]) assert.equal(painelValido(alterar(['alertas', 0, 'gravidade'], v)), false, 'gravidade = ' + String(v));
  assert.equal(painelValido(alterar(['alertas', 0, 'minutos'], undefined)), true, 'minutos só existe em "aguarda liberação"');
  for (const v of [null, '3', -1, 1.5]) assert.equal(painelValido(alterar(['alertas', 0, 'minutos'], v)), false, 'minutos = ' + String(v));
  for (const k of ['abertas', 'aguardandoLiberacao']) for (const v of [undefined, null, '1', -1, 0.5, true])
    assert.equal(painelValido(alterar(['revisores', 0, k], v)), false, `revisores.${k} = ${String(v)}`);
  for (const k of ['tpoApurado', 'regRegistrado', 'empate']) for (const v of [undefined, null, 0, 1, 'true'])
    assert.equal(painelValido(alterar(['classificacao', 0, 'ranking', 0, k], v)), false, `ranking.${k} = ${String(v)}`);
  for (const v of [0, -1, 1.5, '1']) assert.equal(painelValido(alterar(['classificacao', 0, 'ranking', 0, 'posicao'], v)), false, 'posicao = ' + String(v));
  for (const v of [undefined, '12', -1, 1.5]) assert.equal(painelValido(alterar(['numeros', 'gruposPrevistos'], v)), false, 'gruposPrevistos = ' + String(v));
  assert.equal(painelValido(alterar(['numeros', 'gruposPrevistos'], null)), true, 'sem configuração o servidor envia null');
  assert.equal(painelValido(alterar(['mapa', 0, 'bloqueios'], [1])), false);
});

test('P3-F2-21 (rodada 5): campos complementares do cronômetro, no mapa e no tablado, com a nulidade real do servidor', () => {
  // Tablado em curso: segundos obrigatório; limiteSegundos e tpoSugerido podem ser null (tempo não configurado), nunca ausentes.
  for (const base of [['tablado'], ['mapa', 0, 'tablado']]) {
    for (const k of ['segundos', 'limiteSegundos', 'tpoSugerido', 'dancasEspeciais']) assert.equal(painelValido(alterar([...base, k], undefined)), false, base.join('.') + ' sem ' + k);
    for (const v of [null, '30', -1, 1.5]) assert.equal(painelValido(alterar([...base, 'segundos'], v)), false, base.join('.') + '.segundos = ' + String(v));
    for (const v of ['1200', 0, -60]) assert.equal(painelValido(alterar([...base, 'limiteSegundos'], v)), false, base.join('.') + '.limiteSegundos = ' + String(v));
    for (const v of ['1', -1]) assert.equal(painelValido(alterar([...base, 'tpoSugerido'], v)), false, base.join('.') + '.tpoSugerido = ' + String(v));
    const semLimite = alterar([...base, 'limiteSegundos'], null); let o = semLimite; for (const k of base) o = o[k]; o.tpoSugerido = null; o.tpo = { estado: 'nao_apurado', aplicado: 0 };
    assert.equal(painelValido(semLimite), true, base.join('.') + ' sem tempo configurado');
    for (const v of [undefined, 'desconhecido', 3]) assert.equal(painelValido(alterar([...base, 'estado'], v)), false, base.join('.') + '.estado = ' + String(v));
  }
  // Decisão da coordenação sobre o TPO sugerido (só existe com o cronômetro encerrado).
  const tpo = v => painelValido(alterar(['mapa', 0, 'tablado', 'tpo'], v)), decidido = { estado: 'confirmado', aplicado: 1, id: 'd', por: 'Coordenação', em: 'x', justificativa: null };
  assert.equal(tpo(decidido), true); assert.equal(tpo({ ...decidido, estado: 'afastado', aplicado: 0, justificativa: 'm' }), true);
  for (const v of [undefined, null, 1, {}, { estado: 'aplicado' }, { ...decidido, id: undefined }, { ...decidido, por: null }, { ...decidido, justificativa: 3 }]) assert.equal(tpo(v), false, 'tpo = ' + JSON.stringify(v));
  assert.equal(painelValido(alterar(['mapa', 0, 'tablado', 'encerramento'], undefined)), false, 'encerrado exige o encerramento que será decidido ou corrigido');
  assert.equal(painelValido(alterar(['mapa', 0, 'tablado', 'correcao'], 'Vídeo mostra 19:58')), true); assert.equal(painelValido(alterar(['mapa', 0, 'tablado', 'correcao'], 1)), false);
  assert.equal(painelValido(alterar(['mapa', 0, 'tablado', 'ressalva'], 'Tempo informado pelo aparelho')), true); assert.equal(painelValido(alterar(['mapa', 0, 'tablado', 'ressalva'], 1)), false);
  for (const v of [undefined, 'x', true]) assert.equal(painelValido(alterar(['classificacao', 0, 'ranking', 0, 'tpoSituacao'], v)), false, 'tpoSituacao = ' + String(v));
  assert.equal(painelValido(alterar(['tablado', 'estado'], 'encerrado')), false, '"agora no tablado" é sempre um cronômetro em curso');
  for (const estado of ['aguardando', 'cancelado']) assert.equal(painelValido(alterar(['mapa', 0, 'tablado'], { estado, ciclo: 0 })), true, 'mapa: ' + estado + ' não tem tempo medido');
  assert.equal(painelValido(alterar(['mapa', 0, 'tablado'], { estado: 'em_curso' })), false, 'em curso exige o tempo medido');
});

test('Reauditoria do PR 24 (05): o painel com cronômetro em curso traz o ciclo e os horários que o pedido de encerrar devolve', () => {
  for (const v of [undefined, null, '1', 0, 1.5]) assert.equal(painelValido(alterar(['tablado', 'ciclo'], v)), false, 'ciclo = ' + String(v));
  for (const c of [['tablado', 'inicio'], ['servidorEm']]) for (const v of [undefined, null, '', 'ontem', 5]) assert.equal(painelValido(alterar(c, v)), false, c.join('.') + ' = ' + String(v));
  const p = painelCompleto();
  assert.equal(tempoNoTablado(p, 1000, 1000), 30_900);
  assert.equal(tempoNoTablado(p, 1000, 3150.4), 33_050, 'soma só o que passou neste aparelho desde o painel, em ms inteiros');
  assert.equal(tempoNoTablado({ ...p, servidorEm: '2026-12-22T19:59:59.000Z' }, 0, 0), 0, 'nunca negativo');
});

test('P3-F2-21 (rodada 5): histórico de movimentos pode ser restaurado quando o painel não é exibido', () => {
  const m = criarMovimentos(1000);
  m.atualizar([{ chave: 'A', posicao: 1 }, { chave: 'B', posicao: 2 }], 0);
  m.atualizar([{ chave: 'A', posicao: 2 }, { chave: 'B', posicao: 1 }], 100);
  const antes = m.copiar();
  m.atualizar([{ chave: 'B', posicao: 3 }, { chave: 'C', posicao: 1 }], 200);
  assert.equal(m.seta('A', 250), null); assert.equal(m.seta('B', 250), -2);
  m.restaurar(antes);
  assert.equal(m.seta('A', 250), -1); assert.equal(m.seta('B', 250), 1); assert.deepEqual(m.tamanho(), { posicoes: 2, setas: 2 });
  m.atualizar([{ chave: 'A', posicao: 2 }, { chave: 'B', posicao: 1 }], 300);
  assert.equal(m.seta('A', 350), -1, 'o painel descartado não gerou seta nem alterou as posições de referência');
});

test('P2-F2-19 (rodada 5): consulta de reserva tem prazo cancelável, sempre termina e libera o temporizador', async () => {
  assert.ok(PRAZO_RESERVA_MS > 0 && PRAZO_RESERVA_MS < SILENCIO_MS);
  const relogio = () => { const ag = new Map(); let n = 0; return { ag, agendar: (f, ms) => { ag.set(++n, { f, ms }); return n; }, cancelar: t => ag.delete(t), disparar: () => { for (const [k, x] of [...ag]) { ag.delete(k); x.f(); } } }; };
  // 1. Responde antes do prazo: valor entregue, temporizador liberado, sinal não abortado.
  let r = relogio(), c = new AbortController();
  assert.deepEqual(await comPrazo(async () => 'painel', 500, c, r), { ok: true, valor: 'painel' });
  assert.equal(r.ag.size, 0); assert.equal(c.signal.aborted, false);
  // 2. Pendurada (obedece ao sinal): no prazo é abortada e a chamada termina.
  r = relogio(); c = new AbortController();
  let fim = comPrazo(sinal => new Promise((_, rej) => sinal.addEventListener('abort', () => rej(Object.assign(new Error('abortada'), { name: 'AbortError' })))), 500, c, r);
  assert.equal([...r.ag.values()][0].ms, 500, 'prazo agendado');
  assert.equal(await Promise.race([fim, new Promise(ok => setTimeout(() => ok('pendente'), 30))]), 'pendente', 'antes do prazo continua esperando');
  r.disparar();
  let x = await fim;
  assert.equal(x.ok, false); assert.equal(x.expirou, true); assert.equal(c.signal.aborted, true); assert.equal(r.ag.size, 0);
  // 3. Pendurada e surda ao sinal (nunca responde): mesmo assim termina no prazo.
  r = relogio(); c = new AbortController();
  fim = comPrazo(() => new Promise(() => {}), 500, c, r); r.disparar();
  x = await fim; assert.equal(x.ok, false); assert.equal(x.expirou, true); assert.equal(x.erro.name, 'AbortError');
  // 4. Cancelamento externo (logout) antes do prazo: termina na hora, sem contar como prazo estourado, e libera o temporizador.
  r = relogio(); c = new AbortController();
  fim = comPrazo(() => new Promise(() => {}), 500, c, r); c.abort();
  x = await fim; assert.equal(x.ok, false); assert.equal(x.expirou, false); assert.equal(r.ag.size, 0);
  // 5. Já cancelada antes de começar e falha comum: ambas terminam e liberam o temporizador.
  r = relogio(); c = new AbortController(); c.abort();
  x = await comPrazo(() => new Promise(() => {}), 500, c, r); assert.equal(x.ok, false); assert.equal(r.ag.size, 0);
  r = relogio();
  x = await comPrazo(async () => { throw Object.assign(new Error('falhou'), { status: 500 }); }, 500, new AbortController(), r);
  assert.equal(x.ok, false); assert.equal(x.erro.status, 500); assert.equal(x.expirou, false); assert.equal(r.ag.size, 0);
  // 6. Relógio real: prazo de verdade.
  const t0 = Date.now(); x = await comPrazo(() => new Promise(() => {}), 60);
  assert.equal(x.expirou, true); assert.ok(Date.now() - t0 >= 50);
});
