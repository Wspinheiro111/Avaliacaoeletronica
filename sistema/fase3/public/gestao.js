// Tela 18 — gestão das inscrições pela organização: números, lista, análise com devolução e aprovação, baixa de pagamento,
// prazos, contas das entidades e configuração das inscrições (prazos, taxas e regras por modalidade).
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, reais, dataHora, dataCurta, dataBr, etiqueta, etiquetaPagamento, situacaoPagamento, linhasQuitacao, avisoValorCalculado, listaConferencia, conferenciasDaAprovacao, baixar,
  ROTULO_PAR, ROTULO_CATEGORIA, ROTULO_PAGAMENTO } from './fase3.js';

let painel = null, cfg = null, entidades = [], sel = null, detalhe = null, historico = [], mensagem = null, ocupado = false, geracao = 0, pinNovo = null, formCfg = null, aba = 'inscricoes';
// Mensagens à entidade em escrita, por inscrição e envio (auditoria da23173, 11). A tela é refeita a cada ação: sem isto, confirmar o
// pagamento trocava o texto pela sugestão. Caixa em que ninguém escreveu acompanha a conferência.
const escritas = new Map();

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { painel = null; detalhe = null; entidades = []; pinNovo = null; formCfg = null; escritas.clear(); geracao++; });
exigirLogin(['coordenador'], s => { $('#usuario').textContent = 'Organização · ' + s.nome; carregar(); });

async function carregar() {
  const minha = ++geracao;
  try {
    const [p, c, e] = await Promise.all([api('fase3/gestao'), api('fase3/config'), api('fase3/entidades')]);
    if (minha !== geracao) return;
    painel = p; cfg = c; entidades = e; $('#conexao').textContent = '● sincronizado';
    const prazo = p.config?.config.prazos.inscricao;
    $('#prazo').textContent = prazo ? '🗓 ' + Math.max(0, Math.ceil((Date.parse(prazo) - Date.parse(p.agora)) / 86400000)) + ' dias' : 'inscrições fechadas';
    if (sel && painel.inscricoes.some(i => i.id === sel)) await abrir(sel, minha); else { sel = null; detalhe = null; }
    desenhar();
  } catch (e) {
    if (e.descartada || e.status === 401 || e.status === 403) return;
    if (!painel) return mostrarErro($('#conteudo'), e);
    mensagem = { tipo: 'erro', texto: (mensagem ? mensagem.texto + ' ' : '') + 'A tela não foi atualizada: ' + e.message }; desenhar(); // recarga que falhou não apaga o que está na tela
  }
}
async function abrir(id, minha = geracao) {
  const [d, hst] = await Promise.all([api('fase3/inscricoes/' + id), api('fase3/inscricoes/' + id + '/historico')]);
  if (minha !== geracao) return;
  sel = id; detalhe = d; historico = hst;
}
async function acao(fn, texto, depois) {
  if (ocupado) return;
  ocupado = true; desenhar();
  try { const r = await fn(); mensagem = { tipo: 'sucesso', texto }; depois?.(r); ocupado = false; await carregar(); return; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; if (e.codigo === 'W9_FASE3_CONFLITO') { ocupado = false; await carregar(); return; } }
  finally { ocupado = false; }
  desenhar();
}

function desenhar() {
  if (!painel || !sessao()) return;
  const n = painel.numeros, calculado = painel.inscricoes.reduce((s, i) => s + (i.reconstruido && i.situacao !== 'rascunho' ? i.pago : 0), 0);
  const numeros = h('div', { class: 'numeros', id: 'numeros' },
    h('div', { class: 'numero' }, h('b', {}, String(n.inscritas)), 'grupos inscritos'),
    h('div', { class: 'numero' }, h('b', {}, String(n.aprovadas)), 'aprovados'),
    h('div', { class: 'numero' }, h('b', { style: 'color:#9a3a17' }, String(n.comPendencia)), 'com pendência'),
    h('div', { class: 'numero' }, h('b', {}, reais(n.valorPago)), 'pagos de ' + reais(n.valorTotal) + (calculado ? ' (' + reais(calculado) + ' calculados, sem valor gravado)' : '')),
    h('div', { class: 'numero' }, h('b', {}, String(n.rascunhos)), 'rascunhos (não enviados)'));
  const abas = h('div', { class: 'linha' }, [['inscricoes', 'Inscrições'], ['entidades', 'Entidades'], ['config', 'Prazos, taxas e regras']]
    .map(([k, t]) => h('button', { type: 'button', class: aba === k ? '' : 'sec', 'data-aba': k, onclick: () => { aba = k; desenhar(); } }, t)));
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null; mensagem = null;
  const corpo = aba === 'entidades' ? telaEntidades() : aba === 'config' ? telaConfig() : telaInscricoes();
  limpar($('#conteudo'), numeros, abas, msg, corpo);
}

function telaInscricoes() {
  if (!painel.config) return h('div', { class: 'aviso' }, 'Inscrições ainda não abertas: defina prazos, taxas e modalidades na aba "Prazos, taxas e regras".');
  const lista = h('table', { id: 'inscricoes' }, h('tr', {}, ['Entidade', 'Região', 'Modalidade', 'Dançarinos', 'Documentos', 'Pagamento', 'Situação'].map(t => h('th', {}, t))),
    painel.inscricoes.map(i => h('tr', { class: 'clicavel' + (i.id === sel ? ' sel' : ''), 'data-inscricao': i.id, onclick: () => acaoAbrir(i.id) },
      h('td', {}, h('b', {}, i.entidade.nome)), h('td', {}, i.entidade.regiao), h('td', {}, i.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[i.categoria] ?? i.categoria)),
      h('td', { class: 'num' }, String(i.dancarinos)),
      h('td', {}, i.documentosFaltando ? etiqueta('pendencia_item', i.documentosFaltando + ' faltando') : etiqueta('ok', 'ok')),
      h('td', {}, etiquetaPagamento(i.pagamento, i.falta)), h('td', {}, etiqueta(i.situacao)))));
  const p = painel.config.config.prazos;
  const prazos = h('div', { class: 'card resumo', id: 'prazos' }, h('h2', {}, 'Prazos'),
    ...[['Inscrição', p.inscricao], ['Substituição de dançarino', p.substituicao], ['Entrega da pesquisa de indumentária', p.pesquisaIndumentaria], ['Sorteio da ordem', p.sorteio]]
      .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v ? dataHora(v) : '—'))));
  return h('div', { class: 'grid2' },
    h('div', { style: 'display:grid;gap:16px;align-content:start' }, h('div', { class: 'card' }, h('h2', {}, 'Inscrições · ' + painel.evento.nome), painel.inscricoes.length ? lista : h('div', { class: 'muted' }, 'Nenhuma inscrição ainda.')),
      h('div', { class: 'card muted' }, h('b', {}, 'Regras conferidas pelo sistema: '), 'nº de dançarinos e de músicos, peões e prendas em número igual, dados completos, documento repetido, dançarino em outra inscrição da mesma categoria, autorização de menor e pagamento. A categoria pela idade é conferida pela coordenação.')),
    h('div', { style: 'display:grid;gap:16px;align-content:start' }, analise(), prazos));
}
const acaoAbrir = async id => { try { await abrir(id); desenhar(); } catch (e) { if (!e.descartada) { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); } } };

function analise() {
  if (!detalhe) return h('div', { class: 'card muted' }, 'Selecione uma inscrição para analisar.');
  const i = detalhe, emAnalise = i.situacao === 'em_analise';
  const itens = i.conferencia.itens.filter(x => x.estado !== 'ok').map(x => x.rotulo + (x.detalhe ? ': ' + x.detalhe : '')).join('. '), sugestao = itens && itens + '.';
  const chave = i.id + '|' + i.enviado_em, escrita = escritas.get(chave);
  const texto = h('textarea', { id: 'mensagem-entidade', maxlength: 2000, disabled: emAnalise ? ocupado : !escrita, readonly: !emAnalise, placeholder: 'Mensagem à entidade (obrigatória para devolver)',
    oninput: e => escritas.set(chave, { texto: e.target.value, sugestao }) }, escrita ? escrita.texto : emAnalise ? sugestao : '');
  const avisoMensagem = !escrita ? null : !emAnalise ? h('div', { class: 'aviso', id: 'mensagem-nao-enviada', style: 'margin-bottom:8px' }, 'Este texto não foi enviado: a inscrição não está mais em análise. Copie daqui o que precisar.')
    : escrita.sugestao !== sugestao ? h('div', { class: 'aviso', id: 'sugestao-mudou', style: 'margin-bottom:8px' }, h('div', {}, 'A conferência mudou depois que você escreveu: confira a mensagem antes de enviar.'),
      h('button', { type: 'button', class: 'sec', id: 'usar-sugestao', disabled: ocupado, style: 'margin-top:6px', onclick: () => { escritas.delete(chave); desenhar(); } }, 'Trocar pela sugestão atual')) : null;
  // A confirmação leva o valor que está na tela: se a taxa mudou, o servidor recusa e a tela recarrega.
  const falta = i.pagamento === 'confirmado' ? i.quitacao.falta : 0, calculado = i.pagamento === 'confirmado' && i.quitacao.reconstruido && i.quitacao.pago === i.quitacao.devido;
  const pag = (situacao, rotulo, extra = {}) => h('button', { type: 'button', class: 'sec', 'data-pagamento': situacao, disabled: ocupado || i.situacao === 'aprovada' || (i.pagamento === situacao && !(situacao === 'confirmado' && (falta || calculado))),
    onclick: () => acao(() => api('fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao, versao: i.versao, ...extra }), 'Pagamento: ' + ROTULO_PAGAMENTO[situacao] + (extra.valor === undefined ? '' : ' · ' + reais(extra.valor)) + '.') }, rotulo);
  return h('div', { style: 'display:grid;gap:16px' },
    h('div', { class: 'card', id: 'analise' }, h('h2', {}, i.entidade.nome + ' · análise'),
      h('div', { class: 'linha muted' }, i.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[i.categoria] ?? i.categoria) + ' · ', etiqueta(i.situacao), ' · enviada ' + dataHora(i.enviado_em)),
      h('div', { class: 'resumo', style: 'margin-top:8px' }, ...[['Cidade / região / estado', `${i.entidade.cidade} · ${i.entidade.regiao} · ${i.entidade.estado}`], ['Patrão', i.dados.patrao.nome || '—'], ['Instrutor', i.dados.instrutor.nome || '—'],
        ['Taxa', reais(i.taxa.total)], ['Pagamento', situacaoPagamento(i)], ...linhasQuitacao(i)].map(([k, v, id]) => h('div', { 'data-valor': id ?? null }, h('span', {}, k), h('b', {}, v)))),
      h('h2', { style: 'margin-top:12px' }, 'Conferência'), ...conferenciasDaAprovacao(i)),
    h('div', { class: 'card' }, h('h2', {}, 'Mensagem à entidade'), avisoMensagem, texto,
      h('div', { class: 'acoes', style: 'margin-top:10px' },
        h('button', { type: 'button', class: 'sec', id: 'devolver', disabled: !emAnalise || ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + i.id + '/devolver', 'POST', { mensagem: texto.value, versao: i.versao }), 'Inscrição devolvida para ajuste.', () => escritas.delete(chave)) }, 'Devolver para ajuste'),
        h('button', { type: 'button', id: 'aprovar', disabled: !emAnalise || !i.conferencia.podeAprovar || ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }), 'Inscrição aprovada.') }, 'Aprovar inscrição')),
      emAnalise && !i.conferencia.podeAprovar ? h('p', { class: 'muted', style: 'margin-top:6px' }, 'Aprovar exige todos os itens da conferência em dia, inclusive o pagamento.') : null),
    h('div', { class: 'card' }, h('h2', {}, 'Pagamento e anexos'),
      avisoValorCalculado(i, i.situacao === 'aprovada' || i.quitacao.aMais ? 'Confira o comprovante antes de cobrar ou devolver qualquer diferença.' : 'Confira o comprovante antes de cobrar diferença ou aprovar; ao confirmar, o valor fica gravado.'),
      h('div', { class: 'acoes', style: 'margin-top:8px' }, pag('confirmado', falta ? 'Confirmar diferença de ' + reais(falta) : calculado ? 'Comprovante conferido: gravar ' + reais(i.taxa.total) : i.pagamento === 'confirmado' ? 'Pagamento confirmado' : 'Confirmar pagamento de ' + reais(i.taxa.total), { valor: i.taxa.total }), pag('isento', 'Isentar'), pag('pendente', 'Voltar a pendente')),
      h('div', { style: 'margin-top:10px;display:grid;gap:6px' }, i.anexos.length ? i.anexos.map(a => h('div', { class: 'linha' },
        h('button', { type: 'button', class: 'sec', onclick: () => baixar(a).catch(e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); }) }, '⤓ ' + a.nome),
        h('span', { class: 'muted' }, (a.tipo === 'comprovante_pagamento' ? 'comprovante' : 'autorização · doc. ' + a.referencia + (a.identidade_atual === false ? ' (dados anteriores, não vale)' : '')) + ' · ' + Math.ceil(a.tamanho / 1024) + ' KB'))) : h('span', { class: 'muted' }, 'Sem anexos.'))),
    h('div', { class: 'card' }, h('h2', {}, 'Dançarinos (' + i.dados.dancarinos.length + ') e músicos (' + i.dados.musicos.length + ')'),
      h('table', {}, h('tr', {}, ['#', 'Nome', 'Par', 'Nascimento', 'Documento'].map(t => h('th', {}, t))),
        i.dados.dancarinos.map((d, k) => h('tr', {}, h('td', {}, String(k + 1)), h('td', {}, d.nome), h('td', {}, ROTULO_PAR[d.par] ?? '—'), h('td', {}, dataBr(d.nascimento)), h('td', {}, d.documento)))),
      i.dados.musicos.length ? h('p', { class: 'muted', style: 'margin-top:8px' }, i.dados.musicos.map(m => m.nome + ' (' + m.instrumento + ')').join(' · ')) : null),
    h('div', { class: 'card' }, h('h2', {}, 'Histórico'), h('table', { id: 'historico' }, historico.map(x => h('tr', {}, h('td', {}, dataHora(x.em)), h('td', {}, x.usuario), h('td', {}, x.acao.replace(/_/g, ' '), x.detalhe?.mensagem ? ': ' + x.detalhe.mensagem : x.acao === 'pagamento' ? ': ' + (ROTULO_PAGAMENTO[x.detalhe.depois] ?? x.detalhe.depois) + (x.detalhe.valor === undefined ? '' : ' · ' + reais(x.detalhe.valor)) : ''))))));
}

function telaEntidades() {
  const form = h('form', { id: 'form-entidade', class: 'grade-config' },
    ...[['nome', 'Nome da entidade'], ['cidade', 'Cidade'], ['regiao', 'Região (ex.: 7ª RT)'], ['estado', 'Estado (UF)'], ['login', 'Login de acesso']]
      .map(([k, t]) => h('label', {}, t, h('input', { name: k, required: true, maxlength: k === 'estado' ? 2 : 120, ...(k === 'estado' ? { pattern: '[A-Z]{2}', value: 'RS' } : {}) }))),
    h('div', { style: 'align-self:end' }, h('button', { type: 'submit', disabled: ocupado }, 'Cadastrar entidade')));
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(form)); f.estado = String(f.estado).toUpperCase();
    acao(() => api('fase3/entidades', 'POST', f), 'Entidade cadastrada.', r => { pinNovo = { nome: f.nome, login: r.login, pin: r.pin }; });
  });
  return h('div', { style: 'display:grid;gap:16px' },
    pinNovo ? h('div', { class: 'card', id: 'pin-novo' }, h('h2', {}, 'Acesso de ' + pinNovo.nome), h('p', {}, `Evento ${painel.evento.id} · login ${pinNovo.login} · PIN:`), h('div', { class: 'pin' }, pinNovo.pin),
      h('p', { class: 'muted' }, 'Entregue à entidade com o endereço /fase3/inscricao. O PIN não aparece de novo.'), h('button', { type: 'button', class: 'sec', onclick: () => { pinNovo = null; desenhar(); } }, 'Já anotei')) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Cadastrar entidade'), form),
    h('div', { class: 'card' }, h('h2', {}, 'Entidades do evento'), h('table', { id: 'entidades' }, h('tr', {}, ['Entidade', 'Cidade', 'Região', 'UF', 'Login', 'Inscrições', ''].map(t => h('th', {}, t))),
      entidades.map(e => h('tr', {}, h('td', {}, e.nome), h('td', {}, e.cidade), h('td', {}, e.regiao), h('td', {}, e.estado), h('td', {}, e.login), h('td', { class: 'num' }, String(e.inscricoes)),
        h('td', {}, h('button', { type: 'button', class: 'sec', disabled: ocupado, onclick: () => { if (confirm('Gerar novo PIN para ' + e.nome + '? O anterior deixa de valer.')) acao(() => api('fase3/entidades/' + e.id + '/pin', 'POST', {}), 'Novo PIN gerado.', r => { pinNovo = { nome: e.nome, login: e.login, pin: r.pin }; }); } }, 'Novo PIN')))))));
}

// Configuração: datas em horário local do aparelho com o fuso informado; taxas em reais (gravadas em centavos).
const paraLocal = iso => iso ? iso.slice(0, 16) : '';
const fusoDe = iso => iso?.match(/([+-]\d{2}:\d{2}|Z)$/)?.[1] ?? '-03:00';
const inicial = () => ({ esquema: 1, prazos: { inscricao: null, substituicao: null, pesquisaIndumentaria: null, sorteio: null }, dataReferenciaIdade: null, taxas: { grupo: 0, porDancarino: 0 },
  modalidades: [{ id: 'dancas_tradicionais', categorias: ['adulta'], dancarinos: { min: 12, max: 32 }, musicos: { max: 8 }, paresIguais: true }] });

function telaConfig() {
  const vig = cfg.vigente;
  formCfg ??= { base: vig?.versao ?? 0, c: structuredClone(vig?.config ?? inicial()), fuso: fusoDe(vig?.config.prazos.inscricao) };
  const c = formCfg.c, dis = ocupado ? { disabled: true } : {};
  const prazo = (k, t) => h('label', {}, t, h('input', { type: 'datetime-local', 'data-prazo': k, value: paraLocal(c.prazos[k]), ...dis, onchange: e => { c.prazos[k] = e.target.value ? e.target.value + ':00' + formCfg.fuso : null; } }));
  const mods = Object.entries(cfg.modalidades).map(([id, info]) => {
    const m = c.modalidades.find(x => x.id === id);
    return h('fieldset', { 'data-modalidade': id }, h('legend', {}, h('label', { style: 'display:flex;gap:6px;align-items:center' },
      h('input', { type: 'checkbox', checked: !!m, ...dis, onchange: e => { if (e.target.checked) c.modalidades.push({ id, categorias: ['adulta'], dancarinos: { min: 1, max: 32 }, musicos: { max: 8 }, paresIguais: id === 'dancas_tradicionais' }); else c.modalidades = c.modalidades.filter(x => x.id !== id); desenhar(); } }), info.nome)),
      m ? [h('div', { class: 'cats' }, cfg.categorias.map(cat => h('label', {}, h('input', { type: 'checkbox', checked: m.categorias.includes(cat), ...dis,
        onchange: e => { m.categorias = e.target.checked ? [...m.categorias, cat] : m.categorias.filter(x => x !== cat); } }), ROTULO_CATEGORIA[cat] ?? cat))),
        h('div', { class: 'linha' },
          h('label', {}, 'Dançarinos mín.', h('input', { type: 'number', min: 1, max: cfg.limites.dancarinos, value: m.dancarinos.min, ...dis, onchange: e => { m.dancarinos.min = Number(e.target.value); } })),
          h('label', {}, 'máx.', h('input', { type: 'number', min: 1, max: cfg.limites.dancarinos, value: m.dancarinos.max, ...dis, onchange: e => { m.dancarinos.max = Number(e.target.value); } })),
          h('label', {}, 'Músicos máx.', h('input', { type: 'number', min: 0, max: cfg.limites.musicos, value: m.musicos.max, ...dis, onchange: e => { m.musicos.max = Number(e.target.value); } })),
          h('label', { style: 'display:flex;gap:6px;align-items:center' }, h('input', { type: 'checkbox', checked: m.paresIguais, ...dis, onchange: e => { m.paresIguais = e.target.checked; } }), 'Peões e prendas em número igual'))] : h('span', { class: 'muted' }, 'não aberta'));
  });
  const centavos = v => Math.round(Number(String(v).replace(',', '.')) * 100);
  return h('div', { class: 'card', id: 'config' }, h('h2', {}, 'Prazos, taxas e regras · ' + (vig ? 'versão ' + vig.versao + ' de ' + dataHora(vig.criado_em) : 'inscrições ainda não abertas')),
    h('div', { class: 'grade-config' }, prazo('inscricao', 'Inscrição até'), prazo('substituicao', 'Substituição de dançarino até'), prazo('pesquisaIndumentaria', 'Pesquisa de indumentária até'), prazo('sorteio', 'Sorteio da ordem'),
      h('label', {}, 'Fuso dos prazos', h('select', { ...dis, onchange: e => { formCfg.fuso = e.target.value; for (const k of Object.keys(c.prazos)) if (c.prazos[k]) c.prazos[k] = c.prazos[k].slice(0, 19) + e.target.value; } },
        ['-02:00', '-03:00', '-04:00', '-05:00'].map(f => h('option', { value: f, selected: formCfg.fuso === f }, 'UTC' + f)))),
      h('label', {}, 'Data de referência da idade', h('input', { type: 'date', value: c.dataReferenciaIdade ?? '', ...dis, onchange: e => { c.dataReferenciaIdade = e.target.value || null; } })),
      h('label', {}, 'Taxa por grupo (R$)', h('input', { inputmode: 'decimal', id: 'taxa-grupo', value: (c.taxas.grupo / 100).toFixed(2).replace('.', ','), ...dis, onchange: e => { c.taxas.grupo = centavos(e.target.value); } })),
      h('label', {}, 'Taxa por dançarino (R$)', h('input', { inputmode: 'decimal', id: 'taxa-dancarino', value: (c.taxas.porDancarino / 100).toFixed(2).replace('.', ','), ...dis, onchange: e => { c.taxas.porDancarino = centavos(e.target.value); } }))),
    h('h2', { style: 'margin-top:14px' }, 'Modalidades e categorias abertas'), h('div', { class: 'grade-config' }, mods),
    h('div', { class: 'acoes', style: 'margin-top:12px' },
      h('button', { type: 'button', id: 'salvar-config', disabled: ocupado, onclick: () => acao(() => api('fase3/config', 'PUT', { versao: formCfg.base, config: formCfg.c }), 'Configuração salva.', () => { formCfg = null; }) }, vig ? 'Salvar nova versão' : 'Abrir inscrições'),
      h('button', { type: 'button', class: 'sec', disabled: ocupado, onclick: () => { formCfg = null; desenhar(); } }, 'Descartar alterações')),
    h('p', { class: 'muted', style: 'margin-top:8px' }, 'Cada gravação cria uma nova versão; as inscrições passam a ser conferidas pela versão vigente. Inscrições aprovadas não mudam. Se a taxa subir, quem já pagou e ainda não foi aprovado fica com a diferença pendente.'));
}
