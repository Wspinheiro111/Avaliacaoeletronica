// D5 · Extrai das planilhas de resultado publicadas (PDF do Sistema Avaliar) SOMENTE os números, na ordem
// publicada, sem nome de entidade, cidade nem RT. Uso:
//   node validacao/extrair-publicados.mjs <pasta-dos-pdfs> <saida.json>
// Requer o utilitário `pdftotext` (poppler). Os PDFs ficam fora do repositório.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const texto = (pdf) => execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const NUM = /\d+[.,]\d{3}/g;
const linhas = (pdf, minimo) => texto(pdf).split('\n')
  .map((l) => (l.match(NUM) || []).map((s) => Number(s.replace(',', '.'))))
  .filter((v) => v.length >= minimo);
const fatiar = (v, tamanhos) => { let i = 0; return tamanhos.map((n) => { const f = v.slice(i, i + n); i += n; return f; }); };
// vetor [avaliador][dança] a partir de uma lista plana avaliador-major (D1 D2 D3 por avaliador)
const porDanca = (plano, avaliadores) => [0, 1, 2].map((d) => Array.from({ length: avaliadores }, (_, a) => plano[a * 3 + d]));

export function dtForcaA(pdf) {
  return linhas(pdf, 44).map((v, i) => {
    const [c, ct, it, itot, h, htot, m, mtot, ind, tpo, reg, fin] = fatiar(v, [9, 1, 15, 1, 9, 1, 3, 1, 1, 1, 1, 1]).map((x) => x);
    return { pos: i + 1, correcaoPorDanca: porDanca(c, 3), interpretacaoPorDanca: porDanca(it, 5), harmoniaPorDanca: porDanca(h, 3), musicaPorDanca: m, ind: ind[0], tpo: tpo[0], reg: reg[0],
      publicado: { correcao: ct[0], interpretacao: itot[0], harmonia: htot[0], musica: mtot[0], total: fin[0] } };
  });
}
export function dtForcaB(pdf) {
  return linhas(pdf, 29).map((v, i) => {
    const [c, ct, it, itot, h, htot, m, mtot, ind, tpo, reg, fin] = fatiar(v, [6, 1, 6, 1, 6, 1, 3, 1, 1, 1, 1, 1]);
    return { pos: i + 1, correcaoPorDanca: porDanca(c, 2), interpretacaoPorDanca: porDanca(it, 2), harmoniaPorDanca: porDanca(h, 2), musicaPorDanca: m, ind: ind[0], tpo: tpo[0], reg: reg[0],
      publicado: { correcao: ct[0], interpretacao: itot[0], harmonia: htot[0], musica: mtot[0], total: fin[0] } };
  });
}
export function entrada(pdf) {
  return linhas(pdf, 5).filter((v) => v.length === 5).map((v, i) => ({ pos: i + 1, avaliadores: v.slice(0, 3), ind: v[3], publicado: { total: v[4] } }));
}
export function rodeio(pdf) {
  return linhas(pdf, 13).filter((v) => v.length === 13).map((v, i) => {
    const [c, ct, it, itot, h, htot, fin] = fatiar(v, [3, 1, 3, 1, 3, 1, 1]);
    return { pos: i + 1, correcaoPorDanca: c.map((x) => [x]), interpretacaoPorDanca: it.map((x) => [x]), harmoniaPorDanca: h.map((x) => [x]), musicaPorDanca: [0, 0, 0], ind: 0, tpo: 0, reg: 0,
      publicado: { correcao: ct[0], interpretacao: itot[0], harmonia: htot[0], musica: 0, total: fin[0] } };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [pasta, saida] = process.argv.slice(2);
  if (!pasta || !saida) { console.error('uso: extrair-publicados.mjs <pasta-dos-pdfs> <saida.json>'); process.exit(2); }
  const f = (n) => join(pasta, n);
  const dados = {
    aviso: 'Notas publicadas pelo Sistema Avaliar, em ordem de classificação publicada, sem identificação das entidades.',
    dt_forca_a_finalissima: dtForcaA(f('Geral-Final-DT-ForcaA.pdf')),
    dt_forca_b_bloco4: dtForcaB(f('Geral-Classificatoria-DT-ForcaB-Bloco4.pdf')),
    entrada_forca_a: entrada(f('Geral-Final-Coreografia-Entrada-ForcaA.pdf')),
    rodeio_adulto: rodeio(f('Geral-Dancas-Grupo-Adulto.pdf')),
  };
  writeFileSync(saida, JSON.stringify(dados, null, 1) + '\n');
  console.log(Object.entries(dados).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k}: ${v.length}`).join('\n'));
}
