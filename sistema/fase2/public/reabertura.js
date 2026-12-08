// D3 — reabertura de ficha devolvida (somente coordenação geral).
// A ficha original e a assinatura anterior ficam preservadas e deixam de valer para o cálculo; o avaliador designado
// reassina uma nova versão (pelo protocolo de assinatura da fase 1) e só então a nota volta a entrar na apuração.
import { $, h, limpar, hora, api, exigirLogin, sair, mostrarErro, repetir } from './comum.js';

$('#sair').addEventListener('click', sair);
let dados = null, enviando = false, rascunhos = new Map();

exigirLogin(['coordenador'], s => {
  $('#usuario').textContent = s.nome;
  atualizar(); repetir(atualizar, 5000);
});
document.addEventListener('w9-sessao-perdida', () => { dados = null; rascunhos.clear(); });

async function atualizar() {
  if (enviando) return;
  try {
    const novo = await api('fase2/reaberturas');
    dados = novo;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) { if (e.descartada) return; $('#conexao').textContent = '● sem conexão'; if (!dados) mostrarErro($('#conteudo'), e); }
}

function formulario(d) {
  const r = rascunhos.get(d.escala_id) ?? { fundamento: '', motivo: '' };
  const sel = h('select', { name: 'fundamento', required: true, onchange: ev => { r.fundamento = ev.target.value; rascunhos.set(d.escala_id, r); } },
    h('option', { value: '' }, 'Fundamento (obrigatório)'),
    ...dados.fundamentos.map(f => h('option', { value: f.codigo, selected: r.fundamento === f.codigo }, f.rotulo)));
  const motivo = h('textarea', { name: 'motivo', rows: 3, maxlength: 1000, required: true, placeholder: 'Motivo da reabertura (obrigatório, até 1000 caracteres)', oninput: ev => { r.motivo = ev.target.value; rascunhos.set(d.escala_id, r); } }, r.motivo);
  const msg = h('div', { class: 'erro oculto' });
  const f = h('form', { class: 'reabrir', 'data-escala': d.escala_id }, sel, motivo, msg,
    h('button', { type: 'submit' }, 'Reabrir ficha para reassinatura'));
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (enviando) return;
    enviando = true;
    try {
      await api('fase2/apresentacoes/' + encodeURIComponent(d.apresentacao_id) + '/reabrir', 'POST', { escala_id: d.escala_id, fundamento: r.fundamento, motivo: r.motivo.trim() });
      rascunhos.delete(d.escala_id);
    } catch (e) { if (e.descartada) return; limpar(msg, e.message); msg.classList.remove('oculto'); enviando = false; return; }
    enviando = false; atualizar();
  });
  return f;
}

function desenhar() {
  if (!dados) return;
  const pend = dados.devolvidas_sem_reabertura, lista = dados.reaberturas;
  limpar($('#conteudo'),
    h('div', { class: 'card' }, h('h2', {}, 'Fichas devolvidas pelo revisor, aguardando decisão'),
      h('p', { class: 'muted' }, 'Somente a coordenação geral reabre. O revisor não altera nota. A reabertura invalida a assinatura anterior para o cálculo, preserva a versão anterior e exige nova assinatura do avaliador designado. Regulamento ENART 2026, art. 17 §4º e §5º.'),
      pend.length ? pend.map(d => h('div', { class: 'linha', 'data-ficha': d.escala_id },
        h('div', {}, h('b', {}, `${d.grupo} · ${d.nome_quesito}`), ' · avaliador ', d.avaliador, ' · devolvida às ', hora(d.devolvida_em)),
        h('div', { class: 'muted' }, 'Comentário do revisor: ', d.texto), formulario(d)))
      : h('div', { class: 'muted' }, 'Nenhuma ficha devolvida aguardando reabertura.')),
    h('div', { class: 'card' }, h('h2', {}, 'Reaberturas registradas (histórico imutável)'),
      lista.length ? lista.map(r => h('div', { class: 'linha', 'data-reabertura': r.id },
        h('div', {}, h('b', {}, `${r.grupo} · ${r.nome_quesito}`), ' · ciclo ', String(r.ciclo), ' · ', r.situacao === 'reassinada' ? 'reassinada (versão ' + r.nova_versao.versao + ')' : 'aguarda reassinatura do avaliador ' + r.avaliador),
        h('div', { class: 'muted' }, r.rotulo_fundamento, ' · motivo: ', r.motivo),
        h('div', { class: 'muted' }, 'Reaberta por ', r.reaberta_por, ' às ', hora(r.reaberta_em), ' · versão anterior ', String(r.versao_anterior), ' preservada')))
      : h('div', { class: 'muted' }, 'Nenhuma reabertura neste evento.')));
}
