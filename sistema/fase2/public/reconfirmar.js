// D3 — o avaliador reconfirma uma ficha reaberta pela coordenação. A tela reenvia exatamente os dados da ficha que ele já
// assinou, pela rota da fase 2 (POST /api/fase2/reaberturas/:id/enviar), com o mesmo protocolo de assinatura da fase 1:
// a nota é sempre calculada pelo servidor. Nada aqui altera valores; correção de valores exige formulário próprio.
import { $, h, limpar, n3, hora, api, exigirLogin, sair, mostrarErro, repetir, sessao } from './comum.js';

$('#sair').addEventListener('click', sair);
let lista = null, ocupado = false;
const fichas = new Map();      // escala_id -> { planilha, manifesto_hash }
const requisicoes = new Map(); // reabertura_id -> identificador de envio, reaproveitado em nova tentativa
const resultados = new Map();  // reabertura_id -> resposta final
const conferidas = new Set();

exigirLogin(['avaliador'], s => {
  $('#usuario').textContent = s.nome;
  atualizar(); repetir(atualizar, 5000);
});
document.addEventListener('w9-sessao-perdida', () => { lista = null; fichas.clear(); requisicoes.clear(); resultados.clear(); conferidas.clear(); });

async function atualizar() {
  if (ocupado) return;
  try {
    const novo = await api('fase2/reaberturas');
    for (const r of novo.reaberturas) {
      if (r.situacao !== 'aguarda_reassinatura' || fichas.has(r.escala_id)) continue;
      const f = await api('planilhas/' + encodeURIComponent(r.escala_id));
      fichas.set(r.escala_id, { planilha: f.planilha, manifesto_hash: f.cabecalho?.manifesto_hash ?? null });
    }
    lista = novo;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) { if (e.descartada) return; $('#conexao').textContent = '● sem conexão'; if (!lista) mostrarErro($('#conteudo'), e); }
}

function itens(dados) {
  const linhas = (dados?.itens ?? []).map((it, i) => {
    const valor = it.valor !== undefined ? n3(it.valor) : (it.estado ?? '—');
    const desc = it.descritivo ? ' · ' + it.descritivo : '';
    return h('div', { class: 'muted' }, `Item ${i + 1}: ${valor}${desc}`);
  });
  return h('div', {}, ...linhas, dados?.parecer ? h('div', { class: 'muted' }, 'Parecer: ', dados.parecer) : null);
}

async function assinar(r, f, msg, botao) {
  if (ocupado) return;
  ocupado = true; botao.disabled = true; limpar(msg, ''); msg.classList.add('oculto');
  try {
    if (!requisicoes.has(r.id)) requisicoes.set(r.id, crypto.randomUUID().replaceAll('-', ''));
    const corpo = { versao: r.versao_anterior, manifesto_hash: f.manifesto_hash, dados: f.planilha.dados, requisicao: requisicoes.get(r.id) };
    const caminho = 'fase2/reaberturas/' + encodeURIComponent(r.id) + '/enviar';
    const preparado = await api(caminho, 'POST', { ...corpo, preparar_assinatura: true });
    if (preparado.modo === 'individual') {
      // Chave individual deste aparelho (a mesma da fase 1): o navegador assina o desafio; a chave nunca sai do aparelho.
      const { lerPar, assinarDesafio } = await import('/assinatura-local.js');
      const escopo = sessao()?.escopo;
      const par = escopo ? await lerPar(escopo) : null;
      if (!par) throw new Error('Chave individual deste aparelho não encontrada. Procure a coordenação.');
      corpo.prova = await assinarDesafio(par, preparado);
    } else if (preparado.modo !== 'interno') throw new Error('Modo de assinatura desconhecido');
    resultados.set(r.id, await api(caminho, 'POST', corpo));
  } catch (e) {
    if (e.descartada) return;
    limpar(msg, e.message); msg.classList.remove('oculto'); botao.disabled = false;
  } finally { ocupado = false; }
  desenhar();
}

function cartao(r) {
  const f = fichas.get(r.escala_id);
  const pronto = resultados.get(r.id);
  const msg = h('div', { class: 'erro oculto' });
  const botao = h('button', { type: 'button', disabled: !conferidas.has(r.id) }, 'Reconfirmar e assinar esta ficha');
  const caixa = h('input', { type: 'checkbox', name: 'conferi', checked: conferidas.has(r.id), onchange: ev => {
    if (ev.target.checked) conferidas.add(r.id); else conferidas.delete(r.id);
    botao.disabled = !ev.target.checked || ocupado;
  } });
  botao.addEventListener('click', () => assinar(r, f, msg, botao));
  return h('div', { class: 'card', 'data-reabertura': r.id },
    h('h2', {}, `${r.grupo} · ${r.nome_quesito}`),
    h('div', { class: 'aviso' }, 'Reaberta pela coordenação (', r.reaberta_por, ' às ', hora(r.reaberta_em), '). ', r.rotulo_fundamento, '. Motivo: ', r.motivo),
    r.devolucao ? h('div', { class: 'muted' }, 'Comentário do revisor: ', r.devolucao.texto) : null,
    h('div', { class: 'muted' }, 'A versão ', String(r.versao_anterior), ' (nota ', n3(f.planilha.nota), ') fica preservada e deixa de valer para o cálculo até você reassinar.'),
    itens(f.planilha.dados),
    pronto ? h('div', { class: 'aviso', 'data-assinada': r.id }, `Ficha reassinada · versão ${pronto.versao} · nota ${n3(pronto.nota)} calculada pelo servidor`)
      : h('div', {}, h('label', { class: 'muted' }, caixa, ' Conferi os dados acima e confirmo esta ficha.'), msg, botao));
}

function desenhar() {
  if (!lista) return;
  const abertas = lista.reaberturas.filter(r => (r.situacao === 'aguarda_reassinatura' && fichas.has(r.escala_id)) || resultados.has(r.id));
  const feitas = lista.reaberturas.filter(r => r.situacao === 'reassinada' && !resultados.has(r.id));
  limpar($('#conteudo'),
    abertas.length ? abertas.map(cartao) : h('div', { class: 'card muted' }, 'Nenhuma ficha sua aguarda reconfirmação.'),
    feitas.length ? h('div', { class: 'card' }, h('h2', {}, 'Já reassinadas'), feitas.map(r => h('div', { class: 'muted' }, `${r.grupo} · ${r.nome_quesito} · versão ${r.nova_versao.versao} às ${hora(r.nova_versao.em)}`))) : null);
}
