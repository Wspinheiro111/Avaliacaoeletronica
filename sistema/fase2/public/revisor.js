// Tela 08 — revisor por quesito. Coordenação também abre em modo leitura (?quesito=...).
import { $, h, limpar, n3, sinal3, hora, tag, api, exigirLogin, sair, mostrarErro, repetir, controle, liberarControle } from './comum.js';

const params = new URLSearchParams(location.search);
// painel: o que está renderizado (sempre com apresentacao_id e versao do servidor).
// ap: a apresentação selecionada. Enquanto painel.apresentacao_id !== ap, nenhuma ação é permitida.
const estado = { ap: params.get('ap'), unidade: 0, ficha: null, painel: null, lista: null, perfil: null, geracao: 0, emAcao: false, rascunhos: new Map(), abertos: new Set(), req: null };
// Pelo menu, a coordenação chega sem quesito: começa no primeiro e escolhe os outros nesta mesma tela.
const QUESITOS = [['correcao', 'Correção'], ['interpretacao', 'Interpretação'], ['harmonia', 'Harmonia'], ['musica', 'Música'], ['indumentaria', 'Indumentária'], ['entrada', 'Entrada'], ['saida', 'Saída']];
const quesitoEscolhido = () => params.get('quesito') || 'correcao';
function escolherQuesito() {
  const nav = h('nav', { id: 'quesitos', class: 'card linha nao-imprimir', 'aria-label': 'Quesito em revisão' },
    ...QUESITOS.map(([q, nome]) => h('a', { href: '?quesito=' + q, 'aria-current': q === quesitoEscolhido() ? 'true' : null }, nome)));
  $('#conteudo').before(nav);
}
const qs = () => estado.perfil === 'coordenador' ? '?quesito=' + encodeURIComponent(quesitoEscolhido()) : '';
$('#sair').addEventListener('click', sair);

exigirLogin(['revisor', 'coordenador'], s => {
  estado.perfil = s.perfil;
  $('#usuario').textContent = s.nome + (s.perfil === 'coordenador' ? ' · somente leitura' : '');
  if (s.perfil === 'coordenador') escolherQuesito();
  atualizar(); repetir(atualizar, 5000);
});
document.addEventListener('w9-sessao-perdida', () => { $('#quesitos')?.remove(); estado.painel = null; estado.lista = null; estado.rascunhos.clear(); estado.geracao++; });

// Cada atualização tem uma geração; respostas antigas (de outra seleção ou ultrapassadas) são descartadas (P2-F2-09).
async function atualizar() {
  const geracao = ++estado.geracao, alvo = estado.ap;
  if (estado.req) estado.req.abort();
  const c = estado.req = controle();
  try {
    const lista = await api('fase2/revisao' + qs(), 'GET', null, { sinal: c.signal });
    const escolhido = alvo ?? lista.apresentacoes.find(a => a.integro)?.apresentacao_id ?? null;
    const painel = escolhido ? await api('fase2/revisao/' + encodeURIComponent(escolhido) + qs(), 'GET', null, { sinal: c.signal }) : null;
    if (geracao !== estado.geracao || estado.ap !== alvo) return; // seleção mudou durante a requisição
    estado.lista = lista; estado.ap = escolhido;
    estado.painel = painel ? { ...painel, apresentacao_id: escolhido } : null;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) {
    if (e.name === 'AbortError' || geracao !== estado.geracao) return;
    $('#conexao').textContent = '● sem conexão';
    if (e.status === 401 || e.status === 403) return; // perderSessao já limpou a tela
    if (!estado.painel) mostrarErro($('#conteudo'), e);
  } finally { liberarControle(c); if (estado.req === c) estado.req = null; }
}

function selecionar(ap) {
  if (ap === estado.ap) return;
  estado.ap = ap; estado.unidade = 0; estado.ficha = null;
  estado.painel = null; // nada da apresentação anterior continua na tela sob a nova seleção
  desenhar(); atualizar();
}

function desenhar() {
  const { lista, painel: p } = estado, main = $('#conteudo');
  if (!lista) return;
  const foco = capturarFoco();
  $('#titulo').textContent = 'Revisor · ' + lista.nome;
  const apresentacoes = h('div', { class: 'card' }, h('h2', {}, 'Apresentações'),
    h('table', {}, h('tr', {}, h('th', {}, 'Grupo'), h('th', {}, 'Etapa'), h('th', {}, 'Fichas'), h('th', {}, 'Situação')),
      lista.apresentacoes.map(a => a.integro
        ? h('tr', { class: a.apresentacao_id === estado.ap ? 'sel celula' : 'celula', onclick: () => selecionar(a.apresentacao_id) },
            h('td', {}, a.grupo), h('td', {}, a.etapa + ' · ' + a.categoria), h('td', { class: 'num' }, `${a.recebidas}/${a.esperadas}`), h('td', {}, tag(a.estado), a.abertas ? ` ${a.abertas} aberta(s)` : ''))
        : h('tr', {}, h('td', { colspan: 4 }, tag('integridade'), ' escala inválida')))));
  if (!p) return limpar(main, apresentacoes, h('div', { class: 'aviso' }, estado.ap ? 'Carregando a apresentação selecionada…' : 'Nenhuma apresentação fechada ainda.'));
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
        h('td', { class: 'muted' }, 'ainda não disponível')))),
    h('div', { class: 'muted' }, `Média da unidade ${n3(u.media)}` + (u.descarte?.length ? ` · descarte previsto: ${u.fichas.filter(f => f.descartePrevisto).map(f => `Av.${f.ordem} ${n3(f.nota)}`).join(' e ')}` : '')));
  const ficha = u.fichas.find(f => f.escala_id === estado.ficha);
  const detalhe = ficha ? desenharFicha(p, ficha) : null;
  const lado = h('div', { class: 'card' }, h('h2', {}, `Fila de revisão · ${p.abertas} aberta(s)`),
    p.devolvidas.map(d => h('div', { class: 'pend urgente' }, h('div', { class: 'linha' }, h('b', {}, `${d.avaliador} · devolvido`), h('div', { class: 'grow' }), tag('aberto')), h('div', { class: 'muted' }, d.texto + ' · ' + hora(d.em)),
      podeAgir(p) ? [acaoComTexto(p, 'retirar|' + d.escala_id, 'Retirar devolução (decisão do revisor)', 'sec', texto => agir(p, { acao: 'retirar_devolucao', escala_id: d.escala_id, texto })),
        h('div', { class: 'muted' }, 'Fica registrado como decisão do revisor. Confirmação do avaliador exige reabertura e nova assinatura.')] : null)),
    p.pendencias.map(x => h('div', { class: 'pend ' + (x.resolvida ? 'resolvida' : x.gravidade) },
      h('div', { class: 'linha' }, h('b', {}, `${x.avaliador} · ${x.titulo}`), h('div', { class: 'grow' }), tag(x.resolvida ? 'ok' : x.gravidade)),
      h('div', { class: 'muted' }, `${x.unidade} · ${x.detalhe ?? ''}`),
      x.resolvida ? h('div', { class: 'muted' }, 'Mantida: ' + x.resolucao.texto) : (podeAgir(p) && !x.bloqueiaSempre ? acaoComTexto(p, 'manter|' + x.id, 'Manter nota', 'sec', texto => agir(p, { acao: 'manter', pendencia_id: x.id, texto })) : null))),
    !p.pendencias.length && !p.devolvidas.length ? h('div', { class: 'muted' }, 'Sem pendências.') : null);
  const liberar = h('div', { class: 'card linha' },
    h('div', {}, h('b', {}, `Liberar ${p.nome} do grupo`), h('div', { class: 'muted' }, p.liberacao ? `Liberado por ${p.liberacao.usuario} às ${hora(p.liberacao.em)}` : 'Libera quando todas as fichas chegaram e as pendências foram resolvidas. Toda ação fica no histórico.')),
    h('div', { class: 'grow' }),
    podeAgir(p) || p.estado === 'pronto' ? h('button', { type: 'button', id: 'liberar', disabled: p.estado !== 'pronto' || estado.perfil !== 'revisor' || !coerente(p), onclick: () => liberarQuesito(p) }, 'Liberar para a apuração →') : null);
  const historico = h('div', { class: 'card' }, h('h2', {}, 'Histórico'), p.historico.length ? h('table', {}, p.historico.map(a => h('tr', {}, h('td', {}, hora(a.em)), h('td', {}, a.usuario), h('td', {}, a.rotulo ?? a.acao), h('td', {}, a.texto)))) : h('div', { class: 'muted' }, 'Sem ações.'));
  limpar(main, apresentacoes, cab, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px' }, tabela, detalhe), lado), liberar, historico);
  restaurarFoco(foco);
}

// Painel coerente: o que está na tela é exatamente a apresentação selecionada e não há ação em curso.
const coerente = p => p && p.apresentacao_id === estado.ap && !estado.emAcao;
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
    acaoComTexto(p, 'comentar|' + f.escala_id, 'Comentar', 'sec', texto => agir(p, { acao: 'comentar', escala_id: f.escala_id, texto })),
    !devolvida && f.estado === 'verificado' ? acaoComTexto(p, 'devolver|' + f.escala_id, 'Devolver ao avaliador ↩', 'alerta', texto => agir(p, { acao: 'devolver', escala_id: f.escala_id, texto })) : null,
    h('div', { class: 'muted' }, 'Devolver registra o pedido e bloqueia a liberação. A ficha assinada não é reaberta: a nova versão só nasce com a reabertura.'));
  return card;
}

// Comentários em edição sobrevivem à atualização automática (P3-F2-11): texto e caixa aberta
// ficam em memória por apresentação e ação, e o foco/cursor é restaurado depois de redesenhar.
function acaoComTexto(p, ref, rotulo, classe, executar) {
  const chave = p.apresentacao_id + '|' + ref;
  const rasc = estado.rascunhos.get(chave); // { texto, decisao, reconferida }
  const area = h('textarea', { placeholder: 'Comentário obrigatório', maxlength: 2000, 'data-chave': chave });
  area.value = rasc?.texto ?? '';
  // O rascunho guarda a versão da DECISÃO (fichas, pendências, devoluções) em que o texto foi começado.
  // Se ela mudar, o texto continua, mas a confirmação exige reconferência explícita (P2-F2-05).
  const vencido = () => { const r = estado.rascunhos.get(chave); return !!r && !!r.texto.trim() && r.decisao !== p.versao_decisao && r.reconferida !== p.versao_decisao; };
  const aviso = h('div', { class: 'erro oculto', 'data-reconferir': chave });
  const marca = h('input', { type: 'checkbox', 'data-reconferir-marca': chave, checked: rasc?.reconferida === p.versao_decisao, onchange: () => { const r = estado.rascunhos.get(chave); if (r) r.reconferida = marca.checked ? p.versao_decisao : null; sincronizar(); } });
  const confirmar = h('button', { type: 'button', class: classe, onclick: async () => {
    if (!coerente(p) || vencido()) return;
    if (!area.value.trim()) return area.focus();
    if (await executar(area.value.trim())) { estado.rascunhos.delete(chave); estado.abertos.delete(chave); desenhar(); }
  } }, 'Confirmar');
  function sincronizar() {
    const v = vencido(), r = estado.rascunhos.get(chave);
    aviso.classList.toggle('oculto', !(r && r.texto.trim() && r.decisao !== p.versao_decisao));
    confirmar.disabled = !coerente(p) || v;
  }
  limpar(aviso, 'O painel mudou depois que você começou este texto (fichas, pendências ou devoluções). O texto foi mantido. Confira o painel atual e marque a caixa para poder confirmar. ',
    h('label', { class: 'linha' }, marca, 'Reconferi o painel atual e mantenho este texto'));
  area.addEventListener('input', () => {
    const t = area.value, r = estado.rascunhos.get(chave);
    if (!t.trim() && !r?.reconferida) estado.rascunhos.delete(chave);
    else estado.rascunhos.set(chave, { texto: t, decisao: r?.decisao ?? p.versao_decisao, reconferida: r?.reconferida ?? null });
    sincronizar();
  });
  const caixa = h('div', { class: estado.abertos.has(chave) ? '' : 'oculto', style: 'display:grid;gap:6px;margin-top:6px' }, area, aviso, confirmar);
  sincronizar();
  return h('div', {}, h('button', { type: 'button', class: classe, onclick: () => { caixa.classList.toggle('oculto'); if (caixa.classList.contains('oculto')) estado.abertos.delete(chave); else estado.abertos.add(chave); } }, rotulo), caixa);
}
function capturarFoco() {
  const a = document.activeElement;
  return a?.dataset?.chave ? { chave: a.dataset.chave, ini: a.selectionStart, fim: a.selectionEnd } : null;
}
function restaurarFoco(f) {
  if (!f) return;
  const a = [...document.querySelectorAll('textarea[data-chave]')].find(x => x.dataset.chave === f.chave);
  if (a) { a.focus(); a.setSelectionRange(f.ini, f.fim); }
}

// Toda ação leva a apresentação e a versão do painel renderizado. Se o servidor mudou, 409: recarrega
// mantendo o texto digitado para o revisor conferir de novo (P2-F2-05/09).
async function agir(p, corpo) {
  if (!coerente(p)) return false;
  estado.emAcao = true;
  try { await api('fase2/revisao/' + encodeURIComponent(p.apresentacao_id) + '/acoes', 'POST', { ...corpo, versao: p.versao }); return true; }
  catch (e) { if (e.status !== 401 && e.status !== 403) alert(e.message); return false; }
  finally { estado.emAcao = false; await atualizar(); }
}
async function liberarQuesito(p) {
  if (!coerente(p)) return;
  if (!confirm('Liberar este quesito do grupo para a apuração? A liberação é definitiva.')) return;
  estado.emAcao = true;
  try { await api('fase2/revisao/' + encodeURIComponent(p.apresentacao_id) + '/liberar', 'POST', { manifesto_hash: p.manifesto_hash, versao: p.versao }); }
  catch (e) { if (e.status !== 401 && e.status !== 403) alert(e.message); }
  finally { estado.emAcao = false; await atualizar(); }
}
