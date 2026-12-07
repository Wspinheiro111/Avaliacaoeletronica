// D5 · Recalcula, com o motor da fase 1 (calculo.js e classificacao.js, sem alteração), os resultados já
// publicados e compara ponto a ponto e colocação a colocação. Tolerância zero. Divergência é achado para a
// comissão: nenhuma regra é alterada para caber no publicado.
import { readFileSync } from 'node:fs';
import { notaFinal, agregar } from '../../fase1/src/calculo.js';
import { ordenar } from '../../fase1/src/classificacao.js';

const milesimos = (x) => Math.round(x * 1000);
const CAMPOS = ['correcao', 'interpretacao', 'harmonia', 'musica', 'total'];

function recalcularLinha(l) {
  if (l.avaliadores) { // coreografia de entrada: soma dos avaliadores menos desconto
    return { total: Math.round((agregar(l.avaliadores, 'soma') - l.ind) * 1000) / 1000 };
  }
  return notaFinal(l);
}

export function recalcularModalidade(nome, linhas) {
  const achados = [];
  const resultados = linhas.map((l) => {
    const r = recalcularLinha(l);
    for (const c of CAMPOS) {
      if (l.publicado[c] === undefined || r[c] === undefined) continue;
      if (milesimos(l.publicado[c]) !== milesimos(r[c])) {
        achados.push({ tipo: 'pontos', modalidade: nome, linha: l.pos, campo: c, publicado: l.publicado[c], recalculado: r[c], diferenca: Math.round((r[c] - l.publicado[c]) * 1000) / 1000 });
      }
    }
    return { id: String(l.pos), resultado: r };
  });
  // O desempate da fase 1 usa total, correção, interpretação, harmonia e música; a entrada só tem o total.
  const ranking = ordenar(resultados.map((x) => ({ ...x, resultado: { correcao: 0, interpretacao: 0, harmonia: 0, musica: 0, ...x.resultado } })));
  for (const r of ranking) {
    const publicada = Number(r.id);
    if (r.posicao !== publicada) achados.push({ tipo: 'colocacao', modalidade: nome, linha: publicada, publicado: publicada, recalculado: r.posicao, empate: r.empate });
    else if (r.empate) achados.push({ tipo: 'empate_nao_resolvido', modalidade: nome, linha: publicada, posicao: r.posicao });
  }
  return { modalidade: nome, linhas: linhas.length, achados };
}

const NOMES = {
  dt_forca_a_finalissima: 'Danças Tradicionais Força A (Finalíssima)',
  dt_forca_b_bloco4: 'Danças Tradicionais Força B (Bloco 4)',
  entrada_forca_a: 'Coreografia de Entrada Força A',
  rodeio_adulto: 'Rodeio · Danças Grupo Adulto',
};
export const recalcularTudo = (dados) => Object.keys(NOMES).map((k) => recalcularModalidade(NOMES[k], dados[k]));

if (import.meta.url === `file://${process.argv[1]}`) {
  const rel = recalcularTudo(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  for (const m of rel) console.log(`${m.modalidade}: ${m.linhas} linhas, ${m.achados.length} divergência(s)`);
  for (const a of rel.flatMap((m) => m.achados)) console.log(JSON.stringify(a));
  process.exit(rel.some((m) => m.achados.length) ? 1 : 0);
}
