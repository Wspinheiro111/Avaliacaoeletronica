// Estado da ligação do painel ao vivo (P3-F2-12): conexão, sinal do servidor e painel válido são coisas
// diferentes. "ao vivo" só vale com conexão aberta, ao menos um painel válido NESTA conexão e sinal recente.
export const SEM_SINAL_MS = 20000;   // acima disso o relógio vira "estimado" e o indicador avisa
export const SILENCIO_MS = 30000;    // acima disso a conexão é considerada morta e é refeita (2 batidas de 15 s perdidas)

// Painel válido (P3-F2-21): TUDO o que desenhar() lê precisa existir com o tipo certo, conforme o contrato real
// do servidor (src/coordenacao.js). Uma resposta incompleta é descartada antes de ser aceita; "ao vivo" só vale
// depois de o painel ser aceito e desenhado. Nulos só são aceitos onde o servidor de fato envia null:
//   configuracao (evento sem configuração), tablado (ninguém no tablado), impedimento, numeros.gruposPrevistos,
//   limiteSegundos e tpoSugerido do cronômetro (tempo por grupo não configurado).
const obj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const lista = x => Array.isArray(x);
const texto = x => typeof x === 'string';
const num = x => typeof x === 'number' && Number.isFinite(x);
const contagem = x => Number.isInteger(x) && x >= 0;
const bool = x => typeof x === 'boolean';
const ouNulo = (x, f) => x === null || f(x);
const NUMEROS = ['apresentacoes', 'dancaram', 'revisaoConcluida', 'prontasParaHomologar', 'pendenciasRevisao', 'avaliadoresComSessao', 'avaliadores'];
const QUESITOS = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
export const GRAVIDADES = ['urgente', 'aberto', 'em_curso', 'ok'];
const TIPOS = ['rodeio', 'enart'];
// Cronômetro: sem tempo medido ("aguardando"/"cancelado") só há o estado; com tempo medido ("em_curso"/"encerrado")
// a tela lê segundos, limiteSegundos, tpoSugerido e, depois de encerrado, a situação da decisão da coordenação (tpo).
const medido = t => contagem(t.segundos) && ouNulo(t.limiteSegundos, x => contagem(x) && x > 0) && ouNulo(t.tpoSugerido, x => num(x) && x >= 0) && lista(t.dancasEspeciais) && t.dancasEspeciais.every(texto)
  && (t.correcao === undefined || texto(t.correcao)) && (t.ressalva === undefined || texto(t.ressalva));
export const SITUACOES_TPO = ['nao_apurado', 'sem_excesso', 'pendente', 'confirmado', 'afastado'];
const tpoOk = t => texto(t.encerramento) && obj(t.tpo) && SITUACOES_TPO.includes(t.tpo.estado)
  && (!['pendente', 'confirmado', 'afastado'].includes(t.tpo.estado) || (num(t.tpoSugerido) && t.tpoSugerido > 0))
  && (!['confirmado', 'afastado'].includes(t.tpo.estado) || (texto(t.tpo.id) && texto(t.tpo.por) && texto(t.tpo.em) && ouNulo(t.tpo.justificativa, texto)));
const cronometroOk = t => obj(t) && (['aguardando', 'cancelado'].includes(t.estado) || (t.estado === 'em_curso' && medido(t)) || (t.estado === 'encerrado' && medido(t) && tpoOk(t)));
const mapaOk = x => obj(x) && texto(x.apresentacao_id) && texto(x.grupo) && texto(x.etapa) && texto(x.categoria) && lista(x.bloqueios) && x.bloqueios.every(texto) && lista(x.divergencias)
  && cronometroOk(x.tablado) && obj(x.quesitos)
  && QUESITOS.every(q => obj(x.quesitos[q]) && texto(x.quesitos[q].estado) && contagem(x.quesitos[q].recebidas) && contagem(x.quesitos[q].esperadas));
const rankingOk = r => obj(r) && texto(r.apresentacao_id) && texto(r.grupo) && contagem(r.posicao) && r.posicao >= 1 && bool(r.empate) && obj(r.resultado) && num(r.resultado.total) && texto(r.situacao)
  && bool(r.tpoApurado) && SITUACOES_TPO.includes(r.tpoSituacao) && ouNulo(r.tpoSugerido, x => num(x) && x >= 0) && bool(r.regRegistrado);
const classOk = c => obj(c) && texto(c.etapa) && texto(c.categoria) && texto(c.aviso) && lista(c.ranking) && c.ranking.every(rankingOk)
  && lista(c.aguardando) && c.aguardando.every(a => obj(a) && texto(a.grupo) && texto(a.motivo));
const revisorOk = r => obj(r) && texto(r.nome) && lista(r.revisores) && r.revisores.every(texto) && bool(r.revisorLigado) && contagem(r.abertas) && contagem(r.aguardandoLiberacao);
const alertaOk = a => obj(a) && texto(a.texto) && GRAVIDADES.includes(a.gravidade) && (a.minutos === undefined || contagem(a.minutos));
const configuracaoOk = c => obj(c) && Number.isInteger(c.versao) && c.versao >= 1 && TIPOS.includes(c.tipo) && Number.isInteger(c.tempoMinutos) && c.tempoMinutos > 0 && Number.isInteger(c.tempoEspecialMinutos) && c.tempoEspecialMinutos >= c.tempoMinutos;
const instante = x => texto(x) && Number.isFinite(Date.parse(x));
const noTabladoOk = t => obj(t) && texto(t.apresentacao_id) && texto(t.grupo) && t.estado === 'em_curso' && medido(t) && Number.isInteger(t.ciclo) && t.ciclo >= 1 && instante(t.inicio);
// Tempo do cronômetro na tela, em ms: o que o servidor contou até montar o painel mais o que passou neste aparelho desde que ele
// chegou (relógio monotônico). É o tempo mostrado e o que vai no pedido de encerrar; a demora da rede nunca o aumenta.
export const tempoNoTablado = (p, recebidoEm, agora) => Math.max(0, Math.round(Date.parse(p.servidorEm) - Date.parse(p.tablado.inicio) + agora - recebidoEm));
export function painelValido(p) {
  return obj(p) && texto(p.versao) && lista(p.mapa) && p.mapa.every(mapaOk) && lista(p.classificacao) && p.classificacao.every(classOk)
    && lista(p.alertas) && p.alertas.every(alertaOk)
    && obj(p.numeros) && NUMEROS.every(k => contagem(p.numeros[k])) && ouNulo(p.numeros.gruposPrevistos, contagem)
    && lista(p.revisores) && p.revisores.every(revisorOk)
    && obj(p.proximo) && texto(p.proximo.motivo)
    && obj(p.homologacao) && contagem(p.homologacao.revisadas) && contagem(p.homologacao.total) && contagem(p.homologacao.prontas) && texto(p.homologacao.motivo)
    && ouNulo(p.tablado, t => noTabladoOk(t) && instante(p.servidorEm))
    && ouNulo(p.impedimento, i => obj(i) && texto(i.texto))
    && ouNulo(p.configuracao, configuracaoOk);
}

// s: { aberta, painelNaConexao, semSinalMs, tentando }
export function estadoLigacao(s, semSinalMs = SEM_SINAL_MS) {
  if (!s.aberta) return s.tentando ? 'conectando' : 'reconectando';
  if (!s.painelNaConexao) return 'conectado · aguardando painel';
  if (s.semSinalMs > semSinalMs) return 'sem contato do servidor';
  return 'ao vivo';
}
export const PRAZO_CABECALHOS_MS = 10000;  // sem cabeçalhos HTTP nesse prazo: a conexão é refeita
export const PRAZO_PAINEL_MS = 15000;      // cabeçalhos recebidos mas nenhum painel válido nesse prazo: a conexão é refeita

// Vigia da conexão (P2-F2-19), independente de já existir um painel na tela. Devolve o motivo de derrubar
// a conexão atual ou null. c: { aberta, tentando, painelNaConexao, desdeInicioMs, desdeCabecalhosMs, semSinalMs }
export function motivoDeDerrubar(c, l = {}) {
  const cab = l.cabecalhos ?? PRAZO_CABECALHOS_MS, pn = l.painel ?? PRAZO_PAINEL_MS, si = l.silencio ?? SILENCIO_MS;
  if (!c.aberta) return c.tentando && c.desdeInicioMs > cab ? 'sem cabeçalhos' : null;
  if (!c.painelNaConexao && c.desdeCabecalhosMs > pn) return 'sem primeiro painel';
  if (c.semSinalMs > si) return 'silêncio';
  return null;
}
export const silencioExcessivo = (semSinalMs, limite = SILENCIO_MS) => semSinalMs > limite;

// Consulta de reserva (P2-F2-19, rodada 5): depois que o fluxo cai, a tela consulta o painel uma vez antes de
// reconectar. Essa consulta tem prazo máximo e é cancelável: se não responder, é abortada e a reconexão segue.
export const PRAZO_RESERVA_MS = 8000;
// Executa fazer(sinal) com prazo. Sempre termina: no prazo (ou no cancelamento externo de "c") o sinal é abortado
// e o resultado sai como { ok: false, expirou }, mesmo que "fazer" ignore o sinal. O temporizador é sempre liberado.
export async function comPrazo(fazer, prazoMs, c = new AbortController(), relogio = { agendar: (f, ms) => setTimeout(f, ms), cancelar: t => clearTimeout(t) }) {
  let expirou = false, aoAbortar;
  const t = relogio.agendar(() => { expirou = true; c.abort(); }, prazoMs);
  const aborto = new Promise((_, rej) => {
    aoAbortar = () => rej(Object.assign(new Error('consulta cancelada'), { name: 'AbortError' }));
    if (c.signal.aborted) aoAbortar(); else c.signal.addEventListener('abort', aoAbortar, { once: true });
  });
  aborto.catch(() => {});
  try { return { ok: true, valor: await Promise.race([Promise.resolve().then(() => fazer(c.signal)), aborto]) }; }
  catch (erro) { return { ok: false, erro, expirou }; }
  finally { relogio.cancelar(t); c.signal.removeEventListener('abort', aoAbortar); }
}
