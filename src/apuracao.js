import { validas, agregar } from './calculo.js';

const r3 = (x) => Math.round((x + Number.EPSILON) * 1000) / 1000;
const soma = (a) => a.reduce((s, x) => s + x, 0);

// Pesos de desconto da planilha oficial de Correção: cada erro vale um peso; a planilha conta a quantidade por peso.
export const PESOS_CORRECAO = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1];
export const descontoPorQuantidades = (qtdPorPeso) =>
  r3(Object.entries(qtdPorPeso).reduce((s, [peso, q]) => s + Number(peso) * q, 0));

// quesito = { avaliadores: [[d1,d2,d3], ...], descarteMaiorMenor?: boolean, modo?: 'soma'|'media' }
// Soma por dança as notas válidas (descarta maior e menor da dança quando há mais de 3 avaliadores e a opção está ligada).
export const totalQuesito = ({ avaliadores, descarteMaiorMenor = false, modo = 'soma' }) => {
  const dancas = avaliadores[0]?.length ?? 0;
  let total = 0;
  for (let d = 0; d < dancas; d++) {
    const notas = avaliadores.map((a) => a[d]);
    const usadas = descarteMaiorMenor ? validas(notas).filter((n) => !n.descartada).map((n) => n.valor) : notas;
    total += agregar(usadas, modo);
  }
  return r3(total);
};

// Mostra sempre os dois valores do quesito: total (soma) e média, 3 casas. `modo` só decide qual entra na nota final.
export const valoresQuesito = (q) => ({
  total: totalQuesito({ ...q, modo: 'soma' }),
  media: totalQuesito({ ...q, modo: 'media' }),
});

// Nota final do grupo: soma dos quesitos + música − IND/TPO/REG, 3 casas.
export const notaFinalGrupo = ({ quesitos, musica = 0, ind = 0, tpo = 0, reg = 0 }) =>
  r3(soma(quesitos.map(totalQuesito)) + musica - ind - tpo - reg);

// Desempate: correção, interpretação, harmonia, música (maior vence).
export const ordenar = (grupos) =>
  [...grupos].sort((a, b) => b.final - a.final || b.correcao - a.correcao || b.interpretacao - a.interpretacao ||
    b.harmonia - a.harmonia || b.musica - a.musica);
