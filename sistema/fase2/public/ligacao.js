// Estado da ligação do painel ao vivo (P3-F2-12): conexão, sinal do servidor e painel válido são coisas
// diferentes. "ao vivo" só vale com conexão aberta, ao menos um painel válido NESTA conexão e sinal recente.
export const SEM_SINAL_MS = 20000;   // acima disso o relógio vira "estimado" e o indicador avisa
export const SILENCIO_MS = 30000;    // acima disso a conexão é considerada morta e é refeita (2 batidas de 15 s perdidas)

// Painel válido (P3-F2-21): TUDO o que desenhar() lê precisa existir com o tipo certo. Uma resposta incompleta
// é descartada antes de ser aceita; "ao vivo" só vale depois de o painel ser aceito e desenhado.
const obj = x => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const lista = x => Array.isArray(x);
const texto = x => typeof x === 'string';
const num = x => typeof x === 'number' && Number.isFinite(x);
const NUMEROS = ['apresentacoes', 'dancaram', 'revisaoConcluida', 'prontasParaHomologar', 'pendenciasRevisao', 'avaliadoresComSessao', 'avaliadores'];
const QUESITOS = ['correcao', 'interpretacao', 'harmonia', 'musica', 'indumentaria', 'entrada', 'saida'];
const mapaOk = x => obj(x) && texto(x.apresentacao_id) && texto(x.grupo) && texto(x.etapa) && texto(x.categoria) && lista(x.bloqueios) && lista(x.divergencias)
  && obj(x.tablado) && texto(x.tablado.estado) && obj(x.quesitos)
  && QUESITOS.every(q => obj(x.quesitos[q]) && texto(x.quesitos[q].estado) && num(x.quesitos[q].recebidas) && num(x.quesitos[q].esperadas));
const rankingOk = r => obj(r) && texto(r.apresentacao_id) && texto(r.grupo) && num(r.posicao) && obj(r.resultado) && num(r.resultado.total) && texto(r.situacao);
const classOk = c => obj(c) && texto(c.etapa) && texto(c.categoria) && texto(c.aviso) && lista(c.ranking) && c.ranking.every(rankingOk)
  && lista(c.aguardando) && c.aguardando.every(a => obj(a) && texto(a.grupo) && texto(a.motivo));
const revisorOk = r => obj(r) && texto(r.nome) && lista(r.revisores) && r.revisores.every(texto) && typeof r.revisorLigado === 'boolean';
export function painelValido(p) {
  return obj(p) && texto(p.versao) && lista(p.mapa) && p.mapa.every(mapaOk) && lista(p.classificacao) && p.classificacao.every(classOk)
    && lista(p.alertas) && p.alertas.every(a => obj(a) && texto(a.texto))
    && obj(p.numeros) && NUMEROS.every(k => num(p.numeros[k]))
    && lista(p.revisores) && p.revisores.every(revisorOk)
    && obj(p.proximo) && texto(p.proximo.motivo)
    && obj(p.homologacao) && num(p.homologacao.revisadas) && num(p.homologacao.total) && num(p.homologacao.prontas) && texto(p.homologacao.motivo)
    && (p.tablado == null || (obj(p.tablado) && texto(p.tablado.apresentacao_id) && texto(p.tablado.grupo) && num(p.tablado.segundos)))
    && (p.impedimento == null || (obj(p.impedimento) && texto(p.impedimento.texto)))
    && (p.configuracao == null || obj(p.configuracao));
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
