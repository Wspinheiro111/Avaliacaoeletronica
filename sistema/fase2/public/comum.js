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
  final: 'final', parcial: 'parcial',
};
export const tag = estado => h('span', { class: 'tag t-' + estado }, ROTULO[estado] ?? estado);

const CHAVE = 'w9-fase2-sessao';
export const sessao = () => { try { return JSON.parse(sessionStorage.getItem(CHAVE)); } catch { return null; } };
export const sair = () => { sessionStorage.removeItem(CHAVE); location.reload(); };

export async function api(caminho, metodo = 'GET', corpo) {
  const s = sessao();
  const r = await fetch('/api/' + caminho, { method: metodo, headers: { ...(s ? { Authorization: 'Bearer ' + s.token } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  const dados = await r.json().catch(() => ({}));
  if (r.status === 401 && caminho !== 'login') { sessionStorage.removeItem(CHAVE); }
  if (!r.ok) throw Object.assign(new Error(dados.erro || dados.error || 'Falha ' + r.status), { status: r.status });
  return dados;
}

// Login pela rota da fase 1 (/api/login). Perfis aceitos variam por tela.
export function exigirLogin(perfis, iniciar) {
  const s = sessao();
  if (s && perfis.includes(s.perfil)) return iniciar(s);
  const caixa = h('div', { id: 'login', class: 'card' });
  const msg = h('div', { class: 'erro oculto' });
  const form = h('form', {},
    h('h2', {}, 'Entrar'),
    h('label', {}, 'Evento', h('input', { name: 'evento', required: true, autocomplete: 'off' })),
    h('label', {}, 'Login', h('input', { name: 'login', required: true, autocomplete: 'username' })),
    h('label', {}, 'PIN (6 dígitos)', h('input', { name: 'pin', required: true, inputmode: 'numeric', pattern: '\\d{6}', autocomplete: 'current-password', type: 'password' })),
    msg, h('button', { type: 'submit' }, 'Entrar'));
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = new FormData(form);
    try {
      const r = await api('login', 'POST', { evento: f.get('evento').trim(), login: f.get('login').trim(), pin: f.get('pin') });
      if (!perfis.includes(r.perfil)) throw new Error('Perfil sem acesso a esta tela');
      sessionStorage.setItem(CHAVE, JSON.stringify({ token: r.token, perfil: r.perfil, nome: r.nome, evento: f.get('evento').trim() }));
      location.reload();
    } catch (e) { limpar(msg, e.message); msg.classList.remove('oculto'); }
  });
  caixa.append(form);
  limpar(document.querySelector('main'), caixa);
}

export function mostrarErro(alvo, e) { limpar(alvo, h('div', { class: 'erro' }, e.message || String(e))); }
