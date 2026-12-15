// Tela 21 — portaria: conferência dos crachás do grupo contra a lista vigente aprovada (inscrição + substituições).
// Leitor de QR que digita o código e Enter, ou o número digitado à mão. Ler mostra a pessoa; o operador confirma. Crachá de quem saiu vira divergência:
// ver a substituição, impedir a entrada ou liberar com justificativa. Por fim, liberar o grupo para o tablado.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, dataHora, ROTULO_CATEGORIA } from './fase3.js';

const MODALIDADE = { dancas_tradicionais: 'Danças tradicionais', entrada_saida: 'Entrada e saída', dancas_salao: 'Danças de salão' };
let painel = null, contas = null, pinNovo = null, contaForm = { nome: '', login: '' }, perfil = '', sel = null, grupo = null, mensagem = null, ocupado = false, geracao = 0, codigo = '', justificativas = {}, observacao = '', manual = { nome: '', detalhe: '' };
// Reauditoria P3-GERAL-11: ler identifica; a entrada só é registrada quando o operador confirma a pessoa e o documento.
let identificando = null;

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { painel = null; grupo = null; contas = null; pinNovo = null; geracao++; });
// Perfil 'portaria' (fase 1 v9) opera a conferência; a organização também, e só ela emite crachás e cuida das contas.
exigirLogin(['portaria', 'coordenador'], s => {
  perfil = s.perfil;
  $('#usuario').textContent = 'Portaria · ' + s.nome;
  for (const a of document.querySelectorAll('[data-so-organizacao]')) a.hidden = perfil !== 'coordenador';
  carregar();
});

async function carregar() {
  const minha = ++geracao;
  try {
    const [p, c] = await Promise.all([api('fase3/portaria'), perfil === 'coordenador' ? api('fase3/portaria/contas') : null]);
    if (minha !== geracao) return;
    painel = p; contas = c; $('#conexao').textContent = '● sincronizado';
    if (sel && p.grupos.some(g => g.id === sel)) { const g = await api('fase3/portaria/' + sel); if (minha !== geracao) return; grupo = g; }
    else { sel = null; grupo = null; }
    desenhar();
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}
async function abrir(id) {
  if (ocupado) return;
  try { grupo = await api('fase3/portaria/' + id); sel = id; justificativas = {}; observacao = ''; codigo = ''; identificando = null; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; }
  desenhar();
  $('#ler-codigo')?.focus();
}
async function acao(fn, texto, depois) {
  if (ocupado) return;
  ocupado = true; desenhar();
  try { const r = await fn(); mensagem = { tipo: r?.resultado === 'divergencia' ? 'erro' : 'sucesso', texto: typeof texto === 'function' ? texto(r) : texto }; depois?.(r); }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; }
  finally { ocupado = false; }
  await carregar();
  $('#ler-codigo')?.focus();
}
const RESULTADO = { conferido: c => '✓ Conferido: ' + c.nome + ' (' + c.funcaoNome + ')' + (c.origem === 'digitado' ? ' · número digitado' : ''), ja_conferido: c => 'Já conferido: ' + c.nome,
  divergencia: c => '⚠ Não consta na lista: ' + c.nome, identificar: c => 'Confira a pessoa e o documento: ' + c.nome + (c.origem === 'digitado' ? ' (número DIGITADO, sem QR)' : '') };

function desenhar() {
  if (!painel || !sessao()) return;
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null; mensagem = null;
  const grupos = h('div', { class: 'card' }, h('div', { class: 'linha' }, h('h2', {}, 'Grupos aprovados'), h('span', { class: 'grow' }),
      perfil !== 'coordenador' ? null : h('button', { type: 'button', class: 'sec', id: 'emitir-todos', disabled: ocupado, onclick: () => acao(() => api('fase3/portaria/crachas', 'POST', { inscricao_id: null }), r => r.emitidos + ' crachá(s) emitido(s), ' + r.inativados + ' inativado(s).') }, 'Emitir crachás')),
    h('div', { class: 'muted' }, painel.liberados + ' de ' + painel.grupos.length + ' liberado(s) para o tablado' + (painel.semCrachas ? ' · ' + painel.semCrachas + ' sem crachás' : '')),
    painel.grupos.length ? h('table', { id: 'grupos' }, h('tr', {}, ['Grupo', 'Conferidos', 'Divergências', 'Situação'].map(t => h('th', {}, t))),
      painel.grupos.map(g => h('tr', { class: 'clicavel' + (g.id === sel ? ' sel' : ''), 'data-inscricao': g.id, onclick: () => abrir(g.id) },
        h('td', {}, h('b', {}, g.entidade), h('div', { class: 'muted' }, (MODALIDADE[g.modalidade] ?? g.modalidade) + ' · ' + (ROTULO_CATEGORIA[g.categoria] ?? g.categoria))),
        h('td', { class: 'num' }, g.total ? g.conferidos + ' / ' + g.total : 'sem crachás'),
        h('td', { class: 'num' }, g.abertas ? String(g.abertas) : '—'),
        h('td', {}, g.liberado_em ? h('span', { class: 'tag t-ok' }, 'liberado') : h('span', { class: 'tag t-conferir' }, 'na portaria')))))
      : h('div', { class: 'muted' }, 'Nenhuma inscrição aprovada.'));
  limpar($('#conteudo'), msg, h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px;align-content:start' }, grupos, conferencia(), telaContas()), lateral()));
}

// Contas de perfil 'portaria': só a organização vê. O PIN aparece uma vez.
function telaContas() {
  if (perfil !== 'coordenador' || !contas) return null;
  const campo = (k, t) => { const i = h('input', { name: k, placeholder: t, maxlength: k === 'login' ? 40 : 120, disabled: ocupado, oninput: e => { contaForm[k] = e.target.value; } }); i.value = contaForm[k]; return i; };
  return h('div', { class: 'card', id: 'contas-portaria' }, h('h2', {}, 'Contas da portaria'),
    h('div', { class: 'muted' }, 'Quem trabalha na portaria entra com essas contas e só vê esta tela: conferir crachás, decidir divergências e liberar o grupo.'),
    pinNovo ? h('div', { class: 'card', id: 'pin-portaria' }, h('b', {}, 'Acesso de ' + pinNovo.nome), h('p', {}, `Evento ${sessao()?.evento ?? ''} · login ${pinNovo.login} · PIN:`), h('div', { class: 'pin' }, pinNovo.pin),
      h('p', { class: 'muted' }, 'Entregue com o endereço /fase3/portaria. O PIN não aparece de novo.'), h('button', { type: 'button', class: 'sec', onclick: () => { pinNovo = null; desenhar(); } }, 'Já anotei')) : null,
    contas.length ? h('table', { id: 'contas' }, h('tr', {}, ['Nome', 'Login', ''].map(t => h('th', {}, t))),
      contas.map(c => h('tr', { 'data-conta': c.id }, h('td', {}, c.nome), h('td', {}, c.login),
        h('td', {}, h('button', { type: 'button', class: 'sec', disabled: ocupado, onclick: () => { if (confirm('Gerar novo PIN para ' + c.nome + '? O anterior deixa de valer.')) acao(() => api('fase3/portaria/contas/' + c.id + '/pin', 'POST', {}), 'Novo PIN gerado.', r => { pinNovo = { nome: c.nome, login: c.login, pin: r.pin }; }); } }, 'Novo PIN')))))
      : h('div', { class: 'muted' }, 'Nenhuma conta de portaria.'),
    h('div', { class: 'linha', style: 'margin-top:8px;gap:6px' }, campo('nome', 'Nome'), campo('login', 'Login'),
      h('button', { type: 'button', id: 'criar-conta-portaria', disabled: ocupado, onclick: () => acao(() => api('fase3/portaria/contas', 'POST', { nome: contaForm.nome, login: contaForm.login.trim() }), 'Conta de portaria criada.', r => { pinNovo = { nome: r.nome, login: r.login, pin: r.pin }; contaForm = { nome: '', login: '' }; }) }, 'Criar conta')));
}

function conferencia() {
  if (!grupo) return h('div', { class: 'card muted' }, 'Escolha o grupo que está na portaria.');
  const g = grupo, liberado = !!g.liberacao;
  const campo = h('input', { id: 'ler-codigo', placeholder: 'Ler crachá (QR) ou digitar o número', autocomplete: 'off', disabled: ocupado || liberado, oninput: e => { codigo = e.target.value; } });
  campo.value = codigo;
  const ler = e => { e.preventDefault(); const c = codigo.trim(); if (!c) return;
    acao(async () => { const r = await api('fase3/portaria/' + g.inscricao.id + '/ler', 'POST', { codigo: c }); identificando = r.resultado === 'identificar' ? { codigo: c, cracha: r.cracha } : null; return r; },
      r => RESULTADO[r.resultado](r.cracha), () => { codigo = ''; }); };
  const idt = identificando, confirmar = () => acao(() => api('fase3/portaria/' + g.inscricao.id + '/confirmar', 'POST', { codigo: idt.codigo, identidade: 'confere' }), r => RESULTADO[r.resultado](r.cracha), () => { identificando = null; });
  const naoConfere = () => { manual = { nome: idt.cracha.nome, detalhe: 'Pessoa ou documento não confere com o crachá ' + idt.cracha.codigo + (idt.cracha.origem === 'digitado' ? ' (número digitado)' : '') }; identificando = null; desenhar(); $('#div-detalhe')?.focus(); };
  return h('div', { class: 'card', id: 'conferencia' },
    h('div', { class: 'linha' }, h('h2', {}, g.inscricao.entidade + ' · ' + (MODALIDADE[g.inscricao.modalidade] ?? g.inscricao.modalidade) + ' · ' + (ROTULO_CATEGORIA[g.inscricao.categoria] ?? g.inscricao.categoria)),
      h('span', { class: 'grow' }), perfil !== 'coordenador' ? null : h('a', { class: 'pill', href: '/fase3/crachas?inscricao=' + encodeURIComponent(g.inscricao.id), style: 'color:#1f4d3a;background:#e6efe9' }, '🪪 Imprimir crachás')),
    // Reauditoria do PR #20, P3-020-01: emitir crachás é só da organização; a portaria vê o aviso para pedir a emissão.
    g.total ? null : perfil === 'coordenador'
      ? h('div', { class: 'aviso', id: 'grupo-sem-crachas' }, 'Grupo sem crachás. ', h('button', { type: 'button', class: 'sec', id: 'emitir-grupo', disabled: ocupado, onclick: () => acao(() => api('fase3/portaria/crachas', 'POST', { inscricao_id: g.inscricao.id }), r => r.emitidos + ' crachá(s) emitido(s).') }, 'Emitir crachás deste grupo'))
      : h('div', { class: 'aviso', id: 'grupo-sem-crachas' }, 'Grupo sem crachás. Peça à organização do evento que emita os crachás deste grupo antes de conferir.'),
    liberado ? null : h('form', { class: 'linha', id: 'form-ler', onsubmit: ler, style: 'margin:8px 0' }, campo, h('button', { type: 'submit', id: 'ler', disabled: ocupado }, 'Ler')),
    idt && !liberado ? h('div', { class: idt.cracha.origem === 'digitado' ? 'aviso' : 'card', id: 'identificar', style: 'border:2px solid #1f4d3a' },
      h('div', {}, h('b', { style: 'font-size:1.2em' }, idt.cracha.nome), ' · ' + idt.cracha.funcaoNome + ' · crachá ' + idt.cracha.codigo),
      h('div', { class: 'muted', 'data-origem': idt.cracha.origem }, idt.cracha.origem === 'qr' ? 'QR autenticado. Olhe a pessoa e o documento antes de confirmar.' : 'Número DIGITADO (sem QR autenticado): confira o documento com atenção; fica registrado como digitado.'),
      h('div', { class: 'acoes', style: 'margin-top:8px' },
        h('button', { type: 'button', id: 'confirmar', disabled: ocupado, onclick: confirmar }, 'Pessoa e documento conferem: registrar entrada'),
        h('button', { type: 'button', class: 'sec', id: 'nao-confere', disabled: ocupado, onclick: naoConfere }, 'Não confere'))) : null,
    h('table', { id: 'crachas' }, h('tr', {}, ['Crachá', 'Nome', 'Função', 'Situação'].map(t => h('th', {}, t))),
      g.crachas.map(c => h('tr', { 'data-cracha': c.numero },
        h('td', {}, h('b', {}, String(c.numero).padStart(4, '0'))), h('td', {}, c.nome), h('td', {}, c.funcaoNome),
        h('td', {}, c.conferido_em ? h('span', { class: 'tag t-ok', 'data-situacao': 'conferido', 'data-origem': c.origem }, c.origem === 'digitado' ? 'conferido · digitado' : c.origem === 'legado_nao_identificado' ? 'conferido · origem não registrada' : 'conferido') : h('span', { class: 'tag t-conferir', 'data-situacao': 'aguardando' }, 'aguardando')))),
      g.inativos.map(c => h('tr', { 'data-cracha': c.numero, class: 'linha-erro' },
        h('td', {}, h('b', {}, String(c.numero).padStart(4, '0'))), h('td', {}, c.nome, h('div', { class: 'muted' }, c.motivo_inativacao ?? '')), h('td', {}, '—'),
        h('td', {}, h('span', { class: 'tag t-urgente', 'data-situacao': 'nao_consta' }, 'não consta na lista'))))));
}

function lateral() {
  if (!grupo) return h('div', {});
  const g = grupo, liberado = !!g.liberacao, abertas = g.divergencias.filter(d => d.situacao === 'aberta');
  const just = d => { const t = h('textarea', { rows: 2, maxlength: 500, 'data-justificativa': d.id, disabled: ocupado, placeholder: 'Justificativa para liberar', oninput: e => { justificativas[d.id] = e.target.value; } }); t.value = justificativas[d.id] ?? ''; return t; };
  const decidir = (d, acaoDiv) => acao(() => api('fase3/portaria/' + g.inscricao.id + '/divergencias/' + d.id + '/decidir', 'POST', { acao: acaoDiv, justificativa: (justificativas[d.id] ?? '').trim() || null }),
    acaoDiv === 'impedir' ? 'Entrada impedida: ' + d.nome : 'Liberado com justificativa: ' + d.nome);
  const obs = h('textarea', { id: 'observacao', rows: 2, maxlength: 1000, disabled: ocupado, placeholder: 'Observação (obrigatória se faltar crachá conferido)', oninput: e => { observacao = e.target.value; } });
  obs.value = observacao;
  const mNome = h('input', { id: 'div-nome', placeholder: 'Nome', maxlength: 120, disabled: ocupado, oninput: e => { manual.nome = e.target.value; } }); mNome.value = manual.nome;
  const mDet = h('input', { id: 'div-detalhe', placeholder: 'O que aconteceu (ex.: sem crachá)', maxlength: 500, disabled: ocupado, oninput: e => { manual.detalhe = e.target.value; } }); mDet.value = manual.detalhe;
  return h('div', { style: 'display:grid;gap:16px;align-content:start' },
    h('div', { class: 'card resumo', id: 'contagem' }, h('h2', {}, 'Conferência do grupo'),
      h('div', {}, h('span', {}, 'Crachás conferidos'), h('b', { id: 'conferidos' }, g.conferidos + ' / ' + g.total)),
      g.digitados ? h('div', {}, h('span', {}, 'Por número digitado'), h('b', { id: 'digitados' }, String(g.digitados))) : null,
      g.origem_nao_identificada ? h('div', {}, h('span', {}, 'Origem da leitura não registrada (anterior ao QR autenticado)'), h('b', { id: 'origem-nao-identificada' }, String(g.origem_nao_identificada))) : null,
      h('div', {}, h('span', {}, 'Divergências abertas'), h('b', {}, String(abertas.length))),
      h('div', {}, h('span', {}, 'Substituições aprovadas'), h('b', {}, String(g.substituicoes)))),
    ...g.divergencias.map(d => h('div', { class: 'card', 'data-divergencia': d.id, style: d.situacao === 'aberta' ? 'border:2px solid #c8562b' : '' },
      h('h2', {}, (d.situacao === 'aberta' ? '⚠ ' : '') + 'Divergência · ' + d.nome),
      h('div', { class: 'muted' }, (d.codigo ? d.codigo + ' · ' : '') + d.detalhe + ' · ' + dataHora(d.criado_em)),
      d.situacao === 'aberta' ? h('div', { style: 'display:grid;gap:8px;margin-top:8px' },
        h('div', { class: 'acoes' },
          g.substituicoes && perfil === 'coordenador' ? h('a', { class: 'pill', href: '/fase3/substituicoes?inscricao=' + encodeURIComponent(g.inscricao.id), style: 'color:#1f4d3a;background:#e6efe9' }, 'Ver substituição') : null,
          h('button', { type: 'button', class: 'sec', 'data-impedir': d.id, disabled: ocupado, onclick: () => decidir(d, 'impedir') }, 'Impedir entrada')),
        just(d),
        h('button', { type: 'button', 'data-liberar': d.id, disabled: ocupado, onclick: () => decidir(d, 'liberar') }, 'Liberar com justificativa'))
        : h('div', { style: 'margin-top:6px' }, h('span', { class: 'tag ' + (d.situacao === 'impedida' ? 't-urgente' : 't-ok') }, d.situacao === 'impedida' ? 'entrada impedida' : 'liberado'),
          ' ' + (d.justificativa ?? '') + (d.decidido_por ? ' · ' + d.decidido_por : '')))),
    liberado ? null : h('div', { class: 'card' }, h('h2', {}, 'Registrar divergência'), h('div', { style: 'display:grid;gap:6px' }, mNome, mDet,
      h('button', { type: 'button', class: 'sec', id: 'registrar-div', disabled: ocupado, onclick: () => acao(() => api('fase3/portaria/' + g.inscricao.id + '/divergencia', 'POST', { nome: manual.nome, detalhe: manual.detalhe }), 'Divergência registrada.', () => { manual = { nome: '', detalhe: '' }; }) }, 'Registrar'))),
    liberado
      ? h('div', { class: 'card sucesso', id: 'liberado' }, h('b', {}, '✓ Grupo liberado para o tablado'), h('div', {}, dataHora(g.liberacao.em) + (g.liberacao.por ? ' · ' + g.liberacao.por : '')),
          g.liberacao.resumo.ausentes.length ? h('div', {}, 'Sem conferência: ' + g.liberacao.resumo.ausentes.join(', ')) : null,
          g.liberacao.resumo.digitados?.length ? h('div', {}, 'Conferidos por número digitado: ' + g.liberacao.resumo.digitados.join(', ')) : null, g.liberacao.observacao ? h('div', {}, g.liberacao.observacao) : null)
      : h('div', { class: 'card', style: 'display:grid;gap:8px' }, obs,
          h('button', { type: 'button', class: 'grande', id: 'liberar-grupo', disabled: ocupado || !g.total || abertas.length > 0,
            onclick: () => acao(() => api('fase3/portaria/' + g.inscricao.id + '/liberar', 'POST', { observacao: observacao.trim() || null }), 'Grupo liberado para o tablado.', () => { observacao = ''; }) }, 'Liberar grupo para o tablado'),
          abertas.length ? h('div', { class: 'muted' }, 'Decida as divergências abertas antes de liberar.') : null));
}
