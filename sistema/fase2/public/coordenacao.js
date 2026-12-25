// Tela 09 — coordenação geral em tempo real.
// Recebe o painel por streaming HTTP do servidor local; se cair, reconecta e, no intervalo, consulta.
import { $, h, limpar, n3, mmss, hora, tag, api, exigirLogin, sair, sessao, perderSessao, repetir, controle, liberarControle } from './comum.js';
import { criarMovimentos } from './movimento.js';
import { abrirDialogo } from './dialogo.js';
import { painelValido, tempoNoTablado, estadoLigacao, motivoDeDerrubar, comPrazo, SEM_SINAL_MS, SILENCIO_MS, PRAZO_CABECALHOS_MS, PRAZO_PAINEL_MS, PRAZO_RESERVA_MS } from './ligacao.js';

const Q = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
const CURTO = { correcao: 'Correção', interpretacao: 'Interpretação', harmonia: 'Harmonia', musica: 'Música', indumentaria: 'Indument.', entrada: 'Entrada', saida: 'Saída' };
// Ajustes opcionais para teste (o navegador de teste encurta os tempos); em produção valem os padrões.
const AJ = globalThis.W9_FASE2_AJUSTES ?? {};
const SEM_SINAL = AJ.semSinalMs ?? SEM_SINAL_MS, SILENCIO = AJ.silencioMs ?? SILENCIO_MS;
const LIMITES = { silencio: SILENCIO, cabecalhos: AJ.cabecalhosMs ?? PRAZO_CABECALHOS_MS, painel: AJ.primeiroPainelMs ?? PRAZO_PAINEL_MS, reserva: AJ.reservaMs ?? PRAZO_RESERVA_MS };
const CONFIRMACAO_MAX_MS = AJ.confirmacaoMaxMs ?? 30000; // mesmo limite do servidor (CONFIRMACAO_MAX_MS em src/coordenacao.js)
const ESPERA_AVISO_MS = AJ.esperaAvisoMs ?? 4000; // a folga do servidor para conferir o toque (CONFERIDO_MAX_MS, 3 s) e a volta da resposta
const movimentos = criarMovimentos();
let painel = null, recebidoEm = 0, ultimoSinal = 0, aberta = false, tentando = false, painelNaConexao = false, conexaoAtual = null, selecionada = null, ativo = true, inicioConexao = 0, cabecalhosEm = 0, cancelarEspera = null, reservaAtual = null;
$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { ativo = false; painel = null; movimentos.limpar(); conexaoAtual?.abort(); reservaAtual?.abort(); cancelarEspera?.(); });

exigirLogin(['coordenador'], s => {
  $('#usuario').textContent = s.nome;
  conectar();
  repetir(tique, 1000);
});

function status(t) { $('#conexao').textContent = '● ' + t; }
function semSinalMs() { return Date.now() - ultimoSinal; }
function atualizarIndicador() { status(estadoLigacao({ aberta, painelNaConexao, semSinalMs: semSinalMs(), tentando }, SEM_SINAL)); }

// Uma conexão por laço. Cada conexão tem o próprio controle, liberado em finally (sem acúmulo, P3-F2-18),
// e um vigia: silêncio acima de SILENCIO derruba a conexão pendurada e o laço reconecta.
async function conectar() {
  for (let espera = 1000; ativo; espera = Math.min(espera * 2, 15000)) {
    const c = controle();
    conexaoAtual = c;
    aberta = false; painelNaConexao = false; tentando = true; inicioConexao = Date.now(); atualizarIndicador();
    try {
      const s = sessao(); if (!s) return perderSessao('Login necessário');
      const r = await fetch('/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + s.token }, signal: c.signal });
      if (r.status === 401 || r.status === 403) return perderSessao('Sessão inválida ou revogada');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      aberta = true; tentando = false; ultimoSinal = cabecalhosEm = Date.now(); atualizarIndicador(); // cabeçalhos recebidos: ainda não é "ao vivo"
      espera = 1000;
      const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await leitor.read();
        if (done) break;
        ultimoSinal = Date.now(); // painel ou batida ": ativo" do servidor
        buf += value;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { tratarEvento(buf.slice(0, i)); buf = buf.slice(i + 2); }
        atualizarIndicador();
      }
    } catch (e) { /* reconecta abaixo */ }
    finally { liberarControle(c); if (conexaoAtual === c) conexaoAtual = null; }
    aberta = false; tentando = false;
    if (!ativo) return;
    atualizarIndicador();
    // Consulta de reserva com prazo cancelável (P2-F2-19): se não responder, é abortada e a reconexão segue.
    if (!(await consultaDeReserva())) return;
    // Sessão conferida antes de esperar: sem sessão não há espera nem nova conexão.
    if (!ativo) return;
    if (!sessao()) return perderSessao('Login necessário');
    await new Promise(r => { const t = setTimeout(() => { cancelarEspera = null; r(); }, espera); cancelarEspera = () => { clearTimeout(t); cancelarEspera = null; r(); }; });
  }
}

// Devolve false quando a tela deve parar (sessão perdida); true para seguir reconectando, tenha a consulta
// respondido, falhado ou estourado o prazo. Controle e temporizador são sempre liberados.
async function consultaDeReserva() {
  const c = controle(); reservaAtual = c;
  try {
    const r = await comPrazo(sinal => api('fase2/coordenacao', 'GET', undefined, { sinal }), LIMITES.reserva, c);
    if (r.ok) receber(r.valor, false);
    else if (r.erro?.status === 401 || r.erro?.status === 403 || r.erro?.descartada) return false;
  } finally { liberarControle(c); if (reservaAtual === c) reservaAtual = null; }
  return ativo;
}

function tratarEvento(bloco) {
  const ev = bloco.match(/^event: (.+)$/m)?.[1], dados = bloco.match(/^data: (.+)$/m)?.[1];
  if (!ev || !dados) return;
  let x; try { x = JSON.parse(dados); } catch { return; }
  if (ev === 'painel') { if (painelValido(x)) receber(x, true); else status('painel inválido recebido'); }
  if (ev === 'erro') { if (x.status === 401 || x.status === 403) return perderSessao('Sessão inválida ou revogada'); status(x.erro); }
}

// Movimento de classificação: só entre dois rankings distintos e por tempo limitado (P3-F2-16, ver movimento.js).
// "doFluxo": o painel chegou pela conexão ao vivo (só então a tela pode dizer "ao vivo").
function receber(p, doFluxo) {
  if (!ativo || !painelValido(p)) return;
  // Só depois de validado o painel toca em indicadores, tela e histórico de movimentos; se não puder ser
  // desenhado, tudo volta ao estado anterior, inclusive os movimentos (P3-F2-21).
  const agora = Date.now(), anterior = painel, recebidoAntes = recebidoEm, movAntes = movimentos.copiar();
  const pnAntes = painelNaConexao, sinalAntes = ultimoSinal;
  movimentos.atualizar(p.classificacao.flatMap(c => c.ranking.map(r => ({ chave: c.etapa + '|' + c.categoria + '|' + r.apresentacao_id, posicao: r.posicao }))), agora);
  painel = p; recebidoEm = performance.now();
  if (doFluxo) { ultimoSinal = agora; painelNaConexao = true; }
  try { desenhar(); } catch (e) { painel = anterior; recebidoEm = recebidoAntes; painelNaConexao = pnAntes; ultimoSinal = sinalAntes; movimentos.restaurar(movAntes); status('painel recebido não pôde ser exibido'); return; }
  if (doFluxo) atualizarIndicador();
}

// Cronômetro local entre atualizações. O servidor é a referência: sem sinal recente o tempo aparece
// como estimado; com silêncio excessivo a conexão é derrubada e refeita (P3-F2-12).
function vigia() {
  if (!ativo || !conexaoAtual) return false;
  const agora = Date.now();
  const motivo = motivoDeDerrubar({ aberta, tentando, painelNaConexao, desdeInicioMs: agora - inicioConexao, desdeCabecalhosMs: agora - cabecalhosEm, semSinalMs: semSinalMs() }, LIMITES);
  if (!motivo) return false;
  status('reconectando (' + motivo + ')'); conexaoAtual.abort();
  return true;
}
const tempoNaTela = () => tempoNoTablado(painel, recebidoEm, performance.now());
function tique() {
  if (!ativo) return;
  if (vigia() || !painel) return; // o vigia roda mesmo antes do primeiro painel (P2-F2-19)
  atualizarIndicador();
  if (movimentos.expirar(Date.now())) return desenhar();
  const el = $('#relogio'), aviso = $('#relogio-aviso');
  if (!el || !painel.tablado) return;
  const desatualizado = !aberta || !painelNaConexao || semSinalMs() > SEM_SINAL;
  const s = Math.floor(tempoNaTela() / 1000);
  el.textContent = mmss(s);
  el.classList.toggle('excedido', painel.tablado.limiteSegundos != null && s > painel.tablado.limiteSegundos);
  el.classList.toggle('desatualizado', desatualizado);
  if (aviso) aviso.textContent = desatualizado ? `estimado · sem confirmação do servidor há ${Math.round(semSinalMs() / 1000)} s` : '';
}

function desenhar() {
  const p = painel, main = $('#conteudo');
  if (!p || !ativo) return;
  const n = p.numeros;
  $('#subtitulo').textContent = p.configuracao ? `Configuração v${p.configuracao.versao} · ${p.configuracao.tipo} · ${p.configuracao.tempoMinutos} min por grupo` + (p.configuracao.tempoEspecialMinutos > p.configuracao.tempoMinutos ? ` · ${p.configuracao.tempoEspecialMinutos} min com dança de tempo maior` : '') : 'Evento sem configuração (tela 16)';
  const numeros = h('div', { class: 'numeros' },
    numero(`${n.dancaram} / ${n.apresentacoes}`, 'grupos já dançaram' + (n.gruposPrevistos != null ? ` (${n.gruposPrevistos} previstos)` : '')),
    numero(n.revisaoConcluida, 'com revisão concluída'),
    numero(n.prontasParaHomologar, 'prontos para homologar'),
    numero(n.pendenciasRevisao, 'pendências de revisão'),
    numero(`${n.avaliadoresComSessao} / ${n.avaliadores}`, 'avaliadores com sessão ativa'));
  const mapa = h('div', { class: 'card' }, h('h2', {}, 'Andamento por quesito'), h('div', { class: 'muted' }, 'Toque em uma célula para abrir a revisão daquele quesito (somente leitura).'),
    h('table', {}, h('tr', {}, h('th', {}, 'Grupo'), h('th', {}, 'Etapa'), Q.map(q => h('th', {}, CURTO[q])), h('th', {}, 'Tablado')),
      p.mapa.map(x => h('tr', { class: x.apresentacao_id === selecionada ? 'sel' : '' },
        h('td', { class: 'celula', title: x.bloqueios.length ? 'Bloqueios: ' + x.bloqueios.join('; ') : 'Pronta para homologar', onclick: () => { selecionada = x.apresentacao_id; desenhar(); } }, x.grupo, x.divergencias.length ? h('div', {}, tag('urgente'), ' escala ≠ configuração') : null),
        h('td', {}, `${x.etapa} · ${x.categoria}`),
        Q.map(q => { const c = x.quesitos[q]; return h('td', { class: 'celula c-' + c.estado + (c.recebidas ? '' : ' sem-ficha'), title: `${c.recebidas}/${c.esperadas} fichas`, onclick: () => { if (c.estado !== 'sem_escala') open(`/fase2/revisor?ap=${encodeURIComponent(x.apresentacao_id)}&quesito=${q}`, '_blank', 'noopener'); } }, c.estado === 'liberado' || c.estado === 'dispensado' ? '✓' : tag(c.estado)); }),
        h('td', {}, x.tablado.estado === 'encerrado' ? [mmss(x.tablado.segundos), x.tablado.ressalva ? h('span', { title: x.tablado.ressalva }, ' ', tag('conferir')) : null, textoTpo(x.tablado.tpo.estado, x.tablado.tpoSugerido)] : tag(x.tablado.estado))))));
  const classificacao = p.classificacao.map(c => h('div', { class: 'card' }, h('h2', {}, `Classificação ao vivo · ${c.etapa} · ${c.categoria}`), h('div', { class: 'aviso' }, tag('demonstrativo'), ' ' + c.aviso),
    h('table', { class: 'ranking' }, h('tr', {}, h('th', {}, 'Clas.'), h('th', {}, 'Entidade'), h('th', { class: 'num' }, 'Total'), h('th', {}, 'Situação'), h('th', {}, 'Mov.')),
      c.ranking.map(r => { const mv = movimentos.seta(c.etapa + '|' + c.categoria + '|' + r.apresentacao_id, Date.now()); return h('tr', {}, h('td', {}, `${r.posicao}º${r.empate ? ' (empate)' : ''}`), h('td', {}, r.grupo), h('td', { class: 'num' }, n3(r.resultado.total)), h('td', {}, tag(r.situacao), textoTpo(r.tpoSituacao, r.tpoSugerido), r.regRegistrado ? '' : h('span', { class: 'muted' }, ' · REG não registrado')), h('td', {}, mv > 0 ? '▲' + mv : mv < 0 ? '▼' + -mv : '—')); })),
    c.aguardando.length ? h('div', { class: 'muted' }, 'Aguardando: ' + c.aguardando.map(a => `${a.grupo} (${a.motivo})`).join('; ')) : null));
  const t = p.tablado;
  const sel = p.mapa.find(x => x.apresentacao_id === selecionada);
  const tablado = h('div', { class: 'card tablado' }, h('h2', {}, 'Agora no tablado'),
    t ? [h('div', {}, h('b', {}, t.grupo)), h('div', { class: 'linha' }, h('span', { id: 'relogio', class: 'relogio' }, mmss(t.segundos)), h('span', { class: 'muted' }, t.limiteSegundos ? 'de ' + mmss(t.limiteSegundos) + motivoLimite(t) : 'tempo não configurado')),
      h('div', { id: 'relogio-aviso', class: 'erro-texto' }),
      h('div', { class: 'linha' }, h('button', { type: 'button', onclick: () => encerrar(t) }, 'Encerrar apresentação'), h('button', { type: 'button', class: 'sec', onclick: () => cancelar(t) }, 'Cancelar cronômetro'))]
      : h('div', { class: 'muted' }, 'Nenhum grupo no tablado.'),
    h('div', { class: 'muted' }, 'Próximo: ' + p.proximo.motivo),
    !t && sel && sel.tablado.estado !== 'encerrado' ? h('button', { type: 'button', onclick: () => iniciar(sel.apresentacao_id) }, `Iniciar ${sel.grupo}`) : (!t && !sel ? h('div', { class: 'muted' }, 'Selecione um grupo no mapa para iniciar o cronômetro ou corrigir um tempo já encerrado.') : null),
    sel?.tablado.estado === 'encerrado' ? cartaoCorrecao(sel, !t) : null);
  const comTpo = p.mapa.filter(x => ['pendente', 'confirmado', 'afastado'].includes(x.tablado.tpo?.estado)).sort((a, b) => (b.tablado.tpo.estado === 'pendente') - (a.tablado.tpo.estado === 'pendente'));
  const tpo = comTpo.length ? h('div', { class: 'card', id: 'tpo' }, h('h2', {}, 'TPO sugerido pelo cronômetro'),
    h('div', { class: 'muted' }, 'O sistema não tira pontos sozinho: sem confirmação da coordenação, nada é descontado.'), comTpo.map(cartaoTpo)) : null;
  const alertas = h('div', { class: 'card' }, h('h2', {}, 'Alertas'), p.alertas.length ? p.alertas.slice(0, 30).map(a => h('div', { class: 'pend ' + (a.gravidade === 'urgente' ? 'urgente' : '') }, h('div', { class: 'linha' }, h('span', {}, a.texto), h('div', { class: 'grow' }), a.minutos != null ? h('span', { class: 'muted' }, a.minutos + ' min') : null, tag(a.gravidade)))) : h('div', { class: 'muted' }, 'Sem alertas.'));
  const revisores = h('div', { class: 'card' }, h('h2', {}, 'Revisores'), h('table', {}, p.revisores.map(r => h('tr', {}, h('td', {}, r.nome), h('td', {}, r.revisorLigado ? (r.revisores.join(', ') || h('span', { class: 'muted' }, 'sem conta')) : h('span', { class: 'muted' }, 'desligado')), h('td', {}, r.abertas ? tag('aberto') : tag('ok'), r.abertas ? ` ${r.abertas}` : '', r.aguardandoLiberacao ? ` · ${r.aguardandoLiberacao} p/ liberar` : '')))));
  const homologar = h('div', { class: 'card linha' }, h('div', {}, h('b', {}, 'Homologar resultado final'), h('div', { class: 'muted' }, `${p.homologacao.revisadas} de ${p.homologacao.total} com revisão concluída · ${p.homologacao.prontas} prontas para homologar. ${p.homologacao.motivo}`)), h('div', { class: 'grow' }), h('button', { type: 'button', disabled: true }, 'Homologar →'));
  const impedimento = p.impedimento ? h('div', { class: 'erro', id: 'impedimento' }, p.impedimento.texto) : null;
  limpar(main, impedimento, numeros, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px' }, mapa, ...classificacao), h('div', { style: 'display:grid;gap:16px;align-content:start' }, tablado, tpo, alertas, revisores)), homologar);
  tique();
}
// Situação do TPO em uma linha do mapa ou da classificação.
const textoTpo = (estado, sugerido) => ({
  nao_apurado: () => h('span', { class: 'muted' }, ' TPO pendente'),
  sem_excesso: () => null,
  pendente: () => h('span', { class: 'muted' }, ' ', tag('tpo_pendente'), ` TPO sugerido −${n3(sugerido)}, não descontado`),
  confirmado: () => ` · TPO −${n3(sugerido)}`,
  afastado: () => h('span', { class: 'muted' }, ` · TPO −${n3(sugerido)} afastado`),
})[estado]();
// Encerrar: a caixa mostra o tempo do primeiro toque e é ele que vale; enquanto não confirmar, o cronômetro segue. O pedido leva
// esse tempo e o ciclo visto: se outra tela mexeu no cronômetro nesse meio-tempo, o servidor recusa.
// O toque é avisado na hora, sem esperar a pessoa: o servidor anota quando ele chegou e a confirmação não muda mais o tempo. Se o
// aviso se perder, o encerramento vale do mesmo jeito e a tela mostra a ressalva de que o servidor não conferiu.
// Quem confirma antes de o aviso ser respondido espera por ele, até ESPERA_AVISO_MS depois do toque: a confirmação não passa na
// frente do aviso numa rede lenta. A espera não entra no tempo do grupo, e quem volta enquanto ela dura não encerra.
function encerrar(t) {
  const tocado = performance.now(), tempoMs = tempoNaTela(), visto = { ciclo: t.ciclo, tempoMs };
  const aviso = api('fase2/tablado/' + encodeURIComponent(t.apresentacao_id), 'POST', { acao: 'tocar', ...visto }).catch(() => {});
  const caixa = abrirDialogo({
    titulo: `Encerrar ${t.grupo} em ${mmss(Math.floor(tempoMs / 1000))}?`,
    corpo: [h('div', {}, t.limiteSegundos ? `Limite de ${mmss(t.limiteSegundos)}${motivoLimite(t)}.` : 'Tempo por grupo não configurado.'),
      h('div', { class: 'aviso' }, 'Vale o tempo do toque em "Encerrar apresentação". O cronômetro continua se você voltar.')],
    confirmar: 'Encerrar apresentação',
    enviar: async () => {
      if (performance.now() - tocado > CONFIRMACAO_MAX_MS) throw new Error('Passaram mais de 30 segundos e o cronômetro continuou. Volte e encerre de novo.');
      await comPrazo(() => aviso, Math.max(0, ESPERA_AVISO_MS - (performance.now() - tocado)));
      if (!caixa.isConnected) return;
      await acaoTablado(t.apresentacao_id, { acao: 'encerrar', ...visto });
    },
  });
}
const cancelar = t => abrirDialogo({
  titulo: `Cancelar o cronômetro de ${t.grupo}?`, corpo: [h('div', {}, 'O tempo contado até aqui é descartado e o grupo poderá ser iniciado de novo.')],
  campos: [{ nome: 'justificativa', rotulo: 'Motivo', obrigatorio: true }], confirmar: 'Cancelar cronômetro', perigo: true,
  enviar: v => acaoTablado(t.apresentacao_id, { acao: 'cancelar', ciclo: t.ciclo, justificativa: v.justificativa }),
});

// O servidor não recebeu o toque a tempo de conferir. Não é erro nem punição: a pessoa confere e, se quiser, assume o tempo.
const ressalvaDoTempo = t => t.ressalva ? h('div', { class: 'aviso ressalva' }, t.ressalva + ' Confira por outro registro (mesa ou vídeo). Com o grupo selecionado no mapa, use "Corrigir tempo"; se estiver certo, repita o mesmo tempo.') : null;
// Grupo selecionado no mapa e já encerrado: corrigir o tempo, retomar (encerrado antes da hora) ou anular (grupo errado).
function cartaoCorrecao(x, livre) {
  const t = x.tablado;
  return h('div', { class: 'pend', id: 'correcao' },
    h('div', {}, h('b', {}, x.grupo), ` · encerrado em ${mmss(t.segundos)}`), t.correcao ? h('div', { class: 'muted' }, `Tempo corrigido. Motivo: ${t.correcao}`) : null, ressalvaDoTempo(t),
    h('div', { class: 'linha' },
      h('button', { type: 'button', class: 'sec', onclick: () => corrigir(x, 'corrigir') }, 'Corrigir tempo'),
      livre ? h('button', { type: 'button', class: 'sec', onclick: () => corrigir(x, 'retomar') }, 'Retomar cronômetro') : null,
      h('button', { type: 'button', class: 'sec', onclick: () => corrigir(x, 'cancelar') }, 'Anular tempo')));
}
const CORRECOES = {
  corrigir: ['Corrigir o tempo de', 'Informe o tempo que o grupo dançou de fato.', 'Corrigir tempo'],
  retomar: ['Retomar o cronômetro de', 'Use quando a apresentação foi encerrada antes da hora. O cronômetro volta a contar desde o início original, incluindo o que passou até agora.', 'Retomar cronômetro'],
  cancelar: ['Anular o tempo de', 'Use quando o cronômetro foi do grupo errado. O grupo volta a constar como quem ainda não dançou.', 'Anular tempo'],
};
function corrigir(x, acao) {
  const t = x.tablado, [titulo, texto, confirmar] = CORRECOES[acao];
  abrirDialogo({
    titulo: `${titulo} ${x.grupo}?`,
    corpo: [h('div', {}, texto), h('div', { class: 'aviso' }, `Registrado hoje: ${mmss(t.segundos)}. O registro anterior fica guardado com o motivo` + (['confirmado', 'afastado'].includes(t.tpo.estado) ? ', e a decisão sobre o TPO precisará ser tomada de novo.' : '.'))],
    campos: [...(acao === 'corrigir' ? [{ nome: 'tempo', rotulo: 'Tempo correto (minutos:segundos)', obrigatorio: true, atributos: { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '19:58', pattern: '\\d{1,3}:[0-5]\\d', title: 'minutos:segundos, por exemplo 19:58' } }] : []),
      { nome: 'justificativa', rotulo: 'Motivo', obrigatorio: true }],
    confirmar, perigo: acao === 'cancelar',
    enviar: v => {
      const [, min, seg] = v.tempo?.trim().match(/^(\d{1,3}):([0-5]\d)$/) ?? [];
      return acaoTablado(x.apresentacao_id, { acao, encerramento: t.encerramento, justificativa: v.justificativa, ...(acao === 'corrigir' ? { segundos: Number(min) * 60 + Number(seg) } : {}) });
    },
  });
}

const motivoLimite = t => t.dancasEspeciais.length ? ` (${t.dancasEspeciais.join(', ')})` : '';

function cartaoTpo(x) {
  const t = x.tablado, d = t.tpo, pendente = d.estado === 'pendente';
  return h('div', { class: 'pend', 'data-tpo': x.apresentacao_id },
    h('div', { class: 'linha' }, h('b', {}, x.grupo), h('div', { class: 'grow' }), pendente ? tag('tpo_pendente') : tag('ok')),
    h('div', {}, `Dançou ${mmss(t.segundos)} para um limite de ${mmss(t.limiteSegundos)}${motivoLimite(t)}: sugestão de −${n3(t.tpoSugerido)}.`), ressalvaDoTempo(t),
    pendente ? null : h('div', {}, `${d.estado === 'confirmado' ? 'Desconto confirmado' : 'Desconto afastado'} por ${d.por} às ${hora(d.em)}.`, d.justificativa ? ` Motivo: ${d.justificativa}` : ''),
    h('div', { class: 'linha' },
      d.estado === 'confirmado' ? null : h('button', { type: 'button', onclick: () => decidirTpo(x, 'confirmar') }, 'Confirmar desconto'),
      d.estado === 'afastado' ? null : h('button', { type: 'button', class: 'sec', onclick: () => decidirTpo(x, 'afastar') }, 'Afastar desconto')));
}

// O diálogo envia o que a pessoa viu (encerramento, valor e decisão anterior): se algo mudou, o servidor recusa.
function decidirTpo(x, decisao) {
  const t = x.tablado, mudanca = t.tpo.estado !== 'pendente', confirmar = decisao === 'confirmar';
  abrirDialogo({
    titulo: confirmar ? `Descontar ${n3(t.tpoSugerido)} de ${x.grupo}?` : `Afastar o TPO de ${x.grupo}?`,
    corpo: [h('div', {}, `Tempo medido ${mmss(t.segundos)}, limite ${mmss(t.limiteSegundos)}${motivoLimite(t)}.`), t.ressalva ? h('div', { class: 'aviso ressalva' }, t.ressalva) : null,
      h('div', { class: 'aviso' }, confirmar ? `O desconto de ${n3(t.tpoSugerido)} passa a contar na classificação, com o seu nome.` : 'Nenhum ponto será descontado por tempo. A decisão fica registrada com o seu nome.')],
    campos: [{ nome: 'justificativa', rotulo: confirmar && !mudanca ? 'Observação (opcional)' : 'Motivo', obrigatorio: !confirmar || mudanca }],
    confirmar: confirmar ? 'Confirmar desconto' : 'Afastar desconto', perigo: confirmar,
    enviar: async v => {
      await api('fase2/tablado/' + encodeURIComponent(x.apresentacao_id) + '/tpo', 'POST', { decisao, encerramento: t.encerramento, sugerido: t.tpoSugerido, anterior: t.tpo.id ?? null, justificativa: v.justificativa.trim() || null });
      await atualizar();
    },
  });
}

const numero = (v, r) => h('div', { class: 'numero' }, h('b', {}, String(v)), h('span', { class: 'muted' }, r));

// Depois de gravar, busca o painel. Se só essa busca falhar, a gravação já valeu e o fluxo ao vivo atualiza a tela.
async function atualizar() { try { receber(await api('fase2/coordenacao')); } catch { /* o fluxo ao vivo traz o painel */ } }

// Recusa por conflito (409) também busca o painel: ao voltar, a pessoa vê a situação atual e não a que motivou o pedido.
async function acaoTablado(ap, pedido) {
  try { await api('fase2/tablado/' + encodeURIComponent(ap), 'POST', pedido); }
  catch (e) { if (e.status === 409) await atualizar(); throw e; }
  await atualizar();
}
async function iniciar(ap) {
  try { await acaoTablado(ap, { acao: 'iniciar' }); }
  catch (e) { if (e.status !== 401 && e.status !== 403) alert(e.message); }
}
