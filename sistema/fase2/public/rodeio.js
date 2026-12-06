// Tela 16 — configurar evento (modo rodeio). A configuração é versionada e trava ao fechar a primeira apresentação.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro } from './comum.js';

const Q = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
const NOME = { correcao: 'Correção coreográfica', interpretacao: 'Interpretação artística', harmonia: 'Harmonia de conjunto', musica: 'Grupo musical', indumentaria: 'Indumentária', entrada: 'Coreografia de entrada', saida: 'Coreografia de saída' };
let dados = null, ultimoAviso = null; // aviso de gravação sobrevive ao redesenho que segue o salvar
$('#sair').addEventListener('click', sair);
exigirLogin(['coordenador'], s => { $('#usuario').textContent = s.nome; carregar(); });

async function carregar() {
  try { dados = await api('fase2/configuracao'); $('#conexao').textContent = '● carregado'; desenhar(); }
  catch (e) { if (e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}

// Ponto de partida quando não há versão: mínimos permitidos, revisor ligado. Tempo fica vazio até ser informado.
const inicial = () => ({ esquema: 1, tipo: 'rodeio', modalidades: [{ id: 'dancas_tradicionais', categorias: ['adulta'], gruposPrevistos: 0 }],
  quesitos: Object.fromEntries(Q.map(q => [q, { avaliadores: dados.limites[q][0], revisor: true, limiteDesvio: null }])),
  regras: { tempoMinutos: null, notasCegas: true, telao: false, recurso: false, sorteioDancas: 'livre' } });

function desenhar() {
  const c = structuredClone(dados.config ?? inicial()), impedido = dados.situacao?.estado === 'impedido_sem_configuracao', travada = dados.travada, main = $('#conteudo');
  const dis = travada ? { disabled: true } : {};
  const msg = h('div', {}, ultimoAviso ? h('div', { class: 'aviso' }, ultimoAviso) : null);
  ultimoAviso = null;
  const tipo = h('select', { ...dis, onchange: e => { c.tipo = e.target.value; } }, ['rodeio', 'enart'].map(t => h('option', { value: t, selected: c.tipo === t }, t === 'rodeio' ? 'Rodeio' : 'ENART')));
  const modalidades = h('table', {}, h('tr', {}, h('th', {}, 'Modalidade'), h('th', {}, 'Categorias'), h('th', {}, 'Grupos previstos')),
    Object.entries(dados.modalidades).map(([id, m]) => {
      const atual = c.modalidades.find(x => x.id === id);
      // Modalidade sem planilha no motor aparece, mas não pode ser marcada (P3-F2-14).
      const liga = h('input', { type: 'checkbox', checked: !!atual, ...dis, ...(m.suportadaPeloMotor ? {} : { disabled: true, title: 'Sem planilha no motor da fase 1' }), onchange: e => { if (e.target.checked) c.modalidades.push({ id, categorias: ['adulta'], gruposPrevistos: 0 }); else c.modalidades = c.modalidades.filter(x => x.id !== id); desenharComo(c); } });
      return h('tr', {}, h('td', {}, h('label', { class: 'linha' }, liga, m.nome, m.suportadaPeloMotor ? '' : h('span', { class: 'muted' }, ' (sem planilha no motor)'))),
        h('td', {}, atual ? dados.categorias.map(cat => h('label', { class: 'linha', style: 'display:inline-flex;margin-right:8px' }, h('input', { type: 'checkbox', checked: atual.categorias.includes(cat), ...dis, onchange: e => { atual.categorias = e.target.checked ? [...atual.categorias, cat] : atual.categorias.filter(x => x !== cat); } }), cat)) : '—'),
        h('td', {}, atual ? h('input', { type: 'number', min: 0, max: 500, value: atual.gruposPrevistos, ...dis, style: 'width:90px', onchange: e => { atual.gruposPrevistos = Number(e.target.value); } }) : '—'));
    }));
  const quesitos = h('table', {}, h('tr', {}, h('th', {}, 'Quesito'), h('th', {}, 'Avaliadores'), h('th', {}, 'Descarte maior/menor'), h('th', {}, 'Revisor'), h('th', {}, 'Limite de desvio')),
    Q.map(q => { const x = c.quesitos[q], [min, max] = dados.limites[q]; const desc = h('td', {}, ['entrada', 'saida', 'indumentaria'].includes(q) ? '—' : x.avaliadores > 3 ? 'liga sozinho' : '—');
      return h('tr', {}, h('td', {}, NOME[q]),
        h('td', {}, h('input', { type: 'number', min, max, value: x.avaliadores, ...dis, style: 'width:70px', onchange: e => { x.avaliadores = Number(e.target.value); desc.textContent = ['entrada', 'saida', 'indumentaria'].includes(q) ? '—' : x.avaliadores > 3 ? 'liga sozinho' : '—'; } }), h('span', { class: 'muted' }, ` ${min}–${max}`)),
        desc,
        h('td', {}, h('label', { class: 'linha' }, h('input', { type: 'checkbox', checked: x.revisor, ...dis, onchange: e => { x.revisor = e.target.checked; } }), 'ligado')),
        h('td', {}, h('input', { type: 'number', step: '0.001', min: 0.001, placeholder: 'sem limite', value: x.limiteDesvio ?? '', ...dis, style: 'width:110px', onchange: e => { x.limiteDesvio = e.target.value === '' ? null : Number(e.target.value); } }))); }));
  const r = c.regras;
  const regras = h('div', { style: 'display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))' },
    h('label', {}, 'Sorteio das danças', h('select', { ...dis, onchange: e => { r.sorteioDancas = e.target.value; } }, [['livre', 'livre (todos os blocos)'], ['por_bloco', 'por bloco'], ['importado', 'importado (ENART/MTG)']].map(([v, t]) => h('option', { value: v, selected: r.sorteioDancas === v }, t)))),
    h('label', {}, 'Tempo por grupo (min)', h('input', { type: 'number', min: 5, max: 60, value: r.tempoMinutos ?? '', ...dis, onchange: e => { r.tempoMinutos = e.target.value === '' ? null : Number(e.target.value); } })),
    h('label', {}, 'Desconto de tempo', h('input', { value: '−1,00 por min ou fração', disabled: true })),
    h('label', {}, 'Notas cegas', h('input', { value: 'ligado (garantido pela fase 1)', disabled: true })),
    h('label', { class: 'linha' }, h('input', { type: 'checkbox', checked: r.telao, ...dis, onchange: e => { r.telao = e.target.checked; } }), 'Telão (fase 4)'),
    h('label', { class: 'linha' }, h('input', { type: 'checkbox', checked: r.recurso, ...dis, onchange: e => { r.recurso = e.target.checked; } }), 'Recurso da entidade (fase 4)'));
  const salvar = h('button', { type: 'button', ...dis, onclick: async () => {
    try { const x = await api('fase2/configuracao', 'PUT', { versao: dados.versao, config: c }); ultimoAviso = x.repeticao ? 'Sem alterações.' : `Versão ${x.versao} salva.`; await carregar(); }
    catch (e) { limpar(msg, h('div', { class: 'erro' }, e.message)); } } }, dados.versao ? 'Salvar nova versão →' : impedido ? 'Cadastro bloqueado' : 'Criar configuração →');
  const duplicar = h('div', { class: 'linha' });
  if (!travada) api('fase2/configuracao/eventos').then(evs => { if (!evs.length) return limpar(duplicar, h('span', { class: 'muted' }, 'Nenhum outro evento da organização com configuração para duplicar.'));
    const sel = h('select', {}, evs.map(e => h('option', { value: e.id }, `${e.nome} · ${e.cidade} (v${e.versao})`)));
    limpar(duplicar, sel, h('button', { type: 'button', class: 'sec', onclick: async () => { try { await api('fase2/configuracao/duplicar', 'POST', { origem_evento_id: sel.value, versao: dados.versao }); await carregar(); } catch (e) { limpar(msg, h('div', { class: 'erro' }, e.message)); } } }, 'Duplicar configuração'));
  }).catch(() => {});
  const capacidades = dados.capacidades ? h('div', { class: 'card' }, h('h2', {}, 'O que cada opção faz hoje'), h('table', {}, dados.capacidades.map(x => h('tr', {}, h('td', {}, x.opcao), h('td', {}, x.efeito), h('td', {}, x.ativo ? '✓' : h('span', { class: 'muted' }, 'registrado')))))) : null;
  limpar(main,
    dados.situacao?.estado === 'impedido_sem_configuracao'
      ? h('div', { class: 'erro', id: 'impedimento' }, 'Evento impedido: ' + dados.situacao.motivo)
      : travada ? h('div', { class: 'aviso' }, 'Configuração travada: o evento já tem apresentações fechadas. Novas versões não são aceitas.') : null,
    h('div', { class: 'card' }, h('div', { class: 'linha' }, h('h2', {}, `Organização do evento · ${dados.evento_id}`), h('div', { class: 'grow' }), h('span', { class: 'muted' }, dados.versao ? `versão ${dados.versao}` : 'sem configuração')), h('label', {}, 'Tipo', tipo), modalidades),
    h('div', { class: 'card' }, h('h2', {}, 'Quesitos'), quesitos, h('div', { class: 'muted' }, 'Com mais de 3 avaliadores no quesito, o descarte da maior e da menor nota liga sozinho (regra do motor). Limites de avaliadores seguem o manifesto da fase 1.')),
    h('div', { class: 'card' }, h('h2', {}, 'Regras do evento'), regras),
    h('div', { class: 'card' }, h('h2', {}, 'Servidor local'), h('div', { class: 'muted' }, 'Situação dos tablets e da cópia na nuvem depende da sincronização da fase 1 (PR #3) e não é exibida nesta fase.')),
    capacidades,
    h('div', { class: 'card' }, msg, h('div', { class: 'linha' }, salvar, h('div', { class: 'grow' }), duplicar)));
}
function desenharComo(c) { dados = { ...dados, config: c }; desenhar(); }
