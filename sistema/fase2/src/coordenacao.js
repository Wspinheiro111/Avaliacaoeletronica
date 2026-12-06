// Tela 09 — coordenação geral em tempo real.
// Consolida o estado de todas as apresentações fechadas (fase 1), as revisões (tela 08),
// o cronômetro do tablado e uma classificação ao vivo calculada exclusivamente pelas funções
// da fase 1 (previa + ordenar). Não homologa nem publica resultado (dependência D5).
import { audit, digest, id, now } from '../../fase1/src/fase1-db.js';
import { previa } from '../../fase1/src/apuracao.js';
import { ordenar } from '../../fase1/src/classificacao.js';
import { descontoTempo } from '../../fase1/src/calculo.js';
import { fail, ensure } from './erros.js';
import { exigirEsquema, ordem, colunaSeq } from './esquema.js';
import { QUESITOS, NOME_QUESITO, manifestosDoEvento, manifestoDoEvento, nomesUsuarios } from './contexto.js';
import { configuracaoVigente, divergenciasManifesto, situacaoConfiguracao, CODIGO_SEM_CONFIGURACAO } from './rodeio.js';
import { estadoQuesito } from './revisao.js';

const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const coordenacao = u => { if (u.perfil !== 'coordenador') fail(403, 'Somente coordenação'); };
const OK = new Set(['liberado', 'dispensado']);

// Estado do tablado por apresentação: último ciclo e seus eventos.
function tabladoDoEvento(db, eventoId) {
  const rows = all(db, `SELECT * FROM f2_tablado WHERE evento_id=? ORDER BY apresentacao_id, ciclo, ${ordem(db)}`, eventoId);
  const out = new Map();
  for (const r of rows) {
    const t = out.get(r.apresentacao_id) ?? { ciclo: 0 };
    if (r.ciclo > t.ciclo) Object.assign(t, { ciclo: r.ciclo, inicio: null, fim: null, cancelado: null });
    if (r.acao === 'iniciar') t.inicio = r.em;
    if (r.acao === 'encerrar') t.fim = r.em;
    if (r.acao === 'cancelar') t.cancelado = { em: r.em, justificativa: r.justificativa };
    out.set(r.apresentacao_id, t);
  }
  return out;
}

export function situacaoTablado(t, limiteMin, agoraMs) {
  if (!t || !t.inicio || t.cancelado) return { estado: t?.cancelado ? 'cancelado' : 'aguardando', ciclo: t?.ciclo ?? 0 };
  const fimMs = t.fim ? Date.parse(t.fim) : agoraMs;
  const segundos = Math.max(0, Math.floor((fimMs - Date.parse(t.inicio)) / 1000));
  return {
    estado: t.fim ? 'encerrado' : 'em_curso', ciclo: t.ciclo, inicio: t.inicio, fim: t.fim ?? null, segundos,
    limiteSegundos: limiteMin == null ? null : limiteMin * 60,
    tpo: limiteMin == null ? null : descontoTempo(segundos, limiteMin),
  };
}

function alerta(tipo, gravidade, texto, ref = {}) { return { tipo, gravidade, texto, ...ref }; }

// Dentro de uma mesma leitura (snapshot) a verificação de cada ficha é reaproveitada:
// o mapa e a prévia da fase 1 consultam as mesmas fichas.
const memorizar = verificar => { const c = new Map(); return (ev, id) => { const k = ev + '\u0000' + id; if (!c.has(k)) c.set(k, verificar(ev, id)); return c.get(k); }; };

// Prontidão em etapas separadas (P2-F2-01/02/03). Nenhuma etapa é presumida:
// 1. fichas: todas assinadas, verificadas e compatíveis com o manifesto;
// 2. revisão: todos os quesitos liberados pelo revisor (ou dispensados pela configuração);
// 3. apuração: configuração vigente e sem divergência, TPO apurado pelo cronômetro encerrado e REG registrado;
// 4. prontidão para homologar = 1 + 2 + 3, sem impedimento do evento;
// 5. homologação oficial: sempre indisponível nesta fase (D5).
// Enquanto REG não tiver armazenamento na fase 1, a apuração nunca é concluída e nada fica "pronto".
export function etapasDaApresentacao(quesitos, config, divergencias, tab, impedimento) {
  const estados = Object.values(quesitos).map(x => x.estado).filter(e => e !== 'sem_escala');
  const etapa = (ok, motivo) => ({ ok, motivo: ok ? null : motivo });
  const fichas = etapa(estados.every(e => !['avaliando', 'integridade'].includes(e)), estados.includes('integridade') ? 'há ficha com integridade não confirmada' : 'há fichas não enviadas');
  const revisao = etapa(estados.every(e => OK.has(e)), 'há quesito sem liberação do revisor');
  const configuracao = etapa(!!config && !divergencias.length && !impedimento, impedimento ? 'evento impedido: sem configuração' : !config ? 'evento sem configuração' : 'escala do manifesto difere da configuração');
  const tpo = etapa(tab.estado === 'encerrado' && tab.tpo != null, tab.estado === 'encerrado' ? 'tempo por grupo não configurado' : 'cronômetro não encerrado');
  const reg = etapa(false, 'REG sem registro na fase 1 (dependência)');
  const revisaoConcluida = fichas.ok && revisao.ok;
  const apuracaoConcluida = configuracao.ok && tpo.ok && reg.ok;
  const prontaParaHomologar = revisaoConcluida && apuracaoConcluida && !impedimento;
  const bloqueios = [fichas, revisao, configuracao, tpo, reg].filter(x => !x.ok).map(x => x.motivo);
  return { fichas, revisao, configuracao, tpo, reg, revisaoConcluida, apuracaoConcluida, prontaParaHomologar, homologacaoOficial: false, bloqueios };
}

export function painelCoordenacao(db, u, verificarBase, { agoraMs = Date.now() } = {}) {
  exigirEsquema(db); coordenacao(u);
  const verificar = memorizar(verificarBase);
  const cfgReg = configuracaoVigente(db, u.evento_id), config = cfgReg?.config ?? null;
  const limiteMin = config?.regras.tempoMinutos ?? null;
  const nomes = nomesUsuarios(db, u.evento_id);
  const tablado = tabladoDoEvento(db, u.evento_id);
  const ms = manifestosDoEvento(db, u.evento_id);
  const alertas = [];
  const sitCfg = situacaoConfiguracao(db, u.evento_id);
  const impedimento = sitCfg.estado === 'impedido_sem_configuracao'
    ? { codigo: CODIGO_SEM_CONFIGURACAO, texto: 'Evento sem configuração e com apresentações já fechadas: a configuração não pode mais ser cadastrada e nenhuma apresentação pode ser indicada como pronta. Requer decisão da organização; não há edição retroativa.' }
    : null;
  if (impedimento) alertas.push(alerta('impedimento', 'urgente', impedimento.texto, { codigo: impedimento.codigo }));
  else if (!config) alertas.push(alerta('configuracao', 'urgente', 'Evento sem configuração (tela 16): revisor exigido em todos os quesitos e TPO indisponível'));

  const mapa = [], porQuesito = Object.fromEntries(QUESITOS.map(q => [q, { abertas: 0, aguardandoLiberacao: 0 }]));
  for (const m of ms) {
    if (!m.integro) { alertas.push(alerta('manifesto', 'urgente', 'Manifesto com integridade inválida', { apresentacao_id: m.id })); continue; }
    const quesitos = {};
    for (const q of QUESITOS) {
      const e = estadoQuesito(db, m, q, verificar, config, nomes);
      quesitos[q] = { estado: e.estado, esperadas: e.esperadas, recebidas: e.recebidas, abertas: e.abertas };
      porQuesito[q].abertas += e.abertas;
      if (e.estado === 'pronto') porQuesito[q].aguardandoLiberacao += 1;
      if (e.estado === 'integridade') alertas.push(alerta('integridade', 'urgente', `${NOME_QUESITO[q]} · ${m.grupo}: integridade não confirmada`, { apresentacao_id: m.id, quesito: q }));
      for (const d of e.devolvidas) alertas.push(alerta('devolucao', 'aberto', `${NOME_QUESITO[q]} · ${m.grupo} · ${d.avaliador}: devolvido pelo revisor`, { apresentacao_id: m.id, quesito: q, em: d.em }));
      if (e.estado === 'pronto' && e.ultimoEnvio) alertas.push(alerta('aguarda_revisor', 'em_curso', `${NOME_QUESITO[q]} · ${m.grupo}: aguarda liberação do revisor`, { apresentacao_id: m.id, quesito: q, desde: e.ultimoEnvio, minutos: Math.max(0, Math.floor((agoraMs - Date.parse(e.ultimoEnvio)) / 60000)) }));
    }
    const div = divergenciasManifesto(config, m);
    if (div.length) alertas.push(alerta('divergencia_configuracao', 'urgente', `${m.grupo}: escala do manifesto difere da configuração do evento; prontidão bloqueada`, { apresentacao_id: m.id, divergencias: div }));
    const tab = situacaoTablado(tablado.get(m.id), limiteMin, agoraMs);
    if (tab.estado === 'encerrado' && tab.tpo > 0) alertas.push(alerta('tpo', 'ok', `${m.grupo}: TPO −${tab.tpo.toFixed(3).replace('.', ',')} pelo cronômetro`, { apresentacao_id: m.id, em: tab.fim }));
    const etapas = etapasDaApresentacao(quesitos, config, div, tab, impedimento);
    mapa.push({ apresentacao_id: m.id, manifesto_hash: m.hash, grupo: m.grupo, cidade: m.grupo_cidade, regiao: m.grupo_regiao, etapa: m.etapa, categoria: m.categoria, quesitos, tablado: tab,
      etapas, revisaoConcluida: etapas.revisaoConcluida, apuracaoConcluida: etapas.apuracaoConcluida, prontaParaHomologar: etapas.prontaParaHomologar, bloqueios: etapas.bloqueios, divergencias: div });
  }

  // Classificação ao vivo por etapa e categoria, somente com funções da fase 1.
  const classificacao = [];
  for (const chave of [...new Set(mapa.map(x => x.etapa + '\u0000' + x.categoria))]) {
    const [etapa, categoria] = chave.split('\u0000');
    const linhas = mapa.filter(x => x.etapa === etapa && x.categoria === categoria);
    const resultados = [], aguardando = [];
    for (const x of linhas) {
      const tpo = x.etapas.tpo.ok ? x.tablado.tpo : 0; // não apurado: 0 apenas para ordenar a demonstração, sinalizado em tpoApurado
      const just = x.etapas.tpo.ok ? `TPO pelo cronômetro (${x.tablado.segundos}s, limite ${limiteMin} min); REG não registrado` : 'TPO não apurado (cronômetro não encerrado ou tempo não configurado); REG não registrado';
      let v;
      try { v = previa(db, u, x.apresentacao_id, { tpo, reg: 0, justificativa: just }, escalaId => verificar(u.evento_id, escalaId)); }
      catch (e) { aguardando.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, motivo: e.message }); continue; }
      if (!v.completa) { aguardando.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, motivo: `${v.verificadas}/${v.esperadas} fichas verificadas` }); continue; }
      const tpoApurado = x.etapas.tpo.ok;
      resultados.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, cidade: x.cidade, resultado: v.resultado, descontos: { ind: v.descontos.ind, tpo, reg: 0 },
        carater: 'demonstrativo', situacao: x.revisaoConcluida ? 'revisada' : 'em_revisao', tpoApurado, regRegistrado: false, bloqueios: x.bloqueios });
    }
    let ranking = [];
    try { ranking = resultados.length ? ordenar(resultados) : []; }
    catch (e) { alertas.push(alerta('classificacao', 'urgente', `${etapa} · ${categoria}: ${e.message}`)); }
    classificacao.push({ etapa, categoria, ranking, aguardando, carater: 'demonstrativo', aviso: 'Classificação demonstrativa, não oficial: prévia da fase 1; REG não registrado (0); TPO pendente conta como 0 até o cronômetro ser encerrado; homologação indisponível.' });
  }

  const emCurso = mapa.find(x => x.tablado.estado === 'em_curso');
  const avaliadores = all(db, "SELECT u.id, EXISTS(SELECT 1 FROM sessao s WHERE s.usuario_id=u.id AND s.expira>?) ativa FROM usuario u WHERE u.evento_id=? AND u.perfil='avaliador'", agoraMs, u.evento_id);
  const revisores = QUESITOS.map(q => ({
    quesito: q, nome: NOME_QUESITO[q], revisorLigado: config ? config.quesitos[q].revisor : true,
    revisores: all(db, "SELECT nome FROM usuario WHERE evento_id=? AND perfil='revisor' AND quesito=? ORDER BY nome", u.evento_id, q).map(x => x.nome),
    ...porQuesito[q],
  }));
  for (const r of revisores) if (r.revisorLigado && !r.revisores.length && mapa.some(x => x.quesitos[r.quesito].esperadas)) alertas.push(alerta('revisor_ausente', 'urgente', `${r.nome}: revisor ligado, mas nenhuma conta de revisor no evento`, { quesito: r.quesito }));

  const numeros = {
    apresentacoes: mapa.length,
    dancaram: mapa.filter(x => x.tablado.estado === 'encerrado').length,
    revisaoConcluida: mapa.filter(x => x.revisaoConcluida).length,
    prontasParaHomologar: mapa.filter(x => x.prontaParaHomologar).length,
    pendenciasRevisao: revisores.reduce((s, r) => s + r.abertas, 0),
    avaliadoresComSessao: avaliadores.filter(x => x.ativa).length, avaliadores: avaliadores.length,
    gruposPrevistos: config ? config.modalidades.reduce((s, m) => s + m.gruposPrevistos, 0) : null,
  };
  const ordemAlerta = { urgente: 0, aberto: 1, em_curso: 2, ok: 3 };
  alertas.sort((a, b) => ordemAlerta[a.gravidade] - ordemAlerta[b.gravidade]);
  const corpo = {
    evento_id: u.evento_id, impedimento, configuracao: cfgReg ? { versao: cfgReg.versao, hash: cfgReg.hash, tipo: config.tipo, tempoMinutos: limiteMin } : null,
    numeros, mapa, classificacao, tablado: emCurso ? { apresentacao_id: emCurso.apresentacao_id, grupo: emCurso.grupo, ...emCurso.tablado } : null,
    proximo: { disponivel: false, motivo: 'Ordem de apresentação é da fase 3 (telas 11 e 19)' },
    alertas, revisores,
    homologacao: { disponivel: false, revisadas: numeros.revisaoConcluida, prontas: numeros.prontasParaHomologar, total: numeros.apresentacoes, motivo: 'Homologação oficial depende do fluxo autorizado da fase 1 (D5). Prontidão exige revisão concluída, TPO apurado, REG registrado e configuração conferida; REG ainda não tem registro na fase 1.' },
  };
  // Versão para o fluxo ao vivo: muda quando o conteúdo muda (com grupo no tablado, a cada segundo do cronômetro).
  return { ...corpo, versao: digest(JSON.stringify(corpo)), servidorEm: new Date(agoraMs).toISOString() };
}

// Cronômetro do tablado. Chamar dentro de transaction() da fase 1. Horário do servidor local.
export function acaoTablado(db, u, apresentacaoId, b) {
  exigirEsquema(db); coordenacao(u);
  const m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(b && ['iniciar', 'encerrar', 'cancelar'].includes(b.acao), 400, 'Ação de tablado inválida');
  const t = tabladoDoEvento(db, u.evento_id), atual = t.get(m.id);
  const emCurso = [...t.entries()].find(([, x]) => x.inicio && !x.fim && !x.cancelado);
  let ciclo, justificativa = null;
  if (b.acao === 'iniciar') {
    if (emCurso) fail(409, emCurso[0] === m.id ? 'Apresentação já está no tablado' : 'Há outro grupo no tablado; encerre ou cancele antes');
    if (!atual) ciclo = 1;
    else if (atual.cancelado) ciclo = atual.ciclo + 1;
    else fail(409, atual.fim ? 'Apresentação já encerrada' : 'Apresentação já iniciada');
  } else {
    if (!emCurso || emCurso[0] !== m.id) fail(409, 'Apresentação não está no tablado');
    ciclo = atual.ciclo;
    if (b.acao === 'cancelar') { ensure(typeof b.justificativa === 'string' && b.justificativa.trim() && b.justificativa.length <= 1000, 400, 'Justifique o cancelamento'); justificativa = b.justificativa.trim(); }
  }
  const reg = { id: id(), em: now() };
  db.prepare('INSERT INTO f2_tablado VALUES(?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, ciclo, b.acao, justificativa, u.id, reg.em);
  audit(db, u, 'f2_tablado_' + b.acao, m.id, null, { ciclo, justificativa, em: reg.em });
  return { ...reg, ciclo, acao: b.acao };
}
