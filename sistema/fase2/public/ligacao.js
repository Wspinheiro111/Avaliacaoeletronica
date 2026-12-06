// Estado da ligação do painel ao vivo (P3-F2-12): conexão, sinal do servidor e painel válido são coisas
// diferentes. "ao vivo" só vale com conexão aberta, ao menos um painel válido NESTA conexão e sinal recente.
export const SEM_SINAL_MS = 20000;   // acima disso o relógio vira "estimado" e o indicador avisa
export const SILENCIO_MS = 30000;    // acima disso a conexão é considerada morta e é refeita (2 batidas de 15 s perdidas)

// Painel válido: objeto com versão e as listas que a tela desenha. Qualquer outra coisa é descartada.
export function painelValido(p) {
  return Boolean(p) && typeof p === 'object' && typeof p.versao === 'string' && Array.isArray(p.mapa) && Array.isArray(p.classificacao) && Array.isArray(p.alertas) && Boolean(p.numeros) && typeof p.numeros === 'object';
}

// s: { aberta, painelNaConexao, semSinalMs, tentando }
export function estadoLigacao(s, semSinalMs = SEM_SINAL_MS) {
  if (!s.aberta) return s.tentando ? 'conectando' : 'reconectando';
  if (!s.painelNaConexao) return 'conectado · aguardando painel';
  if (s.semSinalMs > semSinalMs) return 'sem contato do servidor';
  return 'ao vivo';
}
export const silencioExcessivo = (semSinalMs, limite = SILENCIO_MS) => semSinalMs > limite;
