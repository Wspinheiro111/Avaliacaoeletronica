// Tela 23 — documentos do grupo, lado da organização: lista das inscrições com a situação de cada documento,
// leitura das versões enviadas, aprovação (parecer opcional) e devolução com o que corrigir. Tudo fica no histórico.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, dataHora, dataCurta, baixar, etiquetaDocumento, ROTULO_DOCUMENTO, ROTULO_CATEGORIA } from './fase3.js';

const MODALIDADE = { dancas_tradicionais: 'Danças tradicionais', entrada_saida: 'Entrada e saída', dancas_salao: 'Danças de salão' };
let painel = null, sel = null, detalhe = null, docSel = null, mensagem = null, ocupado = false, geracao = 0, parecer = '';

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { painel = null; detalhe = null; geracao++; });
exigirLogin(['coordenador'], s => { $('#usuario').textContent = 'Organização · ' + s.nome; carregar(); });

async function carregar() {
  const minha = ++geracao;
  try {
    const p = await api('fase3/documentos');
    if (minha !== geracao) return;
    painel = p; $('#conexao').textContent = '● sincronizado';
    $('#prazo').textContent = p.prazo ? '🗓 entrega até ' + dataCurta(p.prazo) : 'sem prazo de entrega';
    if (sel && p.inscricoes.some(i => i.id === sel)) { const d = await api('fase3/inscricoes/' + sel + '/documentos'); if (minha !== geracao) return; detalhe = d; }
    else { sel = null; detalhe = null; }
    desenhar();
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}
async function abrir(id) {
  if (ocupado) return;
  const minha = geracao;
  try { const d = await api('fase3/inscricoes/' + id + '/documentos'); if (minha !== geracao) return; sel = id; detalhe = d; docSel = d.itens.find(x => x.situacao === 'em_analise')?.tipo ?? d.itens[0]?.tipo ?? null; parecer = ''; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; }
  desenhar();
}
async function acao(fn, texto) {
  if (ocupado) return;
  ocupado = true; desenhar();
  try { detalhe = await fn(); mensagem = { tipo: 'sucesso', texto }; parecer = ''; ocupado = false; await carregar(); return; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; if (e.codigo === 'W9_FASE3_CONFLITO') { ocupado = false; await carregar(); return; } }
  finally { ocupado = false; }
  desenhar();
}

function desenhar() {
  if (!painel || !sessao()) return;
  const c = painel.contagem;
  const numeros = h('div', { class: 'numeros', id: 'numeros' }, ['em_analise', 'devolvido', 'faltando', 'aprovado', 'nao_se_aplica']
    .map(k => h('div', { class: 'numero' }, h('b', {}, String(c[k])), ROTULO_DOCUMENTO[k])));
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null; mensagem = null;
  const lista = h('div', { class: 'card' }, h('h2', {}, 'Grupos'),
    painel.inscricoes.length ? h('table', { id: 'grupos' }, h('tr', {}, ['Entidade', 'Modalidade', 'Em análise', 'Obrigatórios pendentes'].map(t => h('th', {}, t))),
      painel.inscricoes.map(i => h('tr', { class: 'clicavel' + (i.id === sel ? ' sel' : ''), 'data-inscricao': i.id, onclick: () => abrir(i.id) },
        h('td', {}, h('b', {}, i.entidade), h('div', { class: 'muted' }, i.cidade + ' · ' + i.regiao)),
        h('td', {}, (MODALIDADE[i.modalidade] ?? i.modalidade) + ' · ' + (ROTULO_CATEGORIA[i.categoria] ?? i.categoria)),
        h('td', { class: 'num' }, String(i.em_analise)),
        h('td', { class: 'num' }, i.faltam_obrigatorios ? String(i.faltam_obrigatorios) : '✓'))))
      : h('div', { class: 'muted' }, 'Nenhuma inscrição enviada ainda.'));
  limpar($('#conteudo'), numeros, msg, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px;align-content:start' }, lista, tabela()), lateral()));
}

function tabela() {
  if (!detalhe) return h('div', { class: 'card muted' }, 'Escolha um grupo para ver os documentos.');
  const ins = detalhe.inscricao;
  return h('div', { class: 'card', id: 'documentos' },
    h('h2', {}, ins.entidade + ' · ' + (MODALIDADE[ins.modalidade] ?? ins.modalidade) + ' · ' + (ROTULO_CATEGORIA[ins.categoria] ?? ins.categoria)),
    h('table', {}, h('tr', {}, ['Documento', 'Quem aprova', 'Prazo', 'Enviado', 'Situação'].map(t => h('th', {}, t))),
      detalhe.itens.map(it => h('tr', { class: 'clicavel' + (it.tipo === docSel ? ' sel' : ''), 'data-doc': it.tipo, onclick: () => { docSel = it.tipo; parecer = ''; desenhar(); } },
        h('td', {}, h('b', {}, it.nome), it.obrigatorio ? null : h('span', { class: 'muted' }, ' (se houver)')),
        h('td', {}, it.aprova), h('td', {}, dataCurta(detalhe.prazo)),
        h('td', {}, it.envios[0] ? dataCurta(it.envios[0].criado_em) + ' · v' + it.envios[0].numero : '—'),
        h('td', {}, etiquetaDocumento(it.situacao))))),
    h('p', { class: 'muted', style: 'margin-top:8px' }, 'Descontos ligados a documentos (letras, ritmo fora da lista) continuam sendo aplicados pelo avaliador na planilha, como hoje.'));
}

function lateral() {
  const it = detalhe?.itens.find(x => x.tipo === docSel);
  if (!it) return h('div', {});
  const decide = it.situacao === 'em_analise' || it.situacao === 'nao_se_aplica';
  const txt = h('textarea', { id: 'parecer', rows: 5, maxlength: 2000, placeholder: it.situacao === 'em_analise' ? 'Parecer (opcional para aprovar; obrigatório para devolver)' : 'O que a entidade precisa corrigir', disabled: ocupado, oninput: e => { parecer = e.target.value; } });
  txt.value = parecer;
  return h('div', { style: 'display:grid;gap:16px;align-content:start' },
    h('div', { class: 'card', id: 'avaliacao' }, h('h2', {}, it.nome), h('div', { class: 'muted' }, 'Aprova: ' + it.aprova),
      h('div', { style: 'margin:8px 0' }, etiquetaDocumento(it.situacao)),
      it.envios[0] ? h('button', { type: 'button', class: 'sec', id: 'abrir-doc', onclick: () => baixar(it.envios[0], 'documentos').catch(e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); }) }, '⤓ Abrir ' + it.envios[0].nome + ' (v' + it.envios[0].numero + ')') : null,
      it.parecer ? h('div', { class: 'aviso', style: 'margin-top:8px' }, h('b', {}, it.situacao === 'devolvido' ? 'Devolvido: ' : 'Parecer: '), it.parecer) : null,
      decide ? h('div', { style: 'display:grid;gap:8px;margin-top:10px' }, txt,
        h('div', { class: 'acoes' },
          it.situacao === 'em_analise' ? h('button', { type: 'button', id: 'aprovar', disabled: ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + detalhe.inscricao.id + '/documentos/' + it.tipo + '/aprovar', 'POST', { versao: it.versao, documento_id: it.documento_id, parecer: parecer.trim() || null }), 'Documento aprovado.') }, 'Aprovar') : null,
          h('button', { type: 'button', class: 'sec', id: 'devolver', disabled: ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + detalhe.inscricao.id + '/documentos/' + it.tipo + '/devolver', 'POST', { versao: it.versao, parecer }), 'Documento devolvido para a entidade.') }, 'Devolver com parecer')))
        : null),
    h('div', { class: 'card resumo', id: 'registro' }, h('h2', {}, 'Fica registrado'),
      it.envios.length ? it.envios.map(v => h('div', {}, h('span', {}, 'v' + v.numero + ' · ' + v.nome + ' · ' + dataHora(v.criado_em)),
        h('button', { type: 'button', class: 'sec', onclick: () => baixar(v, 'documentos').catch(e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); }) }, '⤓')))
        : h('div', { class: 'muted' }, 'Nenhum envio.'),
      it.decidido_em ? h('div', {}, h('span', {}, (it.situacao === 'aprovado' ? 'Aprovado' : 'Decidido') + ' por ' + (it.decidido_por ?? '—')), h('b', {}, dataHora(it.decidido_em))) : null,
      h('p', { class: 'muted' }, 'Cada versão fica guardada com sua impressão digital (sha256). Nada é apagado.')));
}
