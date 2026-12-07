// D3 — o avaliador reconfirma uma ficha reaberta pela coordenação. A tela reenvia exatamente os dados da ficha que ele já
// assinou, pela rota da fase 2 (POST /api/fase2/reaberturas/:id/enviar), com o mesmo protocolo de assinatura da fase 1:
// a nota é sempre calculada pelo servidor. Nada aqui altera valores; correção de valores exige formulário próprio.
import { $, h, limpar, n3, hora, api, exigirLogin, sair, mostrarErro, repetir, sessao } from './comum.js';
import { prepararConferencia } from './reconfirmar-ficha.js';

$('#sair').addEventListener('click', sair);
let lista = null, ocupado = false, geracao = 0;
const fichas = new Map();      // reabertura_id -> { chave, ficha, conferencia } (chave = reabertura + versão + hash anterior)
const falhas = new Map();      // reabertura_id -> motivo pelo qual SÓ esta ficha não pôde ser carregada (as demais seguem)
const requisicoes = new Map(); // reabertura_id -> identificador de envio, reaproveitado em nova tentativa
const pendentes = new Map();   // reabertura_id -> { caminho, corpo } de um envio cuja resposta pode ter se perdido depois da gravação
const resultados = new Map();  // reabertura_id -> resposta final
const erros = new Map();       // reabertura_id -> mensagem do último erro (persiste nas atualizações até nova tentativa)
const conferidas = new Set();

let layout = null;
const carregarLayout = async () => (layout ??= await import('/comprovante-layout.js'));

exigirLogin(['avaliador'], s => {
  $('#usuario').textContent = s.nome;
  atualizar(); repetir(atualizar, 5000);
});
document.addEventListener('w9-sessao-perdida', () => { lista = null; fichas.clear(); falhas.clear(); requisicoes.clear(); pendentes.clear(); resultados.clear(); erros.clear(); conferidas.clear(); });

const chaveDe = r => `${r.id}|${r.versao_anterior}|${r.hash_anterior}`;
const caminhoDe = r => 'fase2/reaberturas/' + encodeURIComponent(r.id) + '/enviar';

async function atualizar() {
  if (ocupado) return;
  const minha = ++geracao;
  const obsoleta = () => minha !== geracao || ocupado;
  try {
    const novo = await api('fase2/reaberturas');
    await carregarLayout().catch(() => {});
    const lidas = new Map(), problemas = new Map(), concluidas = new Map();
    for (const r of novo.reaberturas) {
      if (obsoleta()) return;
      if (r.situacao === 'reassinada') {
        // Reconciliação: se um envio desta ficha ficou sem resposta e o servidor já a mostra reassinada, a mesma requisição
        // devolve a versão gravada (repeticao: true). Só então a operação conta como concluída; nada é gravado de novo.
        const p = pendentes.get(r.id);
        if (p && !resultados.has(r.id)) {
          try {
            const rep = await api(p.caminho, 'POST', { ...p.corpo, preparar_assinatura: true });
            if (rep.repeticao === true) concluidas.set(r.id, rep);
            else problemas.set(r.id, 'A ficha já consta como reassinada, mas não por este envio. Procure a coordenação.');
          } catch (e) { if (e.descartada) return; problemas.set(r.id, 'A ficha já consta como reassinada, mas o envio não pôde ser confirmado: ' + e.message); }
        }
        continue;
      }
      if (r.situacao !== 'aguarda_reassinatura') continue;
      if (fichas.get(r.id)?.chave === chaveDe(r)) continue;
      try {
        // A ficha vem da versão IMEDIATAMENTE anterior à reabertura (verificada no servidor), nunca da original da fase 1.
        const f = await api('fase2/reaberturas/' + encodeURIComponent(r.id) + '/ficha');
        if (f.versao !== r.versao_anterior || f.hash !== r.hash_anterior) throw new Error('A ficha recebida não é a versão anterior desta reabertura.');
        lidas.set(r.id, { chave: chaveDe(r), ficha: f, conferencia: prepararConferencia(layout, f.snapshot) });
      } catch (e) { if (e.descartada) return; problemas.set(r.id, e.message || 'Ficha indisponível'); } // uma ficha inválida não derruba as outras
    }
    // Resposta atrasada (outra atualização começou ou uma assinatura está em curso) não sobrescreve o estado da operação.
    if (obsoleta()) return;
    for (const [id, f] of lidas) { fichas.set(id, f); erros.delete(id); falhas.delete(id); }
    for (const [id, m] of problemas) { falhas.set(id, m); fichas.delete(id); }
    for (const [id, rep] of concluidas) { resultados.set(id, rep); erros.delete(id); falhas.delete(id); pendentes.delete(id); }
    for (const id of [...fichas.keys()]) if (!novo.reaberturas.some(r => r.id === id && r.situacao === 'aguarda_reassinatura')) fichas.delete(id);
    lista = novo;
    $('#conexao').textContent = '● atualizado ' + new Date().toLocaleTimeString('pt-BR');
    desenhar();
  } catch (e) {
    if (e.descartada || obsoleta()) return; // erro de uma atualização já superada não altera a tela
    $('#conexao').textContent = '● sem conexão'; if (!lista) mostrarErro($('#conteudo'), e);
  }
}

// Conferência integral: as mesmas linhas do comprovante da fase 1, a partir do registro autenticado. Se qualquer parte falhar,
// a ficha fica ilegível: não há conferência nem assinatura.
function conferencia(c) {
  if (!c.ok) return h('div', { class: 'erro', 'data-ficha-ilegivel': '' }, 'Esta ficha não pôde ser exibida por completo (' + c.erro + '). Procure a coordenação: sem a conferência integral não é possível assinar.');
  return h('div', {},
    h('table', { 'data-ficha-completa': '' },
      h('thead', {}, h('tr', {}, ['Critério / ocorrência', 'Tipo', 'Valor', 'Descritivo / identificação'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, c.rows.map(l => h('tr', {}, l.map(x => h('td', {}, x)))))),
    h('div', { class: 'muted' }, h('strong', {}, 'Parecer: '), c.parecer));
}

async function assinar(r, f, botao) {
  if (ocupado) return;
  // Revalida no momento da assinatura: a ficha precisa continuar integralmente legível.
  const c = prepararConferencia(layout, f.ficha.snapshot);
  if (!c.ok) { conferidas.delete(r.id); erros.set(r.id, 'Esta ficha não pôde ser exibida por completo (' + c.erro + '). Procure a coordenação.'); desenhar(); return; }
  ocupado = true; geracao++; botao.disabled = true; erros.delete(r.id);
  try {
    if (!requisicoes.has(r.id)) requisicoes.set(r.id, crypto.randomUUID().replaceAll('-', ''));
    const corpo = { modo: 'reconfirmacao', versao: f.ficha.versao, hash_anterior: f.ficha.hash, manifesto_hash: f.ficha.manifesto_hash, dados: f.ficha.snapshot.dados, requisicao: requisicoes.get(r.id) };
    const caminho = caminhoDe(r);
    const preparado = await api(caminho, 'POST', { ...corpo, preparar_assinatura: true });
    if (preparado.repeticao === true) { resultados.set(r.id, preparado); pendentes.delete(r.id); } // o envio anterior já foi gravado
    else {
      if (preparado.modo === 'individual') {
        // Chave individual deste aparelho (a mesma da fase 1): o navegador assina o desafio; a chave nunca sai do aparelho.
        const { lerPar, assinarDesafio } = await import('/assinatura-local.js');
        const escopo = sessao()?.escopo;
        const par = escopo ? await lerPar(escopo) : null;
        if (!par) throw new Error('Chave individual deste aparelho não encontrada. Procure a coordenação.');
        corpo.prova = await assinarDesafio(par, preparado);
      } else if (preparado.modo !== 'interno') throw new Error('Modo de assinatura desconhecido');
      pendentes.set(r.id, { caminho, corpo: { ...corpo, prova: undefined } }); // a resposta pode se perder depois da gravação
      resultados.set(r.id, await api(caminho, 'POST', corpo));
      pendentes.delete(r.id);
    }
  } catch (e) {
    if (e.descartada) return;
    if (e.status >= 400 && e.status < 500) pendentes.delete(r.id); // o servidor respondeu e recusou: nada a reconciliar
    erros.set(r.id, e.message || 'Falha ao reconfirmar. Tente novamente ou procure a coordenação.');
  } finally { ocupado = false; }
  desenhar();
}

function cartaoIndisponivel(r, motivo) {
  return h('div', { class: 'card', 'data-reabertura': r.id, 'data-indisponivel': r.id },
    h('h2', {}, `${r.grupo} · ${r.nome_quesito} · versão ${r.versao_anterior}`),
    h('div', { class: 'erro', role: 'alert' }, 'Esta ficha não pôde ser carregada para conferência: ', motivo, ' Procure a coordenação.'));
}

// Envio gravado no servidor cuja confirmação ainda não chegou a esta tela (resposta perdida, reconciliação recusada ou falha de
// comunicação): estado explícito e visível, nunca confundido com uma reconfirmação confirmada. A reconciliação segue a cada atualização.
const aguardaConfirmacao = r => r.situacao === 'reassinada' && pendentes.has(r.id) && !resultados.has(r.id);
function cartaoPendente(r) {
  const motivo = falhas.get(r.id);
  return h('div', { class: 'card', 'data-reabertura': r.id, 'data-confirmacao-pendente': r.id },
    h('h2', {}, `${r.grupo} · ${r.nome_quesito} · versão ${r.nova_versao.versao}`),
    h('div', { class: 'aviso', role: 'status' }, 'Confirmação pendente: a ficha consta como reassinada, mas esta tela ainda não recebeu a confirmação do seu envio. A tela tenta confirmar de novo a cada atualização; não envie outra vez.'),
    motivo ? h('div', { class: 'erro', 'data-erro-reabertura': r.id, role: 'alert' }, motivo) : null);
}

function cartao(r) {
  const f = fichas.get(r.id);
  const pronto = resultados.get(r.id);
  if (!f && !pronto && aguardaConfirmacao(r)) return cartaoPendente(r);
  if (!f && !pronto) return falhas.has(r.id) ? cartaoIndisponivel(r, falhas.get(r.id)) : null;
  const cab = f?.ficha.snapshot.cabecalho;
  const conferivel = !!f && f.conferencia.ok;
  const botao = h('button', { type: 'button', disabled: !conferivel || !conferidas.has(r.id) || ocupado }, 'Reconfirmar e assinar esta ficha');
  const caixa = h('input', { type: 'checkbox', name: 'conferi', checked: conferivel && conferidas.has(r.id), disabled: !conferivel, onchange: ev => {
    if (ev.target.checked && conferivel) conferidas.add(r.id); else conferidas.delete(r.id);
    botao.disabled = !conferivel || !ev.target.checked || ocupado;
  } });
  botao.addEventListener('click', () => assinar(r, f, botao));
  const erro = erros.get(r.id);
  return h('div', { class: 'card', 'data-reabertura': r.id },
    h('h2', {}, `${cab?.danca ?? '—'} · ${r.grupo} · ${r.nome_quesito} · versão ${r.versao_anterior}`),
    h('div', { class: 'aviso' }, 'Reaberta pela coordenação (', r.reaberta_por, ' às ', hora(r.reaberta_em), '). ', r.rotulo_fundamento, '. Motivo: ', r.motivo),
    r.devolucao ? h('div', { class: 'muted' }, 'Comentário do revisor: ', r.devolucao.texto) : null,
    f ? h('div', { class: 'muted' }, 'A versão ', String(r.versao_anterior), ' (nota ', n3(f.ficha.nota), ') fica preservada e deixa de valer para o cálculo até você reassinar.') : null,
    f ? conferencia(f.conferencia) : null,
    pronto ? h('div', { class: 'aviso', 'data-assinada': r.id }, `Ficha reassinada · versão ${pronto.versao} · nota ${n3(pronto.nota)} calculada pelo servidor`)
      : h('div', {}, h('label', { class: 'muted' }, caixa, ' Conferi os dados acima e confirmo esta ficha.'),
        erro ? h('div', { class: 'erro', 'data-erro-reabertura': r.id, role: 'alert' }, erro) : null, botao));
}

function desenhar() {
  if (!lista) return;
  const abertas = lista.reaberturas.filter(r => (r.situacao === 'aguarda_reassinatura' && (fichas.has(r.id) || falhas.has(r.id))) || resultados.has(r.id) || aguardaConfirmacao(r));
  const feitas = lista.reaberturas.filter(r => r.situacao === 'reassinada' && !resultados.has(r.id) && !aguardaConfirmacao(r));
  limpar($('#conteudo'),
    abertas.length ? abertas.map(cartao) : h('div', { class: 'card muted' }, 'Nenhuma ficha sua aguarda reconfirmação.'),
    feitas.length ? h('div', { class: 'card' }, h('h2', {}, 'Já reassinadas'), feitas.map(r => h('div', { class: 'muted' }, `${r.grupo} · ${r.nome_quesito} · versão ${r.nova_versao.versao} às ${hora(r.nova_versao.em)}`))) : null);
}
