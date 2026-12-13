// Tela 17 — portal da entidade: inscrição do grupo em 6 etapas, com conferência automática do regulamento.
// A conferência mostrada é a do servidor (última versão salva). Edições locais ficam marcadas até salvar.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, reais, dataHora, dataCurta, dataBr, etiqueta, listaConferencia, lerArquivo, baixar, etiquetaDocumento,
  ROTULO_PAR, ROTULO_CATEGORIA, ROTULO_PAGAMENTO } from './fase3.js';

const PASSOS = ['Entidade', 'Modalidade', 'Grupo e dançarinos', 'Documentos', 'Pagamento', 'Conferir'];
let docs = {}, dados = null, ordens = [], sel = null, passo = 3, form = null, mensagem = null, ocupado = false, geracao = 0;

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { docs = {}; dados = null; form = null; mensagem = null; geracao++; });
exigirLogin(['entidade'], s => { $('#usuario').textContent = 'Entidade: ' + s.nome; carregar(); });

async function carregar() {
  const minha = ++geracao;
  try {
    const [d, o] = await Promise.all([api('fase3/portal'), api('fase3/minha-ordem')]);
    if (minha !== geracao) return;
    dados = d; ordens = o; docs = {}; $('#conexao').textContent = '● sincronizado';
    $('#prazo').textContent = d.config ? '🗓 até ' + dataCurta(d.config.prazos.inscricao) : 'inscrições fechadas';
    if (!sel || !d.inscricoes.some(i => i.id === sel)) sel = d.inscricoes[0]?.id ?? null;
    desenhar();
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}

const atual = () => dados?.inscricoes.find(i => i.id === sel) ?? null;
const editavel = i => i && (i.situacao === 'pendencia' || (i.situacao === 'rascunho' && dados.prazoAberto));
const anexavel = i => i && i.situacao !== 'aprovada' && (i.situacao !== 'rascunho' || dados.prazoAberto);
const regraDe = i => dados.config?.modalidades.find(m => m.id === i.modalidade);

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
    mensagem = { tipo: 'erro', texto: e.message + (e.codigo === 'W9_FASE3_CONFLITO' ? ' (outra sessão alterou a inscrição)' : '') };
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
  if (i && (!form || form.id !== i.id)) form = { id: i.id, base: i.versao, dados: structuredClone(i.dados), sujo: false };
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
  limpar(main, topo, msg, ordem, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px;align-content:start' }, passos, corpo), lateral(i)));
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
const campo = (valor, aoMudar, attrs = {}) => h('input', { value: valor ?? '', disabled: !editavel(atual()) || ocupado, ...attrs, oninput: e => { aoMudar(e.target.value); marcar(); } });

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
  const ed = editavel(i) && !ocupado, conf = i.conferencia;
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
  h('span', { class: 'muted' }, Math.ceil(a.tamanho / 1024) + ' KB · ' + dataHora(a.criado_em)),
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
  acaoDoc(i, () => api('fase3/inscricoes/' + i.id + '/documentos/' + it.tipo, 'POST', { referencia: it.referencia, numero_mtg, nome: arq.name.replace(/[\\/]/g, '_').slice(0, 120), mime, conteudo, versao: it.versao }), 'Cartão de ' + it.dancarino + ' enviado para análise.');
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

function passoPagamento(i) {
  return h('div', { class: 'card' }, h('h2', {}, '5 · Pagamento'),
    h('div', { class: 'resumo' }, ...[['Inscrição do grupo', reais(i.taxa.grupo)], [`Dançarinos (${i.taxa.dancarinos} × ${reais(i.taxa.porDancarino)})`, reais(i.taxa.porDancarino * i.taxa.dancarinos)], ['Total', reais(i.taxa.total)], ['Situação', ROTULO_PAGAMENTO[i.pagamento]]]
      .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, v)))),
    form.sujo ? h('div', { class: 'aviso' }, 'Salve o rascunho antes de anexar o comprovante.') : null,
    h('p', { class: 'muted', style: 'margin-top:8px' }, 'Anexe o comprovante. A organização confere e dá a baixa.'),
    seletor(i, 'comprovante_pagamento', null, 'comprovante'),
    h('div', { style: 'margin-top:10px;display:grid;gap:6px' }, listaAnexos(i, 'comprovante_pagamento')));
}

function passoConferir(i) {
  const pode = editavel(i) && i.conferencia.podeEnviar && !form.sujo && !ocupado;
  return h('div', { class: 'card' }, h('h2', {}, '6 · Conferir e enviar'),
    i.situacao === 'pendencia' && i.mensagem ? h('div', { class: 'aviso', id: 'mensagem-org' }, h('b', {}, 'Mensagem da organização: '), i.mensagem) : null,
    listaConferencia(i.conferencia),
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
    h('div', { class: 'card resumo' }, h('h2', {}, 'Taxas'), ...[['Inscrição do grupo', reais(i.taxa.grupo)], [`Dançarinos (${i.taxa.dancarinos} × ${reais(i.taxa.porDancarino)})`, reais(i.taxa.porDancarino * i.taxa.dancarinos)], ['Total', reais(i.taxa.total)]]
      .map(([k, v]) => h('div', {}, h('span', {}, k), h('b', { id: k === 'Total' ? 'total' : null }, v))), h('p', { class: 'muted' }, 'Valores definidos pela organização do evento.')),
    h('div', { class: 'card resumo', id: 'pendencias' }, h('h2', {}, 'Pendências para concluir'),
      pend.length ? pend.map(x => h('div', {}, h('span', {}, x.rotulo), etiqueta(x.estado === 'bloqueio' ? 'bloqueio' : 'pendencia_item', x.estado === 'bloqueio' ? 'corrigir' : 'pendente'))) : h('div', {}, h('span', {}, 'Nenhuma'), etiqueta('ok', '✓'))),
    editavel(i) ? h('button', { type: 'button', id: 'salvar', disabled: ocupado, onclick: () => acao(() => api('fase3/inscricoes/' + i.id, 'PUT', { dados: form.dados, versao: form.base }), 'Rascunho salvo.') },
      form.sujo ? 'Salvar rascunho (alterado)' : 'Salvar rascunho') : null,
    editavel(i) && passo < 6 ? h('button', { type: 'button', class: 'sec', onclick: () => { passo++; desenhar(); } }, 'Próxima etapa →') : null,
    h('p', { class: 'muted', style: 'text-align:center' }, 'A inscrição só é confirmada quando a organização aprovar.'));
}
