// Utilitários compartilhados das telas da fase 2. Sem dependências externas.
// Todo texto vindo do servidor entra como nó de texto, nunca como marcação.
export const $ = s => document.querySelector(s);
export function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const f of filhos.flat()) if (f != null && f !== false) el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return el;
}
export const limpar = (el, ...filhos) => { el.replaceChildren(...filhos.flat().filter(x => x != null && x !== false)); return el; };
export const n3 = v => v == null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const sinal3 = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + n3(Math.abs(v));
export const hora = iso => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
export const mmss = s => s == null ? '—' : `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
export const ROTULO = {
  liberado: 'liberado', dispensado: 'liberado (sem revisor)', pronto: 'pronto p/ liberar', pendencias: 'pendência', devolvido: 'devolvido',
  avaliando: 'avaliando', integridade: 'integridade', sem_escala: '—', verificado: 'enviado', rascunho: 'rascunho', nao_iniciada: 'não iniciada',
  invalido: 'inválida', legado_sem_snapshot: 'legado', urgente: 'urgente', conferir: 'conferir', aberto: 'aberto', em_curso: 'em curso', ok: 'ok',
  reaberta: 'reaberta · aguarda reassinatura', em_revisao: 'em revisão', revisada: 'revisão concluída', demonstrativo: 'demonstrativa · não oficial', incompativel: 'incompatível', tpo_pendente: 'a decidir',
};
export const tag = estado => h('span', { class: 'tag t-' + estado }, ROTULO[estado] ?? estado);

const CHAVE = 'w9-fase2-sessao';
export const sessao = () => { try { return JSON.parse(sessionStorage.getItem(CHAVE)); } catch { return null; } };

// Atualizações periódicas e requisições em andamento da tela. Ao perder a sessão, tudo para.
// "epoca" muda quando a sessão é perdida: qualquer resposta de uma requisição iniciada antes é descartada.
const timers = new Set(), controles = new Set();
let perfisDaTela = [], sessaoPerdida = false, epoca = 0;
export function repetir(fn, ms) { const t = setInterval(fn, ms); timers.add(t); return t; }
export function controle() { const c = new AbortController(); controles.add(c); return c; }
export const liberarControle = c => controles.delete(c);
const pararTudo = () => { for (const t of timers) clearInterval(t); timers.clear(); for (const c of controles) c.abort(); controles.clear(); };
// Diagnóstico para teste: quantos controles e timers continuam vivos (não deve crescer com reconexões).
globalThis.w9Diag = () => ({ controles: controles.size, timers: timers.size, sessaoPerdida, epoca });

const erroSessao = () => Object.assign(new Error('Sessão encerrada'), { status: 401, descartada: true });

// Perda de autorização (401/403, sessão revogada ou logout): para a atualização, remove da tela
// tudo o que veio do servidor (notas, pareceres, nomes) e exige novo login (P2-F2-08).
// neutro: motivo informativo (logout voluntário), não é erro.
export function perderSessao(motivo = 'Sessão encerrada', { neutro = false } = {}) {
  if (sessaoPerdida) return;
  sessaoPerdida = true; epoca++;
  sessionStorage.removeItem(CHAVE);
  pararTudo();
  document.querySelector('#menu')?.remove();
  for (const sel of ['#conteudo', 'main']) { const el = document.querySelector(sel); if (el) el.replaceChildren(); }
  for (const sel of ['#usuario', '#titulo', '#subtitulo']) { const el = document.querySelector(sel); if (el) el.textContent = ''; }
  const con = document.querySelector('#conexao'); if (con) con.textContent = '● ' + motivo;
  document.dispatchEvent(new CustomEvent('w9-sessao-perdida', { detail: motivo }));
  mostrarLogin(perfisDaTela, neutro ? null : motivo);
}

// Revogação remota: tem prazo e interpreta a resposta HTTP. Nunca é presumida (P2-F2-07).
//   confirmada      HTTP 2xx: o servidor revogou a sessão
//   ja_invalida     HTTP 401: o servidor já não reconhecia a sessão (revogada antes ou expirada)
//   nao_confirmada  qualquer outra resposta, falha de rede ou prazo estourado: a sessão pode continuar válida
export const PRAZO_REVOGACAO_MS = 5000;
export async function revogarNoServidor(token, prazoMs = PRAZO_REVOGACAO_MS) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), prazoMs);
  try {
    const r = await fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: c.signal });
    if (r.ok) return { estado: 'confirmada' };
    if (r.status === 401) return { estado: 'ja_invalida' };
    return { estado: 'nao_confirmada', motivo: 'o servidor respondeu HTTP ' + r.status };
  } catch (e) {
    return { estado: 'nao_confirmada', motivo: e.name === 'AbortError' ? 'sem resposta em ' + Math.round(prazoMs / 1000) + ' s' : 'sem comunicação com o servidor' };
  } finally { clearTimeout(t); }
}

// Logout: a tela e os dados locais saem NA HORA; a revogação remota vem depois e o resultado é mostrado
// com exatidão (confirmada, já inválida ou não confirmada, com opção de tentar de novo).
export async function sair() {
  const s = sessao();
  perderSessao('Sessão encerrada neste aparelho', { neutro: true });
  if (!s?.token) return { estado: 'sem_sessao' };
  return concluirRevogacao(s.token);
}
async function concluirRevogacao(token) {
  const area = document.querySelector('#login-aviso');
  if (area) limpar(area, h('div', { class: 'aviso' }, 'Sessão encerrada neste aparelho. Revogando no servidor…'));
  const r = await revogarNoServidor(token);
  const alvo = document.querySelector('#login-aviso');
  if (alvo) limpar(alvo, r.estado === 'confirmada' ? h('div', { class: 'aviso' }, 'Sessão encerrada neste aparelho e revogada no servidor.')
    : r.estado === 'ja_invalida' ? h('div', { class: 'aviso' }, 'Sessão encerrada neste aparelho. O servidor já não a reconhecia.')
    : h('div', { class: 'erro' }, `Sessão encerrada neste aparelho, mas a revogação no servidor NÃO foi confirmada (${r.motivo}). A sessão pode continuar válida até expirar; avise a coordenação.`,
        h('div', {}, h('button', { type: 'button', class: 'sec', id: 'revogar-de-novo', onclick: () => concluirRevogacao(token) }, 'Tentar revogar de novo'))));
  return r;
}

export async function api(caminho, metodo = 'GET', corpo, { sinal } = {}) {
  const login = caminho === 'login';
  if (!login && sessaoPerdida) throw erroSessao();
  const s = sessao();
  if (!s && !login) { perderSessao('Login necessário'); throw erroSessao(); }
  const minha = epoca, c = controle();
  if (sinal) { if (sinal.aborted) c.abort(); else sinal.addEventListener('abort', () => c.abort(), { once: true }); }
  try {
    const r = await fetch('/api/' + caminho, { method: metodo, signal: c.signal, headers: { ...(s && !login ? { Authorization: 'Bearer ' + s.token } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    // O sistema sempre responde JSON. Resposta de erro sem JSON é do proxy, com o sistema reiniciando (o Traefik usa 404, 502, 503 ou 504).
    const lido = await r.json().catch(() => null), dados = lido ?? {};
    // Resposta de uma requisição iniciada antes de a sessão acabar: nunca chega a quem pediu.
    if (!login && (minha !== epoca || sessaoPerdida)) throw erroSessao();
    if ((r.status === 401 || r.status === 403) && !login) { perderSessao(r.status === 401 ? 'Sessão inválida ou revogada' : 'Sem autorização'); throw Object.assign(new Error(dados.erro || dados.error || 'Sem autorização'), { status: r.status, codigo: dados.codigo }); }
    if (!r.ok) throw Object.assign(new Error(dados.erro || dados.error || (lido === null || [502, 503, 504].includes(r.status) ? 'Servidor indisponível no momento. Aguarde alguns segundos e tente de novo.' : 'Falha ' + r.status)), { status: r.status, codigo: dados.codigo });
    return dados;
  } catch (e) {
    // Falha de rede/cancelamento causada pelo fim da sessão: quem pediu recebe "sessão encerrada", nunca um erro que sobrescreva o login.
    if (!login && !e.status && (minha !== epoca || sessaoPerdida)) throw erroSessao();
    throw e;
  } finally { liberarControle(c); }
}

// Confirma de tempos em tempos que a sessão ainda vale (telas sem fluxo próprio). 401/403 limpa a tela.
export function vigiarSessao(ms = 15000) { return repetir(() => { api('fase2/configuracao').catch(() => {}); }, ms); }

// Login pela rota da fase 1 (/api/login). Perfis aceitos variam por tela.
export function exigirLogin(perfis, iniciar) {
  perfisDaTela = perfis;
  const s = sessao();
  if (s && perfis.includes(s.perfil)) { if (s.perfil === 'coordenador') montarMenu(); return iniciar(s); }
  mostrarLogin(perfis);
}

// Menu único da coordenação no topo da tela. O telão fica sem menu: é o que o público vê.
function montarMenu() {
  if (globalThis.location?.pathname.includes('telao')) return;
  const minha = epoca;
  import('./menu.js').then(m => m.criarMenu()).then(nav => { if (minha === epoca && !sessaoPerdida) document.querySelector('header')?.after(nav); }).catch(() => {});
}

function mostrarLogin(perfis, aviso) {
  const caixa = h('div', { id: 'login', class: 'card' });
  const msg = h('div', { class: aviso ? 'erro' : 'erro oculto' }, aviso ?? '');
  const detalhe = h('div', { id: 'login-aviso' });
  const form = h('form', {},
    h('h2', {}, 'Entrar'), detalhe,
    h('label', {}, 'Evento', h('input', { name: 'evento', required: true, autocomplete: 'off' })),
    h('label', {}, 'Login', h('input', { name: 'login', required: true, autocomplete: 'username' })),
    h('label', {}, 'PIN (6 dígitos)', h('input', { name: 'pin', required: true, inputmode: 'numeric', pattern: '\\d{6}', autocomplete: 'current-password', type: 'password' })),
    msg, h('button', { type: 'submit' }, 'Entrar'));
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(form);
    try {
      const r = await api('login', 'POST', { evento: f.get('evento').trim(), login: f.get('login').trim(), pin: f.get('pin') });
      if (!perfis.includes(r.perfil)) {
        await fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + r.token } }).catch(() => {});
        throw new Error('Perfil sem acesso a esta tela');
      }
      sessionStorage.setItem(CHAVE, JSON.stringify({ token: r.token, perfil: r.perfil, nome: r.nome, evento: f.get('evento').trim(), escopo: r.localScope ?? null }));
      location.reload();
    } catch (e) { limpar(msg, e.message); msg.classList.remove('oculto'); }
  });
  caixa.append(form);
  limpar(document.querySelector('main'), caixa);
}

export function mostrarErro(alvo, e) { if (sessaoPerdida || e?.descartada) return; limpar(alvo, h('div', { class: 'erro' }, e.message || String(e))); }
