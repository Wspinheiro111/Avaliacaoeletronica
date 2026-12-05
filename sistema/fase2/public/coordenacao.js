// Tela 09 — coordenação geral em tempo real.
// Recebe o painel por streaming HTTP do servidor local; se cair, reconecta e, no intervalo, consulta.
import { $, h, limpar, n3, mmss, hora, tag, api, exigirLogin, sair, mostrarErro, sessao } from './comum.js';

const Q = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
const CURTO = { correcao: 'Correção', interpretacao: 'Interpretação', harmonia: 'Harmonia', musica: 'Música', indumentaria: 'Indument.', entrada: 'Entrada', saida: 'Saída' };
let painel = null, posicoesAnteriores = new Map(), movimento = new Map(), recebidoEm = 0, selecionada = null;
$('#sair').addEventListener('click', sair);

exigirLogin(['coordenador'], s => {
  $('#usuario').textContent = s.nome;
  conectar();
  setInterval(tique, 1000);
});

async function conectar() {
  for (let espera = 1000; ; espera = Math.min(espera * 2, 15000)) {
    try {
      $('#conexao').textContent = '● conectando';
      const r = await fetch('/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + sessao().token } });
      if (r.status === 401) { sair(); return; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      $('#conexao').textContent = '● ao vivo';
      espera = 1000;
      const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await leitor.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { tratarEvento(buf.slice(0, i)); buf = buf.slice(i + 2); }
      }
    } catch (e) { /* reconecta abaixo */ }
    $('#conexao').textContent = '● reconectando';
    try { receber(await api('fase2/coordenacao')); } catch (e) { if (e.status === 401) return sair(); }
    await new Promise(r => setTimeout(r, espera));
  }
}

function tratarEvento(bloco) {
  const ev = bloco.match(/^event: (.+)$/m)?.[1], dados = bloco.match(/^data: (.+)$/m)?.[1];
  if (!ev || !dados) return;
  const x = JSON.parse(dados);
  if (ev === 'painel') receber(x);
  if (ev === 'erro') { $('#conexao').textContent = '● ' + x.erro; if (x.status === 401) sair(); }
}

function receber(p) {
  for (const c of p.classificacao) for (const r of c.ranking) {
    const k = c.etapa + '|' + c.categoria + '|' + r.apresentacao_id, antes = posicoesAnteriores.get(k);
    if (antes != null && antes !== r.posicao) movimento.set(k, antes - r.posicao);
    posicoesAnteriores.set(k, r.posicao);
  }
  painel = p; recebidoEm = Date.now(); desenhar();
}

// Cronômetro local entre atualizações do servidor (o servidor continua sendo a referência).
function tique() {
  const el = $('#relogio');
  if (!el || !painel?.tablado) return;
  const s = painel.tablado.segundos + Math.floor((Date.now() - recebidoEm) / 1000);
  el.textContent = mmss(s);
  el.classList.toggle('excedido', painel.tablado.limiteSegundos != null && s > painel.tablado.limiteSegundos);
}

function desenhar() {
  const p = painel, n = p.numeros, main = $('#conteudo');
  $('#subtitulo').textContent = p.configuracao ? `Configuração v${p.configuracao.versao} · ${p.configuracao.tipo} · ${p.configuracao.tempoMinutos} min por grupo` : 'Evento sem configuração (tela 16)';
  const numeros = h('div', { class: 'numeros' },
    numero(`${n.dancaram} / ${n.apresentacoes}`, 'grupos já dançaram' + (n.gruposPrevistos != null ? ` (${n.gruposPrevistos} previstos)` : '')),
    numero(n.prontasParaHomologar, 'prontos para homologar'),
    numero(n.pendenciasRevisao, 'pendências de revisão'),
    numero(`${n.avaliadoresComSessao} / ${n.avaliadores}`, 'avaliadores com sessão ativa'));
  const mapa = h('div', { class: 'card' }, h('h2', {}, 'Andamento por quesito'), h('div', { class: 'muted' }, 'Toque em uma célula para abrir a revisão daquele quesito (somente leitura).'),
    h('table', {}, h('tr', {}, h('th', {}, 'Grupo'), h('th', {}, 'Etapa'), Q.map(q => h('th', {}, CURTO[q])), h('th', {}, 'Tablado')),
      p.mapa.map(x => h('tr', { class: x.apresentacao_id === selecionada ? 'sel' : '' },
        h('td', { class: 'celula', onclick: () => { selecionada = x.apresentacao_id; desenhar(); } }, x.grupo, x.divergencias.length ? h('div', {}, tag('urgente'), ' escala ≠ configuração') : null),
        h('td', {}, `${x.etapa} · ${x.categoria}`),
        Q.map(q => { const c = x.quesitos[q]; return h('td', { class: 'celula', title: `${c.recebidas}/${c.esperadas} fichas`, onclick: () => { if (c.estado !== 'sem_escala') open(`/fase2/revisor?ap=${encodeURIComponent(x.apresentacao_id)}&quesito=${q}`, '_blank', 'noopener'); } }, c.estado === 'liberado' || c.estado === 'dispensado' ? '✓' : tag(c.estado)); }),
        h('td', {}, x.tablado.estado === 'encerrado' ? `${mmss(x.tablado.segundos)}${x.tablado.tpo ? ' · TPO −' + n3(x.tablado.tpo) : ''}` : tag(x.tablado.estado))))));
  const classificacao = p.classificacao.map(c => h('div', { class: 'card' }, h('h2', {}, `Classificação ao vivo · ${c.etapa} · ${c.categoria}`), h('div', { class: 'muted' }, '"parcial" = ainda há quesito sem liberação. ' + c.aviso),
    h('table', {}, h('tr', {}, h('th', {}, 'Clas.'), h('th', {}, 'Entidade'), h('th', { class: 'num' }, 'Total'), h('th', {}, 'Situação'), h('th', {}, 'Mov.')),
      c.ranking.map(r => { const mv = movimento.get(c.etapa + '|' + c.categoria + '|' + r.apresentacao_id); return h('tr', {}, h('td', {}, `${r.posicao}º${r.empate ? ' (empate)' : ''}`), h('td', {}, r.grupo), h('td', { class: 'num' }, n3(r.resultado.total)), h('td', {}, tag(r.situacao), r.tpoApurado ? '' : h('span', { class: 'muted' }, ' TPO pendente')), h('td', {}, mv > 0 ? '▲' + mv : mv < 0 ? '▼' + -mv : '—')); })),
    c.aguardando.length ? h('div', { class: 'muted' }, 'Aguardando: ' + c.aguardando.map(a => `${a.grupo} (${a.motivo})`).join('; ')) : null));
  const t = p.tablado;
  const sel = p.mapa.find(x => x.apresentacao_id === selecionada);
  const tablado = h('div', { class: 'card' }, h('h2', {}, 'Agora no tablado'),
    t ? [h('div', {}, h('b', {}, t.grupo)), h('div', { class: 'linha' }, h('span', { id: 'relogio', class: 'relogio' }, mmss(t.segundos)), h('span', { class: 'muted' }, t.limiteSegundos ? 'de ' + mmss(t.limiteSegundos) : 'tempo não configurado')),
      h('div', { class: 'linha' }, h('button', { type: 'button', onclick: () => tablar(t.apresentacao_id, 'encerrar') }, 'Encerrar apresentação'), h('button', { type: 'button', class: 'sec', onclick: () => { const j = prompt('Justificativa do cancelamento do cronômetro'); if (j) tablar(t.apresentacao_id, 'cancelar', j); } }, 'Cancelar cronômetro'))]
      : h('div', { class: 'muted' }, 'Nenhum grupo no tablado.'),
    h('div', { class: 'muted' }, 'Próximo: ' + p.proximo.motivo),
    !t && sel && sel.tablado.estado !== 'encerrado' ? h('button', { type: 'button', onclick: () => tablar(sel.apresentacao_id, 'iniciar') }, `Iniciar ${sel.grupo}`) : (!t ? h('div', { class: 'muted' }, 'Selecione um grupo no mapa para iniciar o cronômetro.') : null));
  const alertas = h('div', { class: 'card' }, h('h2', {}, 'Alertas'), p.alertas.length ? p.alertas.slice(0, 30).map(a => h('div', { class: 'pend ' + (a.gravidade === 'urgente' ? 'urgente' : '') }, h('div', { class: 'linha' }, h('span', {}, a.texto), h('div', { class: 'grow' }), a.minutos != null ? h('span', { class: 'muted' }, a.minutos + ' min') : null, tag(a.gravidade)))) : h('div', { class: 'muted' }, 'Sem alertas.'));
  const revisores = h('div', { class: 'card' }, h('h2', {}, 'Revisores'), h('table', {}, p.revisores.map(r => h('tr', {}, h('td', {}, r.nome), h('td', {}, r.revisorLigado ? (r.revisores.join(', ') || h('span', { class: 'muted' }, 'sem conta')) : h('span', { class: 'muted' }, 'desligado')), h('td', {}, r.abertas ? tag('aberto') : tag('ok'), r.abertas ? ` ${r.abertas}` : '', r.aguardandoLiberacao ? ` · ${r.aguardandoLiberacao} p/ liberar` : '')))));
  const homologar = h('div', { class: 'card linha' }, h('div', {}, h('b', {}, 'Homologar resultado final'), h('div', { class: 'muted' }, `${p.homologacao.prontas} de ${p.homologacao.total} prontos. ${p.homologacao.motivo}`)), h('div', { class: 'grow' }), h('button', { type: 'button', disabled: true }, 'Homologar →'));
  limpar(main, numeros, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px' }, mapa, ...classificacao), h('div', { style: 'display:grid;gap:16px;align-content:start' }, tablado, alertas, revisores)), homologar);
  tique();
}
const numero = (v, r) => h('div', { class: 'numero' }, h('b', {}, String(v)), h('span', { class: 'muted' }, r));

async function tablar(ap, acao, justificativa) {
  try { await api('fase2/tablado/' + encodeURIComponent(ap), 'POST', { acao, ...(justificativa ? { justificativa } : {}) }); receber(await api('fase2/coordenacao')); }
  catch (e) { alert(e.message); }
}
