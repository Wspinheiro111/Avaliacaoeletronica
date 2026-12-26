// Menu único da coordenação: as mesmas etapas, na ordem do evento, em todas as telas (tela inicial, fases 2 e 3).
// A sessão da coordenação fica nesta aba (sessionStorage), como as telas da fase 2 já faziam: entrar uma vez vale para todas.
export const CHAVE_SESSAO = 'w9-fase2-sessao';
const CHAVE_FASE3 = 'w9-menu-inscricoes';
export const ETAPAS = [
  { titulo: 'Antes do evento', itens: [
    { nome: 'Evento', href: '/fase2/rodeio', texto: 'Tempo de dança, quesitos e número de avaliadores.' },
    { nome: 'Inscrições', href: '/fase3/inscricoes', texto: 'Conferir, cobrar pendências, confirmar pagamento e aprovar.' },
    { nome: 'Documentos', href: '/fase3/documentos', texto: 'Cartão tradicionalista de cada dançarino.' },
    { nome: 'Substituições', href: '/fase3/substituicoes', texto: 'Pedidos de troca de dançarino.' },
    { nome: 'Ordem', href: '/fase3/ordem', texto: 'Sorteio ou ordem oficial, com telão e ata.' },
    { nome: 'Escala', href: '/#escala', texto: 'As três danças de cada grupo e quem avalia.' },
  ] },
  { titulo: 'No dia', itens: [
    { nome: 'Portaria', href: '/fase3/portaria', texto: 'Conferência dos crachás na entrada.' },
    { nome: 'Ao vivo', href: '/fase2/coordenacao', texto: 'Cronômetro do tablado, andamento das fichas e classificação.' },
    { nome: 'Revisão', href: '/fase2/revisor', texto: 'Conferir as fichas de cada quesito.' },
    { nome: 'Reabrir ficha', href: '/fase2/reabertura', texto: 'Devolver uma ficha ao avaliador, com motivo.' },
  ] },
  { titulo: 'Depois', itens: [
    { nome: 'Resultado', href: '/#resultado', texto: 'Notas por grupo, classificação e impressão.' },
  ] },
];
const el = (tag, atributos, ...filhos) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(atributos)) if (v != null) n.setAttribute(k, v); n.append(...filhos); return n; };

// As telas de inscrição só entram no menu quando existem neste servidor. A resposta fica guardada nesta aba.
async function temInscricoes() {
  try {
    const guardado = sessionStorage.getItem(CHAVE_FASE3);
    if (guardado) return guardado === 'sim';
    const r = await fetch('/fase3/inscricoes', { cache: 'no-store' }), tem = r.ok;
    if (r.ok || r.status < 500) sessionStorage.setItem(CHAVE_FASE3, tem ? 'sim' : 'nao');
    return tem;
  } catch { return true; }
}
export async function etapasDisponiveis() {
  const tem = await temInscricoes();
  return ETAPAS.map(e => ({ ...e, itens: e.itens.filter(i => tem || !i.href.startsWith('/fase3/')) }));
}
const aqui = href => { const u = new URL(href, location.origin); return u.pathname === location.pathname && u.hash === location.hash; };
export function marcarAqui(nav) { for (const a of nav.querySelectorAll('a')) aqui(a.getAttribute('href')) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); }

export async function criarMenu() {
  const etapas = await etapasDisponiveis();
  const nav = el('nav', { id: 'menu', class: 'nao-imprimir', 'aria-label': 'Etapas do evento' }, el('a', { href: '/' }, 'Início'),
    ...etapas.map(e => el('div', { role: 'group', 'aria-label': e.titulo }, el('span', { 'aria-hidden': 'true' }, e.titulo), ...e.itens.map(i => el('a', { href: i.href }, i.nome)))),
    el('b', {}, 'Demonstração'));
  marcarAqui(nav);
  return nav;
}
// Tela inicial da coordenação: as mesmas etapas, com uma linha sobre cada uma.
export async function criarInicio() {
  return (await etapasDisponiveis()).map(e => el('section', { class: 'etapa' }, el('h2', {}, e.titulo),
    el('div', { class: 'cartoes' }, ...e.itens.map(i => el('a', { href: i.href }, el('b', {}, i.nome), el('span', {}, i.texto))))));
}
