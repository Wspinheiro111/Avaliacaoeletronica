// Regras de cálculo do ENART (Danças Tradicionais). Valores com 3 casas decimais.
const r3 = (x) => Math.round((x + Number.EPSILON) * 1000) / 1000;
// Truncamento em 3 casas (a planilha do SPG exibe 3,8138 como 3,813). Soma 1e-9 para não perder o último dígito por erro de ponto flutuante.
export const truncar3 = (x) => Math.floor((x + 1e-9) * 1000) / 1000;
const casas = (x, modo) => (modo === 'truncar' ? truncar3(x) : r3(x));
const soma = (a) => a.reduce((s, x) => s + x, 0);

// Correção: 3,00 − descontos (mínimo 0)
export const correcao = (descontos) => r3(Math.max(0, 3 - soma(descontos)));

// Harmonia: 2,00 − descontos + valorização (até 0,03), teto 2,00. Quebra total zera.
export const harmonia = (descontos, valorizacao = 0, quebraTotal = false) =>
  quebraTotal ? 0 : r3(Math.min(2, Math.max(0, 2 - soma(descontos) + Math.min(0.03, valorizacao))));

// Interpretação: (A + B) / 4 − C. A = soma dos itens 1–3; B = média dos itens 4–9; C = tradicionalidade.
// `modo`: 'arredondar' (padrão) ou 'truncar' (como na planilha do SPG). B entra sem arredondar na conta.
export const interpretacao = (itens1a3, itens4a9, tradicionalidade = 0, modo = 'arredondar') => {
  const A = soma(itens1a3);
  const B = soma(itens4a9) / itens4a9.length;
  return casas(Math.max(0, (A + B) / 4 - tradicionalidade), modo);
};

// Coreografia de entrada/saída: média dos critérios (0 a 10), 3 casas.
export const entrada = (criterios, modo = 'arredondar') => casas(soma(criterios) / criterios.length, modo);

// Música: 1,00 − descontos (CM 0,2 + HC 0,4 + EM 0,4)
export const musica = (cm, hc, em) =>
  r3(Math.max(0, 0.2 - soma(cm)) + Math.max(0, 0.4 - soma(hc)) + Math.max(0, 0.4 - soma(em)));

// Com mais de 3 notas no quesito, descarta a maior e a menor (por dança).
export const validas = (notas) => {
  if (notas.length <= 3) return notas.map((valor, i) => ({ valor, descartada: false, i }));
  const ord = notas.map((valor, i) => ({ valor, i })).sort((a, b) => a.valor - b.valor);
  const fora = new Set([ord[0].i, ord[ord.length - 1].i]);
  return notas.map((valor, i) => ({ valor, descartada: fora.has(i), i }));
};
export const somaValidas = (notas) => r3(soma(validas(notas).filter((n) => !n.descartada).map((n) => n.valor)));

// Nota final = soma das notas válidas das 3 danças + música − IND − TPO − REG
export const notaFinal = ({ correcaoPorDanca, interpretacaoPorDanca, harmoniaPorDanca, musicaPorDanca, ind = 0, tpo = 0, reg = 0 }) => {
  const c = soma(correcaoPorDanca.map(somaValidas));
  const i = soma(interpretacaoPorDanca.map(somaValidas));
  const h = soma(harmoniaPorDanca.map(somaValidas));
  const m = soma(musicaPorDanca);
  return { correcao: r3(c), interpretacao: r3(i), harmonia: r3(h), musica: r3(m), total: r3(c + i + h + m - ind - tpo - reg) };
};

// Tempo: −1,00 por minuto ou fração acima do limite (20 ou 25 min)
export const descontoTempo = (segundos, limiteMin = 20) => Math.max(0, Math.ceil((segundos - limiteMin * 60) / 60));

// Agregação dos avaliadores de um quesito: soma ou média, configurável por evento/quesito. Sempre 3 casas.
export const agregar = (notas, modo = 'soma') =>
  r3(modo === 'media' ? (notas.length ? soma(notas) / notas.length : 0) : soma(notas));

// Categorias de inscrição. Sem validação de idade por enquanto: a coordenação do evento confere. Faixas por idade ficam para uma fase posterior.
export const CATEGORIAS = ['mirim', 'juvenil', 'adulta', 'chiru', 'veterana', 'vaqueano'];
