// Tela 17 — portal da entidade: inscrição do grupo em 6 etapas, com conferência automática do regulamento.
// A conferência mostrada é a do servidor (última versão salva). Edições locais ficam marcadas até salvar.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, reais, dataHora, dataCurta, dataBr, etiqueta, situacaoPagamento, linhasQuitacao, avisoValorCalculado, listaConferencia, conferenciasDaAprovacao, lerArquivo, baixar, etiquetaDocumento,
  ROTULO_PAR, ROTULO_CATEGORIA } from './fase3.js';

const PASSOS = ['Entidade', 'Modalidade', 'Grupo e dançarinos', 'Documentos', 'Pagamento', 'Conferir'];
const subs = {}, subForm = {};
let docs = {}, dados = null, ordens = [], sel = null, passo = 3, form = null, mensagem = null, ocupado = false, geracao = 0;

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { docs = {}; dados = null; form = null; mensagem = null; geracao++; });
exigirLogin(['entidade'], s => { $('#usuario').textContent = 'Entidade: ' + s.nome; carregar(); });

async function carregar() {
  const minha = ++geracao;
  try {
    const [d, o] = await Promise.all([api('fase3/portal'), api('fase3/minha-ordem')]);
    if (minha !== geracao) return;
    dados = d; ordens = o; docs = {}; for (const k in subs) delete subs[k]; $('#conexao').textContent = '● sincronizado';
    $('#prazo').textContent = d.config ? '🗓 até ' + dataCurta(d.config.prazos.inscricao) : 'inscrições fechadas';
    if (!sel || !d.inscricoes.some(i => i.id === sel)) sel = d.inscricoes[0]?.id ?? null;
    conciliar(); desenhar();
  } catch (e) {
    if (e.descartada || e.status === 401 || e.status === 403) return;
    if (!dados) return mostrarErro($('#conteudo'), e);
    // Só há recarga depois de um conflito: se ela falhar, o que está na tela fica.
    mensagem = { tipo: 'erro', texto: 'Outra sessão alterou a inscrição e a versão nova não chegou (' + e.message + ') O que você digitou continua aqui: salve de novo em instantes.' }; desenhar();
  }
}

const atual = () => dados?.inscricoes.find(i => i.id === sel) ?? null;
const editavel = i => i && (i.situacao === 'pendencia' || (i.situacao === 'rascunho' && dados.prazoAberto));
const anexavel = i => i && i.situacao !== 'aprovada' && (i.situacao !== 'rascunho' || dados.prazoAberto);
const regraDe = i => dados.config?.modalidades.find(m => m.id === i.modalidade);

// Conflito com outra sessão (auditoria da23173, 10). O formulário lembra de onde partiu (base e original). Recarregada a inscrição,
// cada parte fica com quem mexeu nela; a parte em que os dois mexeram espera a pessoa escolher. Nada digitado some sozinho.
const PARTES = { patrao: 'Patrão', instrutor: 'Instrutor', dancarinos: 'Dançarinos', musicos: 'Músicos' };
const igual = (a, b, k) => { const [x, y] = [a, b].map(d => JSON.stringify(d[k], (_, v) => typeof v === 'string' ? v.trim() : v)); return x === y; };
const novoForm = i => ({ id: i.id, base: i.versao, original: structuredClone(i.dados), dados: structuredClone(i.dados), sujo: false, disputa: [] });
const nomes = partes => partes.map(k => PARTES[k]).join(', ');
function conciliar() {
  const i = atual();
  if (!i || form?.id !== i.id || form.base === i.versao) return;
  const minhas = Object.keys(PARTES).filter(k => !igual(form.dados, form.original, k) && !igual(form.dados, i.dados, k));
  const deles = Object.keys(PARTES).filter(k => !igual(i.dados, form.original, k));
  if (!minhas.length) { form = null; mensagem = { tipo: 'aviso', texto: 'A inscrição foi alterada em outra sessão. A tela já mostra a versão atual: confira e tente de novo.' }; return; }
  const vindas = deles.filter(k => !minhas.includes(k));
  for (const k of vindas) form.dados[k] = structuredClone(i.dados[k]);
  Object.assign(form, { base: i.versao, original: structuredClone(i.dados), sujo: true, disputa: editavel(i) ? minhas.filter(k => deles.includes(k)) : minhas });
  const chegou = vindas.length ? 'Outra sessão (aparelho ou aba) salvou: ' + nomes(vindas) + '. Isso já está na tela. ' : 'A inscrição foi atualizada enquanto você editava. ';
  mensagem = form.disputa.length ? (vindas.length ? { tipo: 'aviso', texto: chegou } : null) : { tipo: 'aviso', texto: chegou + 'O que você digitou continua aqui: confira e salve de novo.' };
}
const linhasDe = (dados, k) => k === 'dancarinos' ? dados[k].map(d => [d.nome.trim() || '(sem nome)', ROTULO_PAR[d.par] ?? '—', dataBr(d.nascimento.trim()), d.documento.trim() || '(sem documento)'].join(' · '))
  : k === 'musicos' ? dados[k].map(m => [m.nome.trim() || '(sem nome)', m.instrumento.trim() || '—'].join(' · ')) : [dados[k].nome.trim() || '(vazio)'];
// Linhas de a que não estão em b (contando repetidas). Só a ordem mudou: diz isso em vez de mostrar uma célula vazia.
function soEm(a, b) {
  const resto = [...b], so = a.filter(x => { const k = resto.indexOf(x); if (k >= 0) resto.splice(k, 1); return k < 0; });
  return so.length ? so : [a.length === b.length ? '(as mesmas linhas, em outra ordem)' : '(não tem as linhas ao lado)'];
}
function cartaoConflito(i) {
  if (!form.disputa.length) return null;
  const pode = editavel(i);
  const resolver = (salva, texto) => {
    if (salva) for (const k of form.disputa) form.dados[k] = structuredClone(i.dados[k]);
    form.disputa = []; if (Object.keys(PARTES).every(k => igual(form.dados, i.dados, k))) form = null;
    mensagem = texto ? { tipo: 'aviso', texto } : null; desenhar();
  };
  return h('div', { class: 'card', id: 'conflito' }, h('h2', {}, 'Outra sessão alterou esta inscrição'),
    h('div', { class: 'aviso' }, pode ? 'Enquanto você editava, a mesma parte foi salva em outro aparelho ou aba. Compare e escolha qual versão continua na tela.'
      : 'Enquanto você editava, a inscrição deixou de poder ser alterada (' + (i.situacao === 'em_analise' ? 'foi enviada para análise' : i.situacao === 'aprovada' ? 'foi aprovada' : 'o prazo encerrou') + '). O que você digitou não foi salvo: copie daqui o que precisar.'),
    h('table', { style: 'margin-top:8px' }, h('tr', {}, ['', 'Versão salva', 'O que você digitou'].map(x => h('th', {}, x))),
      form.disputa.map(k => { const salvo = linhasDe(i.dados, k), meu = linhasDe(form.dados, k);
        return h('tr', {}, h('td', {}, h('b', {}, PARTES[k])), h('td', {}, soEm(salvo, meu).map(x => h('div', {}, x))), h('td', {}, soEm(meu, salvo).map(x => h('div', {}, x)))); })),
    h('div', { class: 'acoes', style: 'margin-top:10px' },
      pode ? h('button', { type: 'button', class: 'sec', id: 'ficar-digitado', onclick: () => resolver(false, 'Ficou o que você digitou. Ao salvar, substitui a versão da outra sessão.') }, 'Ficar com o que digitei') : null,
      h('button', { type: 'button', class: 'sec', id: 'usar-salvo', onclick: () => resolver(true, pode ? 'Ficou a versão salva.' : null) }, pode ? 'Usar a versão salva' : 'Já copiei, mostrar a versão salva')));
}

// Aplica a resposta do servidor (inscrição atualizada) sem perder a seleção.
function aplicar(nova, texto) {
  const k = dados.inscricoes.findIndex(i => i.id === nova.id);
  if (k >= 0) dados.inscricoes[k] = nova; else dados.inscricoes.push(nova);
  sel = nova.id; form = null; mensagem = texto ? { tipo: 'sucesso', texto } : null; desenhar();
}
async function acao(fn, texto) {
  if (ocupado) return;
  ocupado = true; mensagem = null; desenhar();
  try { aplicar(await fn(), texto); }
  catch (e) {
    if (e.descartada) return;
    mensagem = { tipo: 'erro', texto: e.message };
    if (e.codigo === 'W9_FASE3_CONFLITO') { ocupado = false; await carregar(); return; }
  } finally { ocupado = false; }
  desenhar();
}

function novaInscricao() {
  const opcoes = dados.config.modalidades.flatMap(m => m.categorias.map(c => ({ v: m.id + '|' + c, t: m.nome + ' · ' + (ROTULO_CATEGORIA[c] ?? c) })))
    .filter(o => !dados.inscricoes.some(i => i.modalidade + '|' + i.categoria === o.v));
  if (!opcoes.length || !dados.prazoAberto) return null;
  const s = h('select', { id: 'nova-modalidade' }, opcoes.map(o => h('option', { value: o.v }, o.t)));
  return h('div', { class: 'linha' }, s, h('button', { type: 'button', class: 'sec', id: 'criar', disabled: ocupado, onclick: () => {
    const [modalidade, categoria] = s.value.split('|');
    acao(() => api('fase3/inscricoes', 'POST', { modalidade, categoria }), 'Inscrição criada como rascunho.');
  } }, '+ Nova inscrição'));
}

function desenhar() {
  if (!dados || !sessao()) return;
  const main = $('#conteudo');
  if (!dados.config) return limpar(main, h('div', { class: 'card' }, h('h2', {}, dados.evento.nome), h('div', { class: 'aviso' }, 'A organização ainda não abriu as inscrições deste evento.')));
  const i = atual();
  if (i && form?.id !== i.id) form = novoForm(i);
  const topo = h('div', { class: 'card' },
    h('div', { class: 'linha' }, h('h2', {}, dados.evento.nome + ' · ' + dados.entidade.nome), h('span', { class: 'grow' }),
      h('span', { class: 'muted' }, 'Inscrições até ' + dataHora(dados.config.prazos.inscricao) + (dados.prazoAberto ? '' : ' · prazo encerrado'))),
    h('div', { class: 'lista-insc' }, dados.inscricoes.map(x => h('button', { type: 'button', class: x.id === sel ? 'sel' : '', 'data-inscricao': x.id,
      onclick: () => { if (form?.sujo && !confirm('Há alterações não salvas. Descartar?')) return; sel = x.id; form = null; desenhar(); } },
      x.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[x.categoria] ?? x.categoria) + ' ', etiqueta(x.situacao))), novaInscricao()));
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null;
  const ordem = cartaoOrdem();
  if (!i) return limpar(main, topo, msg, ordem, h('div', { class: 'card muted' }, dados.prazoAberto ? 'Escolha a modalidade e a categoria e crie a inscrição.' : 'Prazo de inscrição encerrado.'));
  const passos = h('div', { class: 'passos' }, PASSOS.map((p, k) => h('button', { type: 'button', class: 'passo ' + (k + 1 === passo ? 'atual' : k + 1 < passo ? 'feito' : ''), 'data-passo': k + 1,
    onclick: () => { passo = k + 1; desenhar(); } }, (k + 1) + ' · ' + p)));
  const corpo = [passoEntidade, passoModalidade, passoGrupo, passoDocumentos, passoPagamento, passoConferir][passo - 1](i);
  limpar(main, topo, msg, cartaoConflito(i), ordem, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px;align-content:start' }, passos, corpo, cartaoSubstituicao(i)), lateral(i)));
}

// Etapa 3B: posição e horário previstos de cada inscrição aprovada, depois que a organização publica a ordem.
const SITUACAO_ORDEM = { aguardando: 'aguardando o sorteio', em_sorteio: 'sorteio em andamento', aguardando_mtg: 'aguardando a ordem oficial do MTG' };
function cartaoOrdem() {
  if (!ordens.length) return null;
  return h('div', { class: 'card', id: 'minha-ordem' }, h('h2', {}, 'Ordem de apresentação'),
    ordens.map(o => h('div', { class: 'ordem-entidade', 'data-ordem': o.inscricao_id }, h('span', {}, o.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[o.categoria] ?? o.categoria)),
      o.situacao === 'publicada' && o.posicao
        ? h('span', {}, h('b', { class: 'pos' }, o.posicao + 'º'), ' de ' + o.total + ' · previsto ' + o.horario.data.split('-').reverse().slice(0, 2).join('/') + ' às ' + o.horario.hhmm)
        : h('span', { class: 'muted' }, SITUACAO_ORDEM[o.situacao] ?? o.situacao))));
}

const marcar = () => { if (!form.sujo) { form.sujo = true; const s = $('#salvar'); if (s) s.textContent = 'Salvar rascunho (alterado)'; } };
const livre = i => editavel(i) && !ocupado && !form.disputa.length;
const campo = (valor, aoMudar, attrs = {}) => h('input', { value: valor ?? '', disabled: !livre(atual()), ...attrs, oninput: e => { aoMudar(e.target.value); marcar(); } });

function passoEntidade(i) {
  const e = dados.entidade;
  return h('div', { class: 'card' }, h('h2', {}, '1 · Entidade'),
    h('div', { class: 'resumo' },
      ...[['Entidade', e.nome], ['Cidade', e.cidade], ['Região', e.regiao], ['Estado', e.estado]].map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v)))),
    h('p', { class: 'muted' }, 'Dados cadastrados pela organização. Para corrigir, fale com a organização do evento.'),
    h('div', { class: 'grade-config', style: 'margin-top:10px' },
      h('label', {}, 'Patrão', campo(form.dados.patrao.nome, v => { form.dados.patrao.nome = v; }, { id: 'patrao', maxlength: 120 })),
      h('label', {}, 'Instrutor', campo(form.dados.instrutor.nome, v => { form.dados.instrutor.nome = v; }, { id: 'instrutor', maxlength: 120 }))));
}

function passoModalidade(i) {
  const r = regraDe(i);
  return h('div', { class: 'card' }, h('h2', {}, '2 · Modalidade'),
    h('div', { class: 'resumo' }, ...[['Modalidade', i.modalidadeNome], ['Categoria', ROTULO_CATEGORIA[i.categoria] ?? i.categoria],
      ['Dançarinos', r ? `mín. ${r.dancarinos.min} · máx. ${r.dancarinos.max}` : '—'], ['Músicos', r ? 'máx. ' + r.musicos.max : '—'],
      ['Peões e prendas em número igual', r ? (r.paresIguais ? 'sim' : 'não') : '—'], ['Data de referência da idade', dataBr(dados.config.dataReferenciaIdade)]]
      .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v)))),
    h('p', { class: 'muted' }, 'A modalidade e a categoria não mudam depois de criadas. A categoria não é conferida pela idade: a coordenação do evento confere.'));
}

// Importação por colagem: uma linha por dançarino, campos separados por ; ou tabulação: nome; par; nascimento (dd/mm/aaaa); documento.
function importar(texto) {
  const novos = [];
  for (const bruta of texto.split(/\r?\n/)) {
    const c = bruta.split(/[;\t]/).map(x => x.trim());
    if (!c[0] || /^nome$/i.test(c[0])) continue;
    const par = /^pe/i.test(c[1] ?? '') ? 'peao' : /^pr/i.test(c[1] ?? '') ? 'prenda' : '';
    const m = (c[2] ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    novos.push({ nome: c[0].slice(0, 120), par, nascimento: m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (c[2] ?? '').slice(0, 10), documento: (c[3] ?? '').slice(0, 30) });
  }
  return novos;
}

function passoGrupo(i) {
  const ed = livre(i), conf = i.conferencia;
  const incompletas = new Set(conf.itens.find(x => x.id === 'dados_dancarinos')?.linhas ?? []);
  const conflitos = new Set((conf.itens.find(x => x.id === 'outro_grupo')?.conflitos ?? []).map(c => c.documento));
  const menores = new Set(conf.itens.find(x => x.id === 'autorizacao_menor')?.faltando ?? []);
  const norm = d => (d ?? '').normalize('NFKD').replace(/[^0-9a-z]/gi, '').toUpperCase();
  const situacao = (d, k) => form.sujo ? h('span', { class: 'muted' }, 'salve') : incompletas.has(k + 1) ? etiqueta('bloqueio', 'incompleto')
    : conflitos.has(norm(d.documento)) ? etiqueta('bloqueio', 'em outro grupo') : menores.has(norm(d.documento)) ? etiqueta('pendencia_item', 'falta autorização') : etiqueta('ok', 'válido');
  const tabela = h('table', { id: 'dancarinos' }, h('tr', {}, ['#', 'Dançarino', 'Par', 'Nascimento', 'Documento', 'Situação', ''].map(t => h('th', {}, t))),
    form.dados.dancarinos.map((d, k) => h('tr', { class: incompletas.has(k + 1) && !form.sujo ? 'linha-erro' : '' },
      h('td', {}, String(k + 1)),
      h('td', {}, campo(d.nome, v => { d.nome = v; }, { maxlength: 120, 'aria-label': 'Nome ' + (k + 1) })),
      h('td', {}, h('select', { disabled: !ed, onchange: e => { d.par = e.target.value; marcar(); } }, ['', 'peao', 'prenda'].map(p => h('option', { value: p, selected: d.par === p }, p ? ROTULO_PAR[p] : '—')))),
      h('td', {}, campo(d.nascimento, v => { d.nascimento = v; }, { type: 'date', 'aria-label': 'Nascimento ' + (k + 1) })),
      h('td', {}, campo(d.documento, v => { d.documento = v; }, { maxlength: 30, 'aria-label': 'Documento ' + (k + 1) })),
      h('td', {}, situacao(d, k)),
      h('td', {}, ed ? h('button', { type: 'button', class: 'sec', title: 'Remover', onclick: () => { form.dados.dancarinos.splice(k, 1); marcar(); desenhar(); } }, '×') : null))));
  const colagem = h('textarea', { id: 'colagem', placeholder: 'Cole aqui: nome; par (peão/prenda); nascimento (dd/mm/aaaa); documento — uma linha por dançarino', disabled: !ed });
  const musicos = h('table', { id: 'musicos' }, h('tr', {}, ['#', 'Músico', 'Instrumento', ''].map(t => h('th', {}, t))),
    form.dados.musicos.map((m, k) => h('tr', {}, h('td', {}, String(k + 1)),
      h('td', {}, campo(m.nome, v => { m.nome = v; }, { maxlength: 120, 'aria-label': 'Músico ' + (k + 1) })),
      h('td', {}, campo(m.instrumento, v => { m.instrumento = v; }, { maxlength: 60, 'aria-label': 'Instrumento ' + (k + 1) })),
      h('td', {}, ed ? h('button', { type: 'button', class: 'sec', onclick: () => { form.dados.musicos.splice(k, 1); marcar(); desenhar(); } }, '×') : null))));
  return h('div', { style: 'display:grid;gap:16px' },
    h('div', { class: 'card' }, h('h2', {}, `Inscrição · ${i.modalidadeNome} ${ROTULO_CATEGORIA[i.categoria] ?? i.categoria}`), tabela,
      ed ? h('div', { class: 'acoes', style: 'margin-top:10px' },
        h('button', { type: 'button', class: 'sec', id: 'add-dancarino', onclick: () => { form.dados.dancarinos.push({ nome: '', par: '', nascimento: '', documento: '' }); marcar(); desenhar(); } }, '+ Adicionar dançarino'),
        h('button', { type: 'button', class: 'sec', id: 'importar', onclick: () => {
          const novos = importar(colagem.value);
          if (!novos.length) { mensagem = { tipo: 'erro', texto: 'Nada para importar: confira o formato das linhas.' }; return desenhar(); }
          form.dados.dancarinos.push(...novos); marcar(); mensagem = { tipo: 'aviso', texto: novos.length + ' dançarino(s) importado(s). Confira e salve.' }; desenhar();
        } }, '⤒ Importar colagem')) : null,
      ed ? h('div', { style: 'margin-top:8px' }, colagem) : null),
    h('div', { class: 'card' }, h('h2', {}, 'Músicos'), musicos,
      ed ? h('div', { style: 'margin-top:10px' }, h('button', { type: 'button', class: 'sec', id: 'add-musico', onclick: () => { form.dados.musicos.push({ nome: '', instrumento: '' }); marcar(); desenhar(); } }, '+ Adicionar músico')) : null),
    h('div', { class: 'card' }, h('h2', {}, 'Conferência automática do regulamento'), form.sujo ? h('div', { class: 'aviso' }, 'Conferência da última versão salva. Salve para conferir as alterações.') : null, listaConferencia(conf)));
}

async function enviarArquivo(i, tipo, referencia, input) {
  const arq = input.files?.[0];
  if (!arq) return;
  if (arq.size > 1024 * 1024) { mensagem = { tipo: 'erro', texto: 'Arquivo maior que 1 MB.' }; return desenhar(); }
  const mime = arq.type === 'image/jpg' ? 'image/jpeg' : arq.type;
  const conteudo = await lerArquivo(arq);
  acao(() => api('fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo, referencia, nome: arq.name.replace(/[\\/]/g, '_').slice(0, 120), mime, conteudo, versao: i.versao }), 'Arquivo anexado.');
}
const listaAnexos = (i, tipo) => i.anexos.filter(a => a.tipo === tipo).map(a => h('div', { class: 'linha' },
  h('button', { type: 'button', class: 'sec', onclick: () => baixar(a).catch(e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); }) }, '⤓ ' + a.nome),
  h('span', { class: 'muted' }, Math.ceil(a.tamanho / 1024) + ' KB · ' + dataHora(a.criado_em) + (a.identidade_atual === false ? ' · de dados anteriores do dançarino (não vale)' : '')),
  anexavel(i) && !form.sujo ? h('button', { type: 'button', class: 'sec', disabled: ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + i.id + '/anexos/' + a.id, 'DELETE', { versao: i.versao }), 'Anexo removido.') }, 'Remover') : null));
const seletor = (i, tipo, referencia, id) => anexavel(i) && !form.sujo
  ? h('input', { type: 'file', id, accept: 'application/pdf,image/jpeg,image/png', disabled: ocupado, onchange: e => enviarArquivo(i, tipo, referencia, e.target) }) : null;

function passoDocumentos(i) {
  const item = i.conferencia.itens.find(x => x.id === 'autorizacao_menor');
  const ref = dados.config.dataReferenciaIdade;
  const idade = n => { if (!ref || !/^\d{4}-\d{2}-\d{2}$/.test(n)) return null; const [a, m, d] = n.split('-').map(Number), [ar, mr, dr] = ref.split('-').map(Number); return ar - a - (mr < m || (mr === m && dr < d) ? 1 : 0); };
  const menores = i.dados.dancarinos.filter(d => { const x = idade(d.nascimento); return x != null && x < 18; });
  const norm = d => (d ?? '').normalize('NFKD').replace(/[^0-9a-z]/gi, '').toUpperCase();
  return h('div', { class: 'card' }, h('h2', {}, '4 · Documentos'),
    form.sujo ? h('div', { class: 'aviso' }, 'Salve o rascunho antes de anexar arquivos.') : null,
    h('p', { class: 'muted' }, `Autorização do responsável para quem tem menos de 18 anos em ${dataBr(ref)}. PDF, JPG ou PNG de até 1 MB.`),
    menores.length ? h('table', {}, h('tr', {}, ['Dançarino', 'Nascimento', 'Autorização', ''].map(t => h('th', {}, t))),
      menores.map(d => h('tr', {}, h('td', {}, d.nome), h('td', {}, dataBr(d.nascimento)),
        h('td', {}, item?.faltando.includes(norm(d.documento)) ? etiqueta('pendencia_item', 'falta') : etiqueta('ok', 'anexada')),
        h('td', {}, seletor(i, 'autorizacao_menor', d.documento, 'aut-' + norm(d.documento))))))
      : h('div', { class: 'muted' }, 'Nenhum dançarino menor de idade na data de referência.'),
    h('div', { style: 'margin-top:10px;display:grid;gap:6px' }, listaAnexos(i, 'autorizacao_menor')),
    cartaoDocumentosGrupo(i));
}

// Etapa 3C (tela 23, lado da entidade): documentos do grupo que a organização aprova (por ora só o cartão tradicionalista).
async function carregarDocs(id) {
  const minha = geracao;
  try { const d = await api('fase3/inscricoes/' + id + '/documentos'); if (minha !== geracao) return; docs[id] = d; }
  catch (e) { if (e.descartada) return; docs[id] = { erro: e.message }; }
  desenhar();
}
async function acaoDoc(i, fn, texto) {
  if (ocupado) return;
  ocupado = true; mensagem = null; desenhar();
  try { docs[i.id] = await fn(); mensagem = { tipo: 'sucesso', texto }; }
  catch (e) {
    if (e.descartada) return;
    mensagem = { tipo: 'erro', texto: e.message };
    if (e.codigo === 'W9_FASE3_CONFLITO') delete docs[i.id];
  } finally { ocupado = false; }
  desenhar();
}
// Número no MTG digitado antes de escolher o arquivo (guardado por dançarino até o envio).
const mtgDigitado = {};
async function enviarDocumento(i, it, input) {
  const arq = input.files?.[0];
  if (!arq) return;
  const numero_mtg = (mtgDigitado[i.id + '|' + it.referencia] ?? it.numero_mtg ?? '').trim();
  if (!numero_mtg) { input.value = ''; mensagem = { tipo: 'erro', texto: 'Informe o número no MTG de ' + it.dancarino + ' antes do arquivo.' }; return desenhar(); }
  if (arq.size > 1024 * 1024) { mensagem = { tipo: 'erro', texto: 'Arquivo maior que 1 MB.' }; return desenhar(); }
  const mime = arq.type === 'image/jpg' ? 'image/jpeg' : arq.type, conteudo = await lerArquivo(arq);
  acaoDoc(i, () => api('fase3/inscricoes/' + i.id + '/documentos/' + it.tipo, 'POST', { referencia: it.referencia, identidade: it.identidade, numero_mtg, nome: arq.name.replace(/[\\/]/g, '_').slice(0, 120), mime, conteudo, versao: it.versao }), 'Cartão de ' + it.dancarino + ' enviado para análise.');
}
function cartaoDocumentosGrupo(i) {
  const titulo = h('h2', { style: 'margin-top:16px' }, 'Cartão tradicionalista de cada dançarino');
  if (i.situacao === 'rascunho') return h('div', { id: 'docs-grupo' }, titulo, h('div', { class: 'muted' }, 'Depois de enviar a inscrição, mande aqui o cartão tradicionalista de cada dançarino, com o número dele no MTG.'));
  const d = docs[i.id];
  if (!d) { carregarDocs(i.id); return h('div', { id: 'docs-grupo' }, titulo, h('div', { class: 'muted' }, 'Carregando…')); }
  if (d.erro) return h('div', { id: 'docs-grupo' }, titulo, h('div', { class: 'erro' }, d.erro));
  return h('div', { id: 'docs-grupo' }, titulo,
    h('p', { class: 'muted' }, 'Um arquivo por dançarino (PDF, JPG ou PNG de até 1 MB). Informe o número no MTG e escolha o arquivo. Cada envio fica guardado; a organização aprova ou devolve com o que corrigir.'),
    h('table', {}, h('tr', {}, ['Dançarino', 'Nº no MTG', 'Cartão', 'Situação'].map(t => h('th', {}, t))),
      d.itens.map(it => {
        const chave = i.id + '|' + it.referencia, livre = it.situacao !== 'aprovado';
        return h('tr', { 'data-doc': it.referencia },
          h('td', {}, h('b', {}, it.dancarino), h('div', { class: 'muted' }, it.documento),
            it.parecer && it.situacao === 'devolvido' ? h('div', { class: 'aviso', style: 'margin-top:4px' }, h('b', {}, 'Corrigir: '), it.parecer) : null),
          h('td', {}, livre ? h('input', { 'data-mtg': it.referencia, value: mtgDigitado[chave] ?? it.numero_mtg ?? '', maxlength: 30, size: 12, disabled: ocupado, oninput: e => { mtgDigitado[chave] = e.target.value; } }) : h('b', {}, it.numero_mtg)),
          h('td', {}, it.envios[0] ? h('button', { type: 'button', class: 'sec', onclick: () => baixar(it.envios[0], 'documentos').catch(e => { mensagem = { tipo: 'erro', texto: e.message }; desenhar(); }) }, '⤓ v' + it.envios[0].numero) : null,
            livre ? h('input', { type: 'file', 'data-enviar': it.referencia, accept: 'application/pdf,image/jpeg,image/png', disabled: ocupado, onchange: e => enviarDocumento(i, it, e.target) }) : null),
          h('td', {}, etiquetaDocumento(it.situacao)));
      })),
    h('p', { class: 'muted', style: 'margin-top:6px' }, d.completo ? 'Todos os cartões aprovados.' : 'Faltam ' + d.faltam_aprovar + ' cartão(ões) aprovado(s).'));
}

// Etapa 3D (tela 22, lado da entidade): substituição de dançarino em inscrição aprovada, e crachás para imprimir.
async function carregarSubs(id) {
  const minha = geracao;
  try { const d = await api('fase3/inscricoes/' + id + '/substituicoes'); if (minha !== geracao) return; subs[id] = d; }
  catch (e) { if (e.descartada) return; subs[id] = { erro: e.message }; }
  desenhar();
}
async function acaoSub(i, fn, texto) {
  if (ocupado) return;
  ocupado = true; mensagem = null; desenhar();
  try { await fn(); mensagem = { tipo: 'sucesso', texto }; delete subs[i.id]; delete docs[i.id]; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; if (e.codigo === 'W9_FASE3_CONFLITO') delete subs[i.id]; }
  finally { ocupado = false; }
  desenhar();
}
const ROTULO_SUB = { em_analise: 'em análise', ajuste: 'aguardando entidade', aprovada: 'aprovada', cancelada: 'cancelada' };
const CLASSE_SUB = { em_analise: 'conferir', ajuste: 'urgente', aprovada: 'ok', cancelada: 'rascunho' };
async function pedirSubstituicao(i) {
  const f = subForm[i.id], anexos = [];
  for (const [tipo, sel] of [['autorizacao_menor', '#sub-aut'], ['comprovante', '#sub-comp']]) {
    const arq = $(sel)?.files?.[0];
    if (!arq) continue;
    if (arq.size > 1024 * 1024) { mensagem = { tipo: 'erro', texto: 'Arquivo maior que 1 MB.' }; return desenhar(); }
    anexos.push({ tipo, nome: arq.name.replace(/[\\/]/g, '_').slice(0, 120), mime: arq.type === 'image/jpg' ? 'image/jpeg' : arq.type, conteudo: await lerArquivo(arq) });
  }
  acaoSub(i, async () => { await api('fase3/inscricoes/' + i.id + '/substituicoes', 'POST', { sai: f.sai, entra: { nome: f.nome, par: f.par, nascimento: f.nascimento, documento: f.documento }, motivo: f.motivo, anexos });
    delete subForm[i.id]; }, 'Pedido de substituição enviado para a organização.');
}
function cartaoSubstituicao(i) {
  if (i.situacao !== 'aprovada') return null;
  const titulo = h('h2', {}, 'Substituição de dançarino');
  const d = subs[i.id];
  if (!d) { carregarSubs(i.id); return h('div', { class: 'card', id: 'substituicao' }, titulo, h('div', { class: 'muted' }, 'Carregando…')); }
  if (d.erro) return h('div', { class: 'card', id: 'substituicao' }, titulo, h('div', { class: 'erro' }, d.erro));
  const f = subForm[i.id] ??= { sai: d.vigentes[0]?.documento ?? '', nome: '', par: d.vigentes[0]?.par ?? 'peao', nascimento: '', documento: '', motivo: '' };
  const ent = (k, attrs = {}) => { const x = h('input', { id: 'sub-' + k, disabled: ocupado, ...attrs, oninput: e => { f[k] = e.target.value; } }); x.value = f[k]; return x; };
  const sai = h('select', { id: 'sub-sai', disabled: ocupado, onchange: e => { f.sai = e.target.value; const v = d.vigentes.find(x => x.documento === f.sai); if (v) { f.par = v.par; desenhar(); } } },
    d.vigentes.map(v => h('option', { value: v.documento }, v.nome + ' (' + (ROTULO_PAR[v.par] ?? v.par) + ')')));
  sai.value = f.sai;
  const par = h('select', { id: 'sub-par', disabled: ocupado, onchange: e => { f.par = e.target.value; } }, Object.entries(ROTULO_PAR).map(([k, v]) => h('option', { value: k }, v)));
  par.value = f.par;
  const motivo = h('textarea', { id: 'sub-motivo', rows: 2, maxlength: 500, disabled: ocupado, placeholder: 'Motivo (ex.: lesão, mudança de cidade)', oninput: e => { f.motivo = e.target.value; } }); motivo.value = f.motivo;
  return h('div', { class: 'card', id: 'substituicao' }, titulo,
    h('p', { class: 'muted' }, (d.prazo ? 'Prazo: ' + dataHora(d.prazo) + (d.dentroDoPrazo ? '' : ' · encerrado: o pedido segue com justificativa, avaliada pela organização') : 'Sem prazo definido')
      + ' · ' + d.aprovadas + ' aprovada(s)' + (d.limite === null ? '' : ' de ' + d.limite) + '.'),
    h('div', { class: 'linha', style: 'margin-bottom:8px' }, h('a', { class: 'pill', href: '/fase3/crachas?inscricao=' + encodeURIComponent(i.id), id: 'imprimir-crachas', style: 'color:#1f4d3a;background:#e6efe9' }, '🪪 Crachás para imprimir')),
    h('div', { class: 'grade-config' },
      h('label', {}, 'Sai', sai),
      h('label', {}, 'Entra · nome', ent('nome', { maxlength: 120 })),
      h('label', {}, 'Par', par),
      h('label', {}, 'Nascimento', ent('nascimento', { type: 'date' })),
      h('label', {}, 'Documento', ent('documento', { maxlength: 30 })),
      h('label', {}, 'Autorização do responsável (se menor)', h('input', { type: 'file', id: 'sub-aut', accept: 'application/pdf,image/jpeg,image/png', disabled: ocupado })),
      h('label', {}, 'Comprovante do motivo (opcional)', h('input', { type: 'file', id: 'sub-comp', accept: 'application/pdf,image/jpeg,image/png', disabled: ocupado }))),
    h('div', { style: 'margin-top:8px;display:grid;gap:8px' }, motivo,
      h('div', { class: 'acoes' }, h('button', { type: 'button', id: 'sub-pedir', disabled: ocupado || !d.vigentes.length, onclick: () => pedirSubstituicao(i) }, 'Pedir substituição'))),
    d.pedidos.length ? h('table', { style: 'margin-top:12px' }, h('tr', {}, ['Sai', 'Entra', 'Motivo', 'Situação', ''].map(t => h('th', {}, t))),
      d.pedidos.map(p => h('tr', { 'data-pedido': p.id },
        h('td', {}, p.sai.nome), h('td', {}, h('b', {}, p.entra.nome), h('div', { class: 'muted' }, (ROTULO_PAR[p.entra.par] ?? p.entra.par) + ' · ' + p.entra.documento)),
        h('td', {}, p.motivo, p.fora_do_prazo ? h('div', { class: 'muted' }, 'fora do prazo') : null,
          p.mensagem && p.situacao !== 'aprovada' ? h('div', { class: 'aviso', style: 'margin-top:4px' }, h('b', {}, 'Organização: '), p.mensagem) : null,
          p.conferencia && ['em_analise', 'ajuste'].includes(p.situacao) && p.conferencia.bloqueios ? h('div', { class: 'muted' }, 'A corrigir: ' + p.conferencia.itens.filter(x => x.estado === 'bloqueio').map(x => x.rotulo).join('; ')) : null),
        h('td', {}, h('span', { class: 'tag t-' + CLASSE_SUB[p.situacao], 'data-situacao': p.situacao }, ROTULO_SUB[p.situacao])),
        h('td', {}, ['em_analise', 'ajuste'].includes(p.situacao) ? h('button', { type: 'button', class: 'sec', disabled: ocupado, onclick: () => acaoSub(i, () => api('fase3/substituicoes/' + p.id + '/cancelar', 'POST', { versao: p.versao }), 'Pedido cancelado.') }, 'Cancelar') : null))))
      : null,
    h('p', { class: 'muted', style: 'margin-top:6px' }, 'Pedido em "aguardando entidade": corrija e peça de novo para o mesmo dançarino; o pedido anterior é cancelado.'));
}

function passoPagamento(i) {
  return h('div', { class: 'card' }, h('h2', {}, '5 · Pagamento'),
    h('div', { class: 'resumo' }, ...[['Inscrição do grupo', reais(i.taxa.grupo)], [`Dançarinos (${i.taxa.dancarinos} × ${reais(i.taxa.porDancarino)})`, reais(i.taxa.porDancarino * i.taxa.dancarinos)], ['Total', reais(i.taxa.total)], ['Situação', situacaoPagamento(i)], ...linhasQuitacao(i)]
      .map(([k, v, id]) => h('div', { 'data-valor': id ?? null }, h('span', {}, k), h('b', {}, v)))),
    avisoValorCalculado(i, 'Se o comprovante mostrar outro valor, avise a organização.'),
    i.pagamento === 'confirmado' && i.quitacao.falta > 0 ? h('div', { class: 'aviso', id: 'diferenca' }, 'A taxa ficou maior que o valor já pago: faltam ' + reais(i.quitacao.falta) + '. ' + (i.situacao === 'aprovada' ? 'Combine com a organização.' : 'Pague a diferença e anexe o comprovante.')) : null,
    form.sujo ? h('div', { class: 'aviso' }, 'Salve o rascunho antes de anexar o comprovante.') : null,
    h('p', { class: 'muted', style: 'margin-top:8px' }, 'Anexe o comprovante. A organização confere e dá a baixa.'),
    seletor(i, 'comprovante_pagamento', null, 'comprovante'),
    h('div', { style: 'margin-top:10px;display:grid;gap:6px' }, listaAnexos(i, 'comprovante_pagamento')));
}

function passoConferir(i) {
  const pode = editavel(i) && i.conferencia.podeEnviar && !form.sujo && !ocupado;
  return h('div', { class: 'card' }, h('h2', {}, '6 · Conferir e enviar'),
    i.situacao === 'pendencia' && i.mensagem ? h('div', { class: 'aviso', id: 'mensagem-org' }, h('b', {}, 'Mensagem da organização: '), i.mensagem) : null,
    ...conferenciasDaAprovacao(i),
    h('div', { class: 'acoes', style: 'margin-top:12px' },
      editavel(i) ? h('button', { type: 'button', id: 'enviar', disabled: !pode, onclick: () => acao(() => api('fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }), 'Inscrição enviada para a organização.') },
        i.situacao === 'pendencia' ? 'Reenviar para análise' : 'Enviar inscrição') : h('span', { class: 'muted' }, i.situacao === 'aprovada' ? 'Inscrição aprovada.' : i.situacao === 'em_analise' ? 'Em análise pela organização.' : 'Prazo encerrado.')),
    form.sujo ? h('div', { class: 'aviso', style: 'margin-top:8px' }, 'Salve o rascunho antes de enviar.') : null,
    editavel(i) && !i.conferencia.podeEnviar ? h('div', { class: 'muted', style: 'margin-top:8px' }, 'Corrija os itens marcados como "corrigir" para poder enviar. Itens "pendente" não impedem o envio, mas a organização só aprova quando todos estiverem resolvidos.') : null);
}

function lateral(i) {
  const pend = i.conferencia.itens.filter(x => x.estado !== 'ok');
  return h('div', { style: 'display:grid;gap:16px;align-content:start' },
    h('div', { class: 'card resumo', id: 'resumo' }, h('h2', {}, 'Resumo da inscrição'),
      ...[['Entidade', i.entidade.nome], ['Região', i.entidade.regiao], ['Patrão', i.dados.patrao.nome || '—'], ['Instrutor', i.dados.instrutor.nome || '—'],
        ['Modalidade', i.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[i.categoria] ?? i.categoria)], ['Situação', '']]
        .map(([k, v]) => h('div', {}, h('span', {}, k), k === 'Situação' ? etiqueta(i.situacao) : h('b', {}, v)))),
    h('div', { class: 'card resumo' }, h('h2', {}, 'Taxas'), ...[['Inscrição do grupo', reais(i.taxa.grupo)], [`Dançarinos (${i.taxa.dancarinos} × ${reais(i.taxa.porDancarino)})`, reais(i.taxa.porDancarino * i.taxa.dancarinos)], ['Total', reais(i.taxa.total)], ...linhasQuitacao(i)]
      .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', { id: k === 'Total' ? 'total' : null }, v))), h('p', { class: 'muted' }, 'Valores definidos pela organização do evento.')),
    h('div', { class: 'card resumo', id: 'pendencias' }, h('h2', {}, 'Pendências para concluir'),
      pend.length ? pend.map(x => h('div', {}, h('span', {}, x.rotulo), etiqueta(x.estado === 'bloqueio' ? 'bloqueio' : 'pendencia_item', x.estado === 'bloqueio' ? 'corrigir' : 'pendente'))) : h('div', {}, h('span', {}, 'Nenhuma'), etiqueta('ok', '✓'))),
    editavel(i) ? h('button', { type: 'button', id: 'salvar', disabled: !livre(i), onclick: () => acao(() => api('fase3/inscricoes/' + i.id, 'PUT', { dados: form.dados, versao: form.base }), 'Rascunho salvo.') },
      form.sujo ? 'Salvar rascunho (alterado)' : 'Salvar rascunho') : null,
    editavel(i) && passo < 6 ? h('button', { type: 'button', class: 'sec', onclick: () => { passo++; desenhar(); } }, 'Próxima etapa →') : null,
    h('p', { class: 'muted', style: 'text-align:center' }, 'A inscrição só é confirmada quando a organização aprovar.'));
}
