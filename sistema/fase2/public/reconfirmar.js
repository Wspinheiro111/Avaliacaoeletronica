// D3 — o avaliador reconfirma uma ficha reaberta pela coordenação. A tela reenvia exatamente os dados da ficha que ele já
// assinou, pela rota da fase 2 (POST /api/fase2/reaberturas/:id/enviar), com o mesmo protocolo de assinatura da fase 1:
// a nota é sempre calculada pelo servidor. Nada aqui altera valores; correção de valores exige formulário próprio.
import { $, h, limpar, n3, hora, api, exigirLogin, sair, mostrarErro, repetir, sessao } from './comum.js';

$('#sair').addEventListener('click', sair);
let lista = null, ocupado = false, geracao = 0;
const fichas = new Map();      // reabertura_id -> { chave, ficha } (chave = reabertura + versão + hash anterior)
const requisicoes = new Map(); // reabertura_id -> identificador de envio, reaproveitado em nova tentativa
const resultados = new Map();  // reabertura_id -> resposta final
const erros = new Map();       // reabertura_id -> mensagem do último erro (persiste nas atualizações até nova tentativa)
const conferidas = new Set();

let layout = null;
const carregarLayout = async () => (layout ??= await import('/comprovante-layout.js'));

exigirLogin(['avaliador'], s => {
  $('#usuario').textContent = s.nome;
  atualizar(); repetir(atualizar, 5000);
});
document.addEventListener('w9-sessao-perdida', () => { lista = null; fichas.clear(); requisicoes.clear(); resultados.clear(); erros.clear(); conferidas.clear(); });

const chaveDe = r => `${r.id}|${r.versao_anterior}|${r.hash_anterior}`;

async function atualizar() {
  if (ocupado) return;
  const minha = ++geracao;
  try {
    const novo = await api('fase2/reaberturas');
    const lidas = new Map();
    for (const r of novo.reaberturas) {
      if (r.situacao !== 'aguarda_reassinatura') continue;
      const atual = fichas.get(r.id);
      if (atual?.chave === chaveDe(r)) continue;
      // A ficha vem da versão IMEDIATAMENTE anterior à reabertura (verificada no servidor), nunca da original da fase 1.
      const f = await api('fase2/reaberturas/' + encodeURIComponent(r.id) + '/ficha');
      if (f.versao !== r.versao_anterior || f.hash !== r.hash_anterior) throw Object.assign(new Error('A ficha recebida não é a versão anterior desta reabertura. Procure a coordenação.'), { status: 409 });
      lidas.set(r.id, { chave: chaveDe(r), ficha: f });
    }
    // Resposta atrasada (outra atualização começou ou uma assinatura está em curso) não sobrescreve o estado da operação.
    await carregarLayout().catch(() => {});
    if (minha !== geracao || ocupado) return;
    for (const [id, f] of lidas) { fichas.set(id, f); erros.delete(id); }
    for (const id of [...fichas.keys()]) if (!novo.reaberturas.some(r => r.id === id && r.situacao === 'aguarda_reassinatura')) fichas.delete(id);
    lista = novo;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) { if (e.descartada) return; $('#conexao').textContent = '● sem conexão'; if (!lista) mostrarErro($('#conteudo'), e); }
}

// Conferência integral: as mesmas linhas do comprovante da fase 1 (ocorrências, descontos, valorização, tradicionalidade,
// fiscalização de pilcha, instrumento/parte/compasso, justificativas e parecer), a partir do registro autenticado.
function conferencia(snap) {
  if (!layout) return h('div', { class: 'erro', 'data-ficha-ilegivel': '' }, 'Não foi possível carregar o formato da ficha. Procure a coordenação.');
  try {
    const v = layout.linhasComprovante(snap);
    return h('div', {},
      h('table', { 'data-ficha-completa': '' },
        h('thead', {}, h('tr', {}, ['Critério / ocorrência', 'Tipo', 'Valor', 'Descritivo / identificação'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, v.rows.map(l => h('tr', {}, l.map(c => h('td', {}, c)))))),
      h('div', { class: 'muted' }, h('strong', {}, 'Parecer: '), v.parecer));
  } catch (e) { return h('div', { class: 'erro', 'data-ficha-ilegivel': '' }, 'Esta ficha não pôde ser exibida por completo (' + e.message + '). Procure a coordenação.'); }
}

async function assinar(r, f, botao) {
  if (ocupado) return;
  ocupado = true; geracao++; botao.disabled = true; erros.delete(r.id);
  try {
    if (!requisicoes.has(r.id)) requisicoes.set(r.id, crypto.randomUUID().replaceAll('-', ''));
    const corpo = { versao: f.ficha.versao, hash_anterior: f.ficha.hash, manifesto_hash: f.ficha.manifesto_hash, dados: f.ficha.snapshot.dados, requisicao: requisicoes.get(r.id) };
    const caminho = 'fase2/reaberturas/' + encodeURIComponent(r.id) + '/enviar';
    const preparado = await api(caminho, 'POST', { ...corpo, preparar_assinatura: true });
    if (preparado.repeticao === true) resultados.set(r.id, preparado); // o envio anterior já foi gravado: só falta mostrar o resultado
    else {
      if (preparado.modo === 'individual') {
        // Chave individual deste aparelho (a mesma da fase 1): o navegador assina o desafio; a chave nunca sai do aparelho.
        const { lerPar, assinarDesafio } = await import('/assinatura-local.js');
        const escopo = sessao()?.escopo;
        const par = escopo ? await lerPar(escopo) : null;
        if (!par) throw new Error('Chave individual deste aparelho não encontrada. Procure a coordenação.');
        corpo.prova = await assinarDesafio(par, preparado);
      } else if (preparado.modo !== 'interno') throw new Error('Modo de assinatura desconhecido');
      resultados.set(r.id, await api(caminho, 'POST', corpo));
    }
  } catch (e) {
    if (e.descartada) return;
    erros.set(r.id, e.message || 'Falha ao reconfirmar. Tente novamente ou procure a coordenação.');
  } finally { ocupado = false; }
  desenhar();
}

function cartao(r) {
  const f = fichas.get(r.id);
  const pronto = resultados.get(r.id);
  if (!f && !pronto) return null;
  const cab = f?.ficha.snapshot.cabecalho;
  const conferivel = !!f && !!layout;
  const botao = h('button', { type: 'button', disabled: !conferidas.has(r.id) || ocupado || !conferivel }, 'Reconfirmar e assinar esta ficha');
  const caixa = h('input', { type: 'checkbox', name: 'conferi', checked: conferidas.has(r.id), disabled: !conferivel, onchange: ev => {
    if (ev.target.checked) conferidas.add(r.id); else conferidas.delete(r.id);
    botao.disabled = !ev.target.checked || ocupado;
  } });
  botao.addEventListener('click', () => assinar(r, f, botao));
  const erro = erros.get(r.id);
  return h('div', { class: 'card', 'data-reabertura': r.id },
    h('h2', {}, `${cab?.danca ?? '—'} · ${r.grupo} · ${r.nome_quesito} · versão ${r.versao_anterior}`),
    h('div', { class: 'aviso' }, 'Reaberta pela coordenação (', r.reaberta_por, ' às ', hora(r.reaberta_em), '). ', r.rotulo_fundamento, '. Motivo: ', r.motivo),
    r.devolucao ? h('div', { class: 'muted' }, 'Comentário do revisor: ', r.devolucao.texto) : null,
    f ? h('div', { class: 'muted' }, 'A versão ', String(r.versao_anterior), ' (nota ', n3(f.ficha.nota), ') fica preservada e deixa de valer para o cálculo até você reassinar.') : null,
    f ? conferencia(f.ficha.snapshot) : null,
    pronto ? h('div', { class: 'aviso', 'data-assinada': r.id }, `Ficha reassinada · versão ${pronto.versao} · nota ${n3(pronto.nota)} calculada pelo servidor`)
      : h('div', {}, h('label', { class: 'muted' }, caixa, ' Conferi os dados acima e confirmo esta ficha.'),
        erro ? h('div', { class: 'erro', 'data-erro-reabertura': r.id, role: 'alert' }, erro) : null, botao));
}

function desenhar() {
  if (!lista) return;
  const abertas = lista.reaberturas.filter(r => (r.situacao === 'aguarda_reassinatura' && fichas.has(r.id)) || resultados.has(r.id));
  const feitas = lista.reaberturas.filter(r => r.situacao === 'reassinada' && !resultados.has(r.id));
  limpar($('#conteudo'),
    abertas.length ? abertas.map(cartao) : h('div', { class: 'card muted' }, 'Nenhuma ficha sua aguarda reconfirmação.'),
    feitas.length ? h('div', { class: 'card' }, h('h2', {}, 'Já reassinadas'), feitas.map(r => h('div', { class: 'muted' }, `${r.grupo} · ${r.nome_quesito} · versão ${r.nova_versao.versao} às ${hora(r.nova_versao.em)}`))) : null);
}
