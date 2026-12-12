// Tela 22 — substituição de dançarino, lado da organização: pedidos das entidades com a conferência automática
// (documento, outro grupo, mesma função, autorização de menor, prazo, limite), anexos, pedir ajuste e aprovar.
// Aprovar troca o dançarino na lista vigente do grupo, atualiza os crachás da portaria e grava no histórico quem saiu e quem entrou.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, dataHora, dataCurta, baixar, listaConferencia, ROTULO_PAR, ROTULO_CATEGORIA } from './fase3.js';

const MODALIDADE = { dancas_tradicionais: 'Danças tradicionais', entrada_saida: 'Entrada e saída', dancas_salao: 'Danças de salão' };
const ROTULO = { em_analise: 'em análise', ajuste: 'aguardando entidade', aprovada: 'aprovada', cancelada: 'cancelada' };
const CLASSE = { em_analise: 'conferir', ajuste: 'urgente', aprovada: 'ok', cancelada: 'rascunho' };
const filtro = new URLSearchParams(location.search).get('inscricao');
let painel = null, sel = null, mensagem = null, ocupado = false, geracao = 0, parecer = '', limite = null;

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { painel = null; geracao++; });
exigirLogin(['coordenador'], s => { $('#usuario').textContent = 'Organização · ' + s.nome; carregar(); });

async function carregar() {
  const minha = ++geracao;
  try {
    const p = await api('fase3/substituicoes');
    if (minha !== geracao) return;
    painel = p; limite = p.config.limite === null ? '' : String(p.config.limite); $('#conexao').textContent = '● sincronizado';
    const visiveis = lista();
    if (!sel || !visiveis.some(x => x.id === sel)) sel = visiveis.find(x => x.situacao === 'em_analise')?.id ?? visiveis[0]?.id ?? null;
    desenhar();
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}
const lista = () => painel.pedidos.filter(p => !filtro || p.inscricao_id === filtro);
async function acao(fn, texto) {
  if (ocupado) return;
  ocupado = true; desenhar();
  try { await fn(); mensagem = { tipo: 'sucesso', texto }; parecer = ''; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message + (e.detalhes ? ': ' + e.detalhes.map(x => x.rotulo).join('; ') : '') }; }
  finally { ocupado = false; }
  await carregar();
}

function desenhar() {
  if (!painel || !sessao()) return;
  const c = painel.contagem;
  const numeros = h('div', { class: 'numeros', id: 'numeros' }, ['em_analise', 'ajuste', 'aprovada', 'cancelada'].map(k => h('div', { class: 'numero' }, h('b', {}, String(c[k])), ROTULO[k])));
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null; mensagem = null;
  const campoLimite = h('input', { id: 'limite', type: 'number', min: 0, max: 80, placeholder: 'sem limite', disabled: ocupado, style: 'width:110px', oninput: e => { limite = e.target.value; } });
  campoLimite.value = limite;
  const regras = h('div', { class: 'card' }, h('div', { class: 'linha' },
    h('span', {}, 'Prazo de substituição: ', h('b', {}, painel.prazo ? dataHora(painel.prazo) : 'sem prazo')), h('span', { class: 'grow' }),
    h('label', { class: 'linha' }, 'Limite por grupo', campoLimite),
    h('button', { type: 'button', class: 'sec', id: 'salvar-limite', disabled: ocupado, onclick: () => acao(() => api('fase3/substituicoes/config', 'PUT', { limite: limite === '' ? null : Number(limite), versao: painel.config.versao }), 'Limite salvo.') }, 'Salvar')),
    filtro ? h('div', { class: 'muted', style: 'margin-top:6px' }, 'Mostrando só um grupo. ', h('a', { href: '/fase3/substituicoes' }, 'Ver todos')) : null);
  const pedidos = lista();
  const tabela = h('div', { class: 'card' }, h('h2', {}, 'Pedidos'),
    pedidos.length ? h('table', { id: 'pedidos' }, h('tr', {}, ['Grupo', 'Sai', 'Entra', 'Motivo', 'Anexo', 'Situação'].map(t => h('th', {}, t))),
      pedidos.map(p => h('tr', { class: 'clicavel' + (p.id === sel ? ' sel' : ''), 'data-pedido': p.id, onclick: () => { sel = p.id; parecer = ''; desenhar(); } },
        h('td', {}, h('b', {}, p.entidade), h('div', { class: 'muted' }, (MODALIDADE[p.modalidade] ?? p.modalidade) + ' · ' + (ROTULO_CATEGORIA[p.categoria] ?? p.categoria))),
        h('td', {}, p.sai.nome),
        h('td', {}, h('b', {}, p.entra.nome), h('div', { class: 'muted' }, (ROTULO_PAR[p.entra.par] ?? p.entra.par) + ' · doc. ' + p.entra.documento)),
        h('td', {}, p.motivo, p.fora_do_prazo ? h('div', { class: 'muted' }, 'fora do prazo') : null),
        h('td', {}, p.anexos.length ? '📎 ' + p.anexos.length : '—'),
        h('td', {}, h('span', { class: 'tag t-' + CLASSE[p.situacao], 'data-situacao': p.situacao }, ROTULO[p.situacao])))))
      : h('div', { class: 'muted' }, 'Nenhum pedido de substituição.'));
  limpar($('#conteudo'), numeros, msg, regras, h('div', { class: 'grid2' }, tabela, lateral()));
}

function lateral() {
  const p = painel.pedidos.find(x => x.id === sel);
  if (!p) return h('div', {});
  const decide = p.situacao === 'em_analise';
  const txt = h('textarea', { id: 'parecer', rows: 4, maxlength: 2000, disabled: ocupado, oninput: e => { parecer = e.target.value; },
    placeholder: p.fora_do_prazo ? 'Justificativa aceita (obrigatória: pedido fora do prazo)' : 'Parecer (opcional para aprovar; obrigatório para pedir ajuste)' });
  txt.value = parecer;
  const erroDl = e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); };
  return h('div', { style: 'display:grid;gap:16px;align-content:start' },
    h('div', { class: 'card', id: 'detalhe' }, h('h2', {}, p.sai.nome + ' → ' + p.entra.nome),
      h('div', { class: 'muted' }, p.entidade + ' · pedido em ' + dataHora(p.criado_em) + (p.criado_por ? ' por ' + p.criado_por : '')),
      h('div', { class: 'resumo', style: 'margin:8px 0' }, ...[['Entra', p.entra.nome], ['Par', ROTULO_PAR[p.entra.par] ?? p.entra.par], ['Nascimento', p.entra.nascimento.split('-').reverse().join('/')], ['Documento', p.entra.documento], ['Motivo', p.motivo]]
        .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v)))),
      p.conferencia ? h('div', { id: 'conferencia-sub' }, h('h2', {}, 'Conferência automática'), listaConferencia(p.conferencia)) : null,
      p.anexos.length ? h('div', { class: 'acoes', style: 'margin-top:8px' }, p.anexos.map(a => h('button', { type: 'button', class: 'sec', onclick: () => baixar(a, 'substituicoes/anexos').catch(erroDl) },
        '⤓ ' + (a.tipo === 'autorizacao_menor' ? 'Autorização' : 'Comprovante') + ' · ' + a.nome))) : null,
      p.mensagem ? h('div', { class: 'aviso', style: 'margin-top:8px' }, h('b', {}, p.situacao === 'aprovada' ? 'Parecer: ' : 'Mensagem à entidade: '), p.mensagem) : null,
      decide ? h('div', { style: 'display:grid;gap:8px;margin-top:10px' }, txt,
        h('div', { class: 'acoes' },
          h('button', { type: 'button', class: 'sec', id: 'pedir-ajuste', disabled: ocupado, onclick: () => acao(() => api('fase3/substituicoes/' + p.id + '/ajuste', 'POST', { versao: p.versao, mensagem: parecer }), 'Ajuste pedido à entidade.') }, 'Pedir ajuste'),
          h('button', { type: 'button', id: 'aprovar', disabled: ocupado || !p.conferencia?.podeAprovar, onclick: () => acao(() => api('fase3/substituicoes/' + p.id + '/aprovar', 'POST', { versao: p.versao, mensagem: parecer.trim() || null }), 'Substituição aprovada: lista do grupo e crachás atualizados.') }, 'Aprovar')))
        : null),
    h('div', { class: 'card resumo', id: 'registro' }, h('h2', {}, 'Fica registrado'),
      h('div', {}, h('span', {}, 'Pedido'), h('b', {}, dataHora(p.criado_em))),
      p.decidido_em ? h('div', {}, h('span', {}, ROTULO[p.situacao] + (p.decidido_por ? ' · ' + p.decidido_por : '')), h('b', {}, dataHora(p.decidido_em))) : null,
      p.sequencia ? h('div', {}, h('span', {}, 'Substituição nº'), h('b', {}, String(p.sequencia))) : null,
      h('p', { class: 'muted' }, 'Ao aprovar, a lista do grupo, o cartão tradicionalista pedido e os crachás da portaria passam a valer para quem entrou. O histórico guarda quem saiu, quem entrou e quando.')));
}
