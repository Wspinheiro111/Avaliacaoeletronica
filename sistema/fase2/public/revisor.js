// Tela 08 — revisor por quesito. Coordenação também abre em modo leitura (?quesito=...).
import { $, h, limpar, n3, sinal3, hora, tag, api, exigirLogin, sair, mostrarErro } from './comum.js';

const params = new URLSearchParams(location.search);
const estado = { ap: params.get('ap'), unidade: 0, ficha: null, painel: null, lista: null, perfil: null };
const qs = () => estado.perfil === 'coordenador' ? '?quesito=' + encodeURIComponent(params.get('quesito') ?? '') : '';
$('#sair').addEventListener('click', sair);

exigirLogin(['revisor', 'coordenador'], s => {
  estado.perfil = s.perfil;
  $('#usuario').textContent = s.nome + (s.perfil === 'coordenador' ? ' · somente leitura' : '');
  atualizar(); setInterval(atualizar, 5000);
});

async function atualizar() {
  const main = $('#conteudo');
  try {
    estado.lista = await api('fase2/revisao' + qs());
    if (!estado.ap && estado.lista.apresentacoes.length) estado.ap = estado.lista.apresentacoes.find(a => a.integro)?.apresentacao_id ?? null;
    estado.painel = estado.ap ? await api('fase2/revisao/' + encodeURIComponent(estado.ap) + qs()) : null;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) { $('#conexao').textContent = '● sem conexão'; if (!estado.painel) mostrarErro(main, e); }
}

function desenhar() {
  const { lista, painel: p } = estado, main = $('#conteudo');
  $('#titulo').textContent = 'Revisor · ' + lista.nome;
  const apresentacoes = h('div', { class: 'card' }, h('h2', {}, 'Apresentações'),
    h('table', {}, h('tr', {}, h('th', {}, 'Grupo'), h('th', {}, 'Etapa'), h('th', {}, 'Fichas'), h('th', {}, 'Situação')),
      lista.apresentacoes.map(a => a.integro
        ? h('tr', { class: a.apresentacao_id === estado.ap ? 'sel celula' : 'celula', onclick: () => { estado.ap = a.apresentacao_id; estado.unidade = 0; estado.ficha = null; atualizar(); } },
            h('td', {}, a.grupo), h('td', {}, a.etapa + ' · ' + a.categoria), h('td', { class: 'num' }, `${a.recebidas}/${a.esperadas}`), h('td', {}, tag(a.estado), a.abertas ? ` ${a.abertas} aberta(s)` : ''))
        : h('tr', {}, h('td', { colspan: 4 }, tag('integridade'), ' manifesto inválido')))));
  if (!p) return limpar(main, apresentacoes, h('div', { class: 'aviso' }, 'Nenhuma apresentação fechada ainda.'));
  const u = p.unidades[Math.min(estado.unidade, p.unidades.length - 1)];
  const interp = p.quesito === 'interpretacao';
  const cab = h('div', { class: 'card' },
    h('div', { class: 'linha' }, h('h2', {}, `${p.grupo} · ${p.cidade ?? ''}`), h('span', { class: 'muted' }, `${p.etapa} · ${p.categoria}`), h('div', { class: 'grow' }), tag(p.estado)),
    h('div', { class: 'linha' }, p.unidades.map((x, i) => h('button', { class: i === estado.unidade ? '' : 'sec', type: 'button', onclick: () => { estado.unidade = i; estado.ficha = null; desenhar(); } }, x.rotulo))),
    !p.revisorLigado ? h('div', { class: 'aviso' }, 'Revisor desligado neste quesito pela configuração do evento: o quesito é liberado ao receber todas as fichas.') : null);
  const tabela = h('div', { class: 'card' }, h('h2', {}, `Revisão · ${p.nome} · ${u.rotulo}`),
    h('div', { class: 'muted' }, '🔒 Você vê apenas os avaliadores deste quesito. Notas exibidas são as assinadas; nada é recalculado aqui.'),
    h('table', {},
      h('tr', {}, h('th', {}, 'Avaliador'), h('th', {}, 'Status'), interp ? [h('th', { class: 'num' }, 'A (soma)'), h('th', { class: 'num' }, 'B (média)'), h('th', { class: 'num' }, 'C')] : null, h('th', { class: 'num' }, 'Nota'), h('th', { class: 'num' }, 'Desvio'), h('th', {}, 'Descritivos'), h('th', {}, 'Vídeo')),
      u.fichas.map(f => h('tr', { class: [f.escala_id === estado.ficha ? 'sel' : '', f.descartePrevisto ? 'descartada' : '', 'celula'].join(' '), onclick: () => { estado.ficha = f.escala_id; desenhar(); } },
        h('td', {}, `Av.${f.ordem} · ${f.avaliador}`),
        h('td', {}, tag(p.devolvidas.some(d => d.escala_id === f.escala_id) ? 'devolvido' : f.estado)),
        interp ? [h('td', { class: 'num' }, n3(f.detalhe?.A)), h('td', { class: 'num' }, n3(f.detalhe?.B)), h('td', { class: 'num' }, f.detalhe ? (f.detalhe.C ? '−' + n3(f.detalhe.C) : n3(0)) : '—')] : null,
        h('td', { class: 'num nota' }, n3(f.nota)), h('td', { class: 'num' }, sinal3(f.desvio)),
        h('td', {}, f.detalhe ? `${f.detalhe.descritivos.preenchidos}/${f.detalhe.descritivos.total}` : '—'),
        h('td', { class: 'muted' }, 'fase 4')))),
    h('div', { class: 'muted' }, `Média da unidade ${n3(u.media)}` + (u.descarte?.length ? ` · descarte previsto: ${u.fichas.filter(f => f.descartePrevisto).map(f => `Av.${f.ordem} ${n3(f.nota)}`).join(' e ')}` : '')));
  const ficha = u.fichas.find(f => f.escala_id === estado.ficha);
  const detalhe = ficha ? desenharFicha(p, ficha) : null;
  const lado = h('div', { class: 'card' }, h('h2', {}, `Fila de revisão · ${p.abertas} aberta(s)`),
    p.devolvidas.map(d => h('div', { class: 'pend urgente' }, h('div', { class: 'linha' }, h('b', {}, `${d.avaliador} · devolvido`), h('div', { class: 'grow' }), tag('aberto')), h('div', { class: 'muted' }, d.texto + ' · ' + hora(d.em)),
      podeAgir(p) ? acaoComTexto('Encerrar devolução (nota mantida)', 'sec', texto => agir({ acao: 'encerrar_devolucao', escala_id: d.escala_id, texto })) : null)),
    p.pendencias.map(x => h('div', { class: 'pend ' + (x.resolvida ? 'resolvida' : x.gravidade) },
      h('div', { class: 'linha' }, h('b', {}, `${x.avaliador} · ${x.titulo}`), h('div', { class: 'grow' }), tag(x.resolvida ? 'ok' : x.gravidade)),
      h('div', { class: 'muted' }, `${x.unidade} · ${x.detalhe ?? ''}`),
      x.resolvida ? h('div', { class: 'muted' }, 'Mantida: ' + x.resolucao.texto) : (podeAgir(p) && !x.bloqueiaSempre ? acaoComTexto('Manter nota', 'sec', texto => agir({ acao: 'manter', pendencia_id: x.id, texto })) : null))),
    !p.pendencias.length && !p.devolvidas.length ? h('div', { class: 'muted' }, 'Sem pendências.') : null);
  const liberar = h('div', { class: 'card linha' },
    h('div', {}, h('b', {}, `Liberar ${p.nome} do grupo`), h('div', { class: 'muted' }, p.liberacao ? `Liberado por ${p.liberacao.usuario} às ${hora(p.liberacao.em)}` : 'Libera quando todas as fichas chegaram e as pendências foram resolvidas. Toda ação fica no histórico.')),
    h('div', { class: 'grow' }),
    podeAgir(p) || p.estado === 'pronto' ? h('button', { type: 'button', disabled: p.estado !== 'pronto' || estado.perfil !== 'revisor', onclick: liberarQuesito }, 'Liberar para a apuração →') : null);
  const historico = h('div', { class: 'card' }, h('h2', {}, 'Histórico'), p.historico.length ? h('table', {}, p.historico.map(a => h('tr', {}, h('td', {}, hora(a.em)), h('td', {}, a.usuario), h('td', {}, a.acao), h('td', {}, a.texto)))) : h('div', { class: 'muted' }, 'Sem ações.'));
  limpar(main, apresentacoes, cab, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px' }, tabela, detalhe), lado), liberar, historico);
}

const podeAgir = p => estado.perfil === 'revisor' && p.revisorLigado && !p.liberacao;

function desenharFicha(p, f) {
  const d = f.detalhe;
  const card = h('div', { class: 'card' }, h('h2', {}, `Planilha do Av.${f.ordem} · ${f.avaliador}`));
  if (!d) return limpar(card, h('h2', {}, `Av.${f.ordem} · ${f.avaliador}`), h('div', { class: 'muted' }, 'Ficha ainda não enviada ou não verificada.'));
  if (d.itens) card.append(h('table', {}, d.itens.map(i => h('tr', {}, h('td', {}, `${i.n} ${i.nome ?? ''}`), h('td', { class: 'num' }, n3(i.valor)), h('td', {}, i.descritivo || h('span', { class: 'muted' }, '(sem descritivo)'))))));
  if (d.descontos) card.append(d.descontos.length ? h('table', {}, d.descontos.map(x => h('tr', {}, h('td', {}, x.item), h('td', { class: 'num' }, '−' + n3(x.valor)), h('td', {}, x.quem), h('td', {}, x.descritivo)))) : h('div', { class: 'muted' }, 'Sem descontos.'));
  if (d.descritivoTradicionalidade) card.append(h('div', {}, 'Tradicionalidade: ' + d.descritivoTradicionalidade));
  card.append(h('div', {}, h('b', {}, 'Parecer: '), d.parecer || '—'));
  const devolvida = p.devolvidas.some(x => x.escala_id === f.escala_id);
  if (podeAgir(p)) card.append(
    acaoComTexto('Comentar', 'sec', texto => agir({ acao: 'comentar', escala_id: f.escala_id, texto })),
    !devolvida && f.estado === 'verificado' ? acaoComTexto('Devolver ao avaliador ↩', 'alerta', texto => agir({ acao: 'devolver', escala_id: f.escala_id, texto })) : null,
    h('div', { class: 'muted' }, 'Devolver registra o pedido e bloqueia a liberação. A ficha assinada não é reaberta: nova versão depende do protocolo da fase 1.'));
  return card;
}

function acaoComTexto(rotulo, classe, executar) {
  const area = h('textarea', { placeholder: 'Comentário obrigatório', maxlength: 2000 });
  const caixa = h('div', { class: 'oculto', style: 'display:grid;gap:6px;margin-top:6px' }, area, h('button', { type: 'button', class: classe, onclick: async () => { if (!area.value.trim()) return area.focus(); await executar(area.value.trim()); } }, 'Confirmar'));
  return h('div', {}, h('button', { type: 'button', class: classe, onclick: () => caixa.classList.toggle('oculto') }, rotulo), caixa);
}

async function agir(corpo) {
  try { await api('fase2/revisao/' + encodeURIComponent(estado.ap) + '/acoes', 'POST', corpo); await atualizar(); }
  catch (e) { alert(e.message); }
}
async function liberarQuesito() {
  if (!confirm('Liberar este quesito do grupo para a apuração? A liberação é definitiva.')) return;
  try { await api('fase2/revisao/' + encodeURIComponent(estado.ap) + '/liberar', 'POST', { manifesto_hash: estado.painel.manifesto_hash }); await atualizar(); }
  catch (e) { alert(e.message); }
}
