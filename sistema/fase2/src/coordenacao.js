// Tela 09 — coordenação geral em tempo real.
// Consolida o estado de todas as apresentações fechadas (fase 1), as revisões (tela 08),
// o cronômetro do tablado e uma classificação ao vivo calculada exclusivamente pelas funções
// da fase 1 (previa + ordenar). Não homologa nem publica resultado (dependência D5).
// Regra do Will (22/12/2026): "o sistema nunca deve retirar pontos, apenas sugerir". O cronômetro só SUGERE o TPO;
// ele entra na classificação apenas quando a coordenação confirma (decidirTpo). Sem decisão, nenhum ponto sai.
import { audit, digest, id, now } from '../../fase1/src/fase1-db.js';
import { previa } from '../../fase1/src/apuracao.js';
import { ordenar } from '../../fase1/src/classificacao.js';
import { descontoTempo } from '../../fase1/src/calculo.js';
import { fail, ensure } from './erros.js';
import { exigirEsquema, ordem, colunaSeq } from './esquema.js';
import { QUESITOS, NOME_QUESITO, manifestosDoEvento, manifestoDoEvento, nomesUsuarios } from './contexto.js';
import { configuracaoVigente, divergenciasManifesto, situacaoConfiguracao, CODIGO_SEM_CONFIGURACAO } from './rodeio.js';
import { estadoQuesito } from './revisao.js';
import { limiteDaApresentacao, tempoEspecialMinutos } from './tempo.js';

const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const coordenacao = u => { if (u.perfil !== 'coordenador') fail(403, 'Somente coordenação'); };
const OK = new Set(['liberado', 'dispensado']);

// Estado do tablado por apresentação: último ciclo e seus eventos.
function tabladoDoEvento(db, eventoId) {
  const rows = all(db, `SELECT * FROM f2_tablado WHERE evento_id=? ORDER BY apresentacao_id, ciclo, ${ordem(db)}`, eventoId);
  const out = new Map();
  for (const r of rows) {
    const t = out.get(r.apresentacao_id) ?? { ciclo: 0 };
    if (r.ciclo > t.ciclo) Object.assign(t, { ciclo: r.ciclo, inicio: null, fim: null, cancelado: null, encerramento: null, correcao: null, ressalva: null });
    if (r.acao === 'iniciar') Object.assign(t, { inicio: r.em, correcao: r.justificativa }); // só um ciclo aberto por correção tem motivo no início
    // Encerramento de correção repete o motivo do início; texto diferente é a ressalva que o próprio servidor escreveu ao encerrar.
    if (r.acao === 'encerrar') Object.assign(t, { fim: r.em, encerramento: r.id, ressalva: r.justificativa !== t.correcao ? r.justificativa : null });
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
    tpoSugerido: limiteMin == null ? null : descontoTempo(segundos, limiteMin),
    ...(t.fim ? { encerramento: t.encerramento ?? null } : {}), ...(t.correcao ? { correcao: t.correcao } : {}), ...(t.ressalva ? { ressalva: t.ressalva } : {}),
  };
}

// Para a tela do avaliador: em que ordem estão as fichas DELE em relação ao tablado. Só ids das próprias fichas e a situação;
// nada de nota, ficha de colega ou dado de outro quesito. Não grava nada e não muda o painel da coordenação.
export function agoraDoAvaliador(db, u) {
  if (u.perfil !== 'avaliador') fail(403, 'Somente avaliador');
  const tablado = tabladoDoEvento(db, u.evento_id), peso = { dancando: 0, encerrada: 1, aguardando: 2 };
  const apresentacoes = manifestosDoEvento(db, u.evento_id).filter(m => m.integro).map(m => {
    const t = tablado.get(m.id), dancas = m.dancas.map(d => d?.id ?? d);
    const situacao = !t?.inicio || t.cancelado ? 'aguardando' : t.fim ? 'encerrada' : 'dancando';
    const fichas = m.esperado.filter(e => e.usuario_id === u.id).sort((a, b) => dancas.indexOf(a.danca_id) - dancas.indexOf(b.danca_id)).map(e => e.id);
    return { situacao, fichas };
  }).filter(a => a.fichas.length);
  return { apresentacoes: apresentacoes.sort((a, b) => peso[a.situacao] - peso[b.situacao]) };
}

// Última decisão da coordenação por encerramento do cronômetro. Uma correção do tempo gera outro encerramento:
// a decisão tomada sobre o tempo antigo deixa de valer sozinha, sem apagar o registro.
function decisoesTpo(db, eventoId) {
  return new Map(all(db, `SELECT * FROM f2_tpo_decisao WHERE evento_id=? ORDER BY ${ordem(db)}`, eventoId).map(d => [d.encerramento_id, d]));
}

// Situação do TPO sugerido. "aplicado" é o único valor que chega à classificação, e só deixa de ser 0 com confirmação.
export function situacaoTpo(tab, decisao, nomes = new Map()) {
  if (tab.estado !== 'encerrado' || tab.tpoSugerido == null) return { estado: 'nao_apurado', aplicado: 0 };
  if (tab.tpoSugerido === 0) return { estado: 'sem_excesso', aplicado: 0 };
  // A decisão vale para o valor que a pessoa viu: tempo, limite e desconto sugerido precisam ser os mesmos.
  const vale = decisao && decisao.segundos === tab.segundos && decisao.limite_minutos * 60 === tab.limiteSegundos && decisao.sugerido === tab.tpoSugerido;
  if (!vale) return { estado: 'pendente', aplicado: 0 };
  return { estado: decisao.decisao === 'confirmar' ? 'confirmado' : 'afastado', aplicado: decisao.decisao === 'confirmar' ? tab.tpoSugerido : 0,
    id: decisao.id, por: nomes.get(decisao.usuario_id) ?? decisao.usuario_id, em: decisao.em, justificativa: decisao.justificativa };
}
export const TPO_DECIDIDO = new Set(['sem_excesso', 'confirmado', 'afastado']);

const decimal = x => x.toFixed(3).replace('.', ',');
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const tempoTexto = tab => `${mmss(tab.segundos)}, limite ${tab.limiteSegundos / 60} min`;
// Texto que acompanha a prévia da fase 1 (campo obrigatório "justificativa" de previa()).
const textoTpo = tab => ({
  nao_apurado: () => 'TPO não apurado (cronômetro não encerrado ou tempo não configurado)',
  sem_excesso: () => `Sem TPO (${tempoTexto(tab)})`,
  pendente: () => `TPO sugerido −${decimal(tab.tpoSugerido)} (${tempoTexto(tab)}) sem decisão da coordenação: não descontado`,
  confirmado: () => `TPO −${decimal(tab.tpoSugerido)} confirmado pela coordenação (${tempoTexto(tab)})`,
  afastado: () => `TPO sugerido −${decimal(tab.tpoSugerido)} afastado pela coordenação (${tempoTexto(tab)})`,
})[tab.tpo.estado]();

function alerta(tipo, gravidade, texto, ref = {}) { return { tipo, gravidade, texto, ...ref }; }

// Dentro de uma mesma leitura (snapshot) a verificação de cada ficha é reaproveitada:
// o mapa e a prévia da fase 1 consultam as mesmas fichas.
const memorizar = verificar => { const c = new Map(); return (ev, id) => { const k = ev + '\u0000' + id; if (!c.has(k)) c.set(k, verificar(ev, id)); return c.get(k); }; };

// Prontidão em etapas separadas (P2-F2-01/02/03). Nenhuma etapa é presumida:
// 1. fichas: todas assinadas, verificadas e compatíveis com o manifesto;
// 2. revisão: todos os quesitos liberados pelo revisor (ou dispensados pela configuração);
// 3. apuração: configuração vigente e sem divergência, cronômetro encerrado, TPO sugerido já decidido pela coordenação
//    (ou sem excesso de tempo) e REG registrado;
// 4. prontidão para homologar = 1 + 2 + 3, sem impedimento do evento;
// 5. homologação oficial: sempre indisponível nesta fase (D5).
// Enquanto REG não tiver armazenamento na fase 1, a apuração nunca é concluída e nada fica "pronto".
export function etapasDaApresentacao(quesitos, config, divergencias, tab, impedimento) {
  const estados = Object.values(quesitos).map(x => x.estado).filter(e => e !== 'sem_escala');
  const etapa = (ok, motivo) => ({ ok, motivo: ok ? null : motivo });
  const fichas = etapa(estados.every(e => !['avaliando', 'integridade'].includes(e)), estados.includes('integridade') ? 'há ficha com integridade não confirmada' : 'há fichas não enviadas');
  const revisao = etapa(estados.every(e => OK.has(e)), 'há quesito sem liberação do revisor');
  const configuracao = etapa(!!config && !divergencias.length && !impedimento, impedimento ? 'evento impedido: sem configuração' : !config ? 'evento sem configuração' : 'escala fechada difere da configuração');
  const decidido = TPO_DECIDIDO.has((tab.tpo ?? situacaoTpo(tab)).estado);
  const tpo = etapa(decidido, tab.estado !== 'encerrado' ? 'cronômetro não encerrado' : tab.tpoSugerido == null ? 'tempo por grupo não configurado' : 'TPO sugerido aguarda decisão da coordenação');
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
  const nomes = nomesUsuarios(db, u.evento_id);
  const tablado = tabladoDoEvento(db, u.evento_id), decisoes = decisoesTpo(db, u.evento_id);
  const ms = manifestosDoEvento(db, u.evento_id);
  const alertas = [];
  const sitCfg = situacaoConfiguracao(db, u.evento_id);
  const impedimento = sitCfg.estado === 'impedido_sem_configuracao'
    ? { codigo: CODIGO_SEM_CONFIGURACAO, texto: 'Evento sem configuração e com apresentações já fechadas: a configuração não pode mais ser cadastrada e nenhuma apresentação pode ser indicada como pronta. Requer decisão da organização; não há edição retroativa.' }
    : null;
  if (impedimento) alertas.push(alerta('impedimento', 'urgente', impedimento.texto, { codigo: impedimento.codigo }));
  else if (!config) alertas.push(alerta('configuracao', 'urgente', 'Falta configurar o evento (menu Evento): o revisor é exigido em todos os quesitos e o desconto de tempo não é calculado'));

  const mapa = [], porQuesito = Object.fromEntries(QUESITOS.map(q => [q, { abertas: 0, aguardandoLiberacao: 0 }]));
  for (const m of ms) {
    if (!m.integro) { alertas.push(alerta('manifesto', 'urgente', 'Escala com registro inválido', { apresentacao_id: m.id })); continue; }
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
    if (div.length) alertas.push(alerta('divergencia_configuracao', 'urgente', `${m.grupo}: a escala fechada difere da configuração do evento; o grupo não fica pronto`, { apresentacao_id: m.id, divergencias: div }));
    const limite = limiteDaApresentacao(config, m.dancas);
    const tab = { ...situacaoTablado(tablado.get(m.id), limite.minutos, agoraMs), dancasEspeciais: limite.dancasEspeciais };
    tab.tpo = situacaoTpo(tab, decisoes.get(tab.encerramento), nomes);
    if (tab.tpo.estado === 'pendente') alertas.push(alerta('tpo', 'aberto', `${m.grupo}: TPO sugerido −${decimal(tab.tpoSugerido)} (${tempoTexto(tab)}) aguarda decisão da coordenação; nada foi descontado${tab.ressalva ? '. Tempo não conferido pelo servidor: confira antes de decidir' : ''}`, { apresentacao_id: m.id, em: tab.fim }));
    if (tab.tpo.estado === 'confirmado') alertas.push(alerta('tpo', 'ok', `${m.grupo}: TPO −${decimal(tab.tpoSugerido)} confirmado por ${tab.tpo.por}`, { apresentacao_id: m.id, em: tab.tpo.em }));
    if (tab.tpo.estado === 'afastado') alertas.push(alerta('tpo', 'ok', `${m.grupo}: TPO sugerido −${decimal(tab.tpoSugerido)} afastado por ${tab.tpo.por}, sem desconto`, { apresentacao_id: m.id, em: tab.tpo.em }));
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
      const tpo = x.tablado.tpo.aplicado; // só o que a coordenação confirmou; a situação vai em tpoSituacao e tpoSugerido
      const just = textoTpo(x.tablado) + '; REG não registrado';
      let v;
      try { v = previa(db, u, x.apresentacao_id, { tpo, reg: 0, justificativa: just }, escalaId => verificar(u.evento_id, escalaId)); }
      catch (e) { aguardando.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, motivo: e.message }); continue; }
      if (!v.completa) { aguardando.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, motivo: `${v.verificadas}/${v.esperadas} fichas verificadas` }); continue; }
      resultados.push({ apresentacao_id: x.apresentacao_id, grupo: x.grupo, cidade: x.cidade, resultado: v.resultado, descontos: { ind: v.descontos.ind, tpo, reg: 0 },
        carater: 'demonstrativo', situacao: x.revisaoConcluida ? 'revisada' : 'em_revisao', tpoApurado: x.etapas.tpo.ok, tpoSituacao: x.tablado.tpo.estado, tpoSugerido: x.tablado.tpoSugerido ?? null, regRegistrado: false, bloqueios: x.bloqueios });
    }
    let ranking = [];
    try { ranking = resultados.length ? ordenar(resultados) : []; }
    catch (e) { alertas.push(alerta('classificacao', 'urgente', `${etapa} · ${categoria}: ${e.message}`)); }
    classificacao.push({ etapa, categoria, ranking, aguardando, carater: 'demonstrativo', aviso: 'Classificação demonstrativa, não oficial: REG não registrado (0); o TPO do cronômetro é só sugestão e só desconta depois que a coordenação confirma; homologação indisponível.' });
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
    evento_id: u.evento_id, impedimento, configuracao: cfgReg ? { versao: cfgReg.versao, hash: cfgReg.hash, tipo: config.tipo, tempoMinutos: config.regras.tempoMinutos, tempoEspecialMinutos: tempoEspecialMinutos(config.regras) } : null,
    numeros, mapa, classificacao, tablado: emCurso ? { apresentacao_id: emCurso.apresentacao_id, grupo: emCurso.grupo, ...emCurso.tablado } : null,
    proximo: { disponivel: false, motivo: 'A ordem de apresentação ainda não aparece neste painel' },
    alertas, revisores,
    homologacao: { disponivel: false, revisadas: numeros.revisaoConcluida, prontas: numeros.prontasParaHomologar, total: numeros.apresentacoes, motivo: 'Homologação oficial depende de uma autorização ainda não definida. Prontidão exige revisão concluída, TPO decidido pela coordenação, REG registrado e configuração conferida; o sistema ainda não registra o REG (desconto de regulamento).' },
  };
  // Versão para o fluxo ao vivo: muda quando o conteúdo muda (com grupo no tablado, a cada segundo do cronômetro).
  return { ...corpo, versao: digest(JSON.stringify(corpo)), servidorEm: new Date(agoraMs).toISOString() };
}

// Cronômetro do tablado. Chamar dentro de transaction() da fase 1. Horário do servidor local.
// Encerrar pede confirmação na tela e vale o tempo que ela mostrava no toque. O navegador devolve esse tempo, contado a partir do
// início e do relógio do servidor: nem a confirmação nem a demora da rede entram no tempo do grupo. O pedido que chega tarde
// demais (confirmação mais rede) é recusado e o cronômetro continua.
//
// LIMITE CONHECIDO: a hora do toque nasce no aparelho e o servidor não tem como prová-la; só sabe quando soube dela. Por isso a
// tela avisa o toque na hora ("tocar") e o servidor anota a chegada pelo relógio dele. O tempo gravado nunca passa dessa chegada.
// O tempo só sai conferido com as três coisas juntas:
//   1) o aviso deste toque chegou antes da confirmação: mesma pessoa, mesmo ciclo e mesmo tempo;
//   2) chegou até CONFERIDO_MAX_MS depois do tempo informado;
//   3) a confirmação veio no prazo que a tela permite.
// Se faltar qualquer uma, por mais rápida que seja a confirmação, o tempo do toque vale do mesmo jeito (a rede não prejudica o
// grupo), mas fica gravado com ressalva para a coordenação conferir. "Conferido" prova quando o toque aconteceu, não que o grupo
// terminou ali: quem toca antes do fim e confirma dentro do prazo grava o tempo do toque. A demora até a confirmação fica na
// auditoria (recebidoAposMs).
export const CONFIRMACAO_MAX_MS = 30000;
export const REDE_MAX_MS = 30000;
export const CONFERIDO_MAX_MS = 3000;
export const CORRECAO_MAX_SEGUNDOS = 3 * 3600;
// toques: último toque de cada pessoa em cada apresentação, só na memória do servidor (Map). Não encerra nada e não é registro: se o
// servidor reiniciar entre o toque e a confirmação, o encerramento sai com ressalva.
const chaveToque = (u, apresentacaoId) => [u.evento_id, u.id, apresentacaoId].join('\u0000');
// agora: hora em que o pedido chegou ao servidor. Com o banco ocupado, a gravação pode sair até 1,5 s depois; vale a chegada.
export function acaoTablado(db, u, apresentacaoId, b, toques = new Map(), agora = Date.now()) {
  exigirEsquema(db); coordenacao(u);
  const m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(b && ['iniciar', 'tocar', 'encerrar', 'cancelar', 'corrigir', 'retomar'].includes(b.acao), 400, 'Ação de tablado inválida');
  const t = tabladoDoEvento(db, u.evento_id), atual = t.get(m.id);
  const emCurso = [...t.entries()].find(([, x]) => x.inicio && !x.fim && !x.cancelado);
  const encerrada = !!atual?.fim && !atual.cancelado;
  const gravar = (acao, ciclo, justificativa = null, emMs = agora, extra = {}) => {
    const reg = { id: id(), em: new Date(emMs).toISOString() };
    db.prepare('INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,justificativa,usuario_id,em) VALUES(?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, ciclo, acao, justificativa, u.id, reg.em);
    audit(db, u, 'f2_tablado_' + acao, m.id, null, { ciclo, justificativa, em: reg.em, ...extra });
    return { ...reg, ciclo, acao };
  };
  const motivo = erro => { ensure(typeof b.justificativa === 'string' && b.justificativa.trim() && b.justificativa.length <= 1000, 400, erro); return b.justificativa.trim(); };
  // Encerrar e cancelar levam o ciclo que a pessoa viu. Se outra tela encerrou e retomou, ou cancelou e iniciou de novo, o ciclo é
  // outro: a confirmação antiga não vale para ele.
  const cicloVisto = () => {
    if (!emCurso || emCurso[0] !== m.id) fail(409, 'Apresentação não está no tablado');
    ensure(Number.isInteger(b.ciclo) && b.ciclo >= 1, 400, 'Esta tela está desatualizada: recarregue a página');
    if (b.ciclo !== atual.ciclo) fail(409, 'Outra tela mudou o cronômetro desta apresentação. Nada foi gravado: volte e confira', { code: CODIGO_TEMPO_DESATUALIZADO });
  };
  const ocupado = () => { if (emCurso) fail(409, emCurso[0] === m.id ? 'Apresentação já está no tablado' : 'Há outro grupo no tablado; encerre ou cancele antes'); };

  if (b.acao === 'iniciar') {
    ocupado();
    if (atual && !atual.cancelado) fail(409, 'Apresentação já encerrada');
    return gravar('iniciar', (atual?.ciclo ?? 0) + 1);
  }
  if (b.acao === 'tocar' || b.acao === 'encerrar') {
    cicloVisto();
    ensure(Number.isInteger(b.tempoMs) && b.tempoMs >= 0, 400, 'Esta tela está desatualizada: recarregue a página');
    const inicio = Date.parse(atual.inicio), decorrido = Math.max(0, agora - inicio), chave = chaveToque(u, m.id);
    if (b.acao === 'tocar') { toques.set(chave, { ciclo: atual.ciclo, tempoMs: b.tempoMs, chegada: decorrido }); return { acao: 'tocar', ciclo: atual.ciclo, tempoMs: b.tempoMs }; }
    // Só vale o aviso igual ao pedido: quem confirma não troca o tempo depois. Sem ele o tempo nunca sai conferido, e o que se sabe é
    // só quando a confirmação chegou.
    const guardado = toques.get(chave), toque = guardado?.ciclo === atual.ciclo && guardado.tempoMs === b.tempoMs ? guardado : null;
    const chegada = Math.min(toque?.chegada ?? decorrido, decorrido), tempoMs = Math.min(b.tempoMs, chegada), atraso = chegada - tempoMs;
    const demora = decorrido - tempoMs, seg = ms => Math.ceil(ms / 1000);
    ensure(demora <= CONFIRMACAO_MAX_MS + REDE_MAX_MS, 400, 'Confirmação demorou demais: o cronômetro continua. Encerre de novo');
    const conferido = !!toque && atraso <= CONFERIDO_MAX_MS && demora <= CONFIRMACAO_MAX_MS + CONFERIDO_MAX_MS;
    const ressalva = conferido ? null : 'Tempo informado pelo aparelho e não conferido pelo servidor: ' + (!toque ? `o aviso do toque não chegou e a confirmação veio ${seg(demora)} s depois.`
      : atraso > CONFERIDO_MAX_MS ? `o aviso do toque chegou ${seg(atraso)} s depois.` : `a confirmação veio ${seg(demora)} s depois do toque, mais do que a tela permite.`);
    return gravar('encerrar', atual.ciclo, ressalva, inicio + tempoMs, { tempoMs, recebidoAposMs: demora, toqueAposMs: toque ? atraso : null, conferido });
  }
  if (b.acao === 'cancelar' && !encerrada) {
    cicloVisto();
    return gravar('cancelar', atual.ciclo, motivo('Justifique o cancelamento'));
  }

  // Depois de encerrada: corrigir o tempo, retomar o cronômetro ou anular. Nada é apagado: o ciclo encerrado é cancelado com o
  // motivo e, se for o caso, um novo ciclo registra o tempo certo. O pedido leva o encerramento que a pessoa viu. A decisão de TPO
  // é presa ao encerramento, então toda correção exige decidir de novo.
  if (!encerrada) fail(409, 'Apresentação não encerrada: não há tempo a corrigir');
  const justificativa = motivo('Justifique a correção do tempo');
  if (b.encerramento !== atual.encerramento) fail(409, 'O tempo desta apresentação mudou; confira os valores atuais antes de corrigir', { code: CODIGO_TEMPO_DESATUALIZADO });
  const correcao = { correcao: b.acao, encerramento: atual.encerramento, segundosAnteriores: situacaoTablado(atual, null, agora).segundos };
  if (b.acao === 'cancelar') return gravar('cancelar', atual.ciclo, justificativa, agora, { ...correcao, correcao: 'anular' });
  if (b.acao === 'retomar') {
    ocupado();
    gravar('cancelar', atual.ciclo, justificativa, agora, correcao);
    return gravar('iniciar', atual.ciclo + 1, justificativa, Date.parse(atual.inicio), correcao); // o grupo não parou: vale o início original
  }
  ensure(Number.isInteger(b.segundos) && b.segundos >= 1 && b.segundos <= CORRECAO_MAX_SEGUNDOS, 400, 'Informe o tempo correto, de 00:01 a 180:00');
  // Repetir o mesmo tempo só faz sentido para tirar a ressalva: a pessoa conferiu e assume o tempo com o motivo.
  if (b.segundos === correcao.segundosAnteriores && !atual.ressalva) fail(409, 'O tempo informado é igual ao já registrado');
  // Mantém o início registrado; se com ele o fim cairia no futuro (cronômetro iniciado tarde), recua o início.
  const fim = Math.min(agora, Date.parse(atual.inicio) + b.segundos * 1000);
  gravar('cancelar', atual.ciclo, justificativa, agora, correcao);
  gravar('iniciar', atual.ciclo + 1, justificativa, fim - b.segundos * 1000, correcao);
  return { ...gravar('encerrar', atual.ciclo + 1, justificativa, fim, { ...correcao, segundos: b.segundos }), segundos: b.segundos };
}

export const CODIGO_TEMPO_DESATUALIZADO = 'W9_FASE2_TEMPO_DESATUALIZADO';

// Decisão da coordenação sobre o TPO sugerido pelo cronômetro. Chamar dentro de transaction() da fase 1.
// A pessoa informa o que viu (encerramento, valor sugerido e decisão anterior): se algo mudou, nada é gravado.
export function decidirTpo(db, u, apresentacaoId, b) {
  exigirEsquema(db); coordenacao(u);
  const m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(b && ['confirmar', 'afastar'].includes(b.decisao), 400, 'Decisão inválida: confirme ou afaste o TPO sugerido');
  ensure(b.justificativa == null || (typeof b.justificativa === 'string' && b.justificativa.length <= 1000), 400, 'Justificativa inválida');
  const limite = limiteDaApresentacao(configuracaoVigente(db, u.evento_id)?.config ?? null, m.dancas);
  const tab = situacaoTablado(tabladoDoEvento(db, u.evento_id).get(m.id), limite.minutos, Date.now());
  if (tab.estado !== 'encerrado') fail(409, 'Cronômetro não encerrado: ainda não há TPO a decidir');
  if (tab.tpoSugerido == null) fail(409, 'Tempo por grupo não configurado: não há TPO a decidir');
  if (tab.tpoSugerido === 0) fail(409, 'Apresentação dentro do tempo: não há TPO a decidir');
  const registrada = decisoesTpo(db, u.evento_id).get(tab.encerramento);
  const atual = situacaoTpo(tab, registrada);
  if (b.encerramento !== tab.encerramento || b.sugerido !== tab.tpoSugerido || (b.anterior ?? null) !== (atual.id ?? null))
    fail(409, 'O tempo ou a decisão desta apresentação mudou; confira os valores atuais antes de decidir', { code: CODIGO_TEMPO_DESATUALIZADO });
  const justificativa = b.justificativa?.trim() || null;
  if (atual.id && registrada.decisao === b.decisao) fail(409, 'Esta decisão já está registrada');
  if (!justificativa && b.decisao === 'afastar') fail(400, 'Justifique por que o TPO sugerido não se aplica');
  if (!justificativa && atual.id) fail(400, 'Justifique a mudança da decisão');
  // A prévia da fase 1 aceita TPO de até 100: acima disso o cronômetro ficou esquecido, não é desconto a confirmar.
  if (b.decisao === 'confirmar' && tab.tpoSugerido > 100) fail(409, 'TPO sugerido acima de 100: o cronômetro ficou ligado além da apresentação; não pode ser confirmado');
  const reg = { id: id(), em: now() }, dados = { decisao: b.decisao, segundos: tab.segundos, limite_minutos: limite.minutos, sugerido: tab.tpoSugerido, justificativa };
  db.prepare('INSERT INTO f2_tpo_decisao(id,evento_id,apresentacao_id,encerramento_id,decisao,segundos,limite_minutos,sugerido,justificativa,usuario_id,em) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(reg.id, u.evento_id, m.id, tab.encerramento, b.decisao, tab.segundos, limite.minutos, tab.tpoSugerido, justificativa, u.id, reg.em);
  audit(db, u, 'f2_tpo_decidir', m.id, atual.id ? { id: atual.id, decisao: registrada.decisao, justificativa: registrada.justificativa } : null, { id: reg.id, encerramento: tab.encerramento, dancasEspeciais: limite.dancasEspeciais, ...dados });
  return { ...reg, apresentacao_id: m.id, encerramento: tab.encerramento, ...dados, aplicado: b.decisao === 'confirmar' ? tab.tpoSugerido : 0 };
}
