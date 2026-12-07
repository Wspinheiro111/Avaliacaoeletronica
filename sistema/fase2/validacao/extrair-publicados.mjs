// D5 · Extrai das planilhas de resultado publicadas (PDF do Sistema Avaliar) SOMENTE os números, na ordem
// publicada, sem nome de entidade, cidade nem RT. Uso:
//   node validacao/extrair-publicados.mjs <pasta-dos-pdfs> <saida.json>
// Requer o utilitário `pdftotext` (poppler). Os PDFs ficam fora do repositório.
//
// Rodada 1 (P2-008-02 / P3-008-04): a extração é ESTRITA. Cada linha de dados precisa ter exatamente o número
// de colunas numéricas da modalidade (nem a mais, nem a menos); a colocação é LIDA do PDF (não deduzida da
// ordem das linhas) e conferida contra a quantidade de linhas; qualquer exclusão é declarada e justificada;
// cada PDF entra no JSON com SHA-256, tamanho e contagens extraídos/excluídos. Qualquer desvio interrompe a
// extração com ErroExtracao, em vez de produzir um conjunto parcial que pareça completo.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export class ErroExtracao extends Error { constructor(msg) { super(msg); this.name = 'ErroExtracao'; } }

export const COLUNAS = { dt_forca_a_finalissima: 44, dt_forca_b_bloco4: 29, entrada_forca_a: 5, rodeio_adulto: 13 };
const NUM = /\d+[.,]\d{3}/g;
const numeros = (l) => (l.match(NUM) || []).map((s) => Number(s.replace(',', '.')));
// Colocação publicada: inteiro no começo da linha (até 3 espaços de recuo), sozinho ou seguido de texto.
// "24º" (cabeçalho), datas "22/11/2026" e linhas de números não casam.
const COLOCACAO = /^ {0,3}(\d{1,3})(?=\s|$)/;
const fatiar = (v, tamanhos) => { let i = 0; return tamanhos.map((n) => { const f = v.slice(i, i + n); i += n; return f; }); };
// vetor [dança][avaliador] a partir de uma lista plana avaliador-major (D1 D2 D3 por avaliador)
const porDanca = (plano, avaliadores) => [0, 1, 2].map((d) => Array.from({ length: avaliadores }, (_, a) => plano[a * 3 + d]));

export const textoDoPdf = (pdf) => execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// Lê as linhas de dados e as colocações. `exclusoes` descreve linhas que o PDF traz mas que não são resultado
// (ex.: grupo que não se apresentou, todas as notas 0,000); só entram as que a modalidade declara.
function lerTabela(texto, chave, { permitirZeradas = false } = {}) {
  const colunas = COLUNAS[chave];
  const dados = [], excluidos = [], colocacoes = [];
  for (const l of texto.split('\n')) {
    const v = numeros(l);
    const m = COLOCACAO.exec(l);
    if (!v.length) { if (m) colocacoes.push(Number(m[1])); continue; }
    // Grupo que não se apresentou: o PDF traz só zeros (sem notas individuais). Exclusão declarada, nunca silenciosa.
    if (permitirZeradas && v.every((x) => x === 0)) { excluidos.push({ motivo: 'apresentação não realizada: todas as notas publicadas são 0,000', quantidade: 1 }); continue; }
    if (v.length !== colunas) throw new ErroExtracao(`${chave}: linha com ${v.length} colunas numéricas (esperado exatamente ${colunas}).`);
    dados.push({ v });
    if (m) colocacoes.push(Number(m[1]));
  }
  return { dados, colocacoes, excluidos };
}
function conferirColocacoes(chave, colocacoes, n) {
  if (!n) throw new ErroExtracao(`${chave}: nenhuma linha de dados encontrada no PDF.`);
  if (colocacoes.length !== n) throw new ErroExtracao(`${chave}: ${colocacoes.length} colocações lidas para ${n} linhas de dados.`);
  if (colocacoes[0] !== 1) throw new ErroExtracao(`${chave}: a primeira colocação lida é ${colocacoes[0]}, não 1.`);
  for (let i = 1; i < n; i++) {
    if (colocacoes[i] < colocacoes[i - 1]) throw new ErroExtracao(`${chave}: colocações fora de ordem na linha ${i + 1} (${colocacoes[i - 1]} → ${colocacoes[i]}).`);
    if (colocacoes[i] > i + 1) throw new ErroExtracao(`${chave}: colocação ${colocacoes[i]} maior que a quantidade de linhas anteriores + 1.`);
  }
}

const dt = (chave, tam, avaliadoresC, avaliadoresI, avaliadoresH) => (texto) => {
  const { dados, colocacoes, excluidos } = lerTabela(texto, chave);
  conferirColocacoes(chave, colocacoes, dados.length);
  const registros = dados.map(({ v }, i) => {
    const [c, ct, it, itot, h, htot, m, mtot, ind, tpo, reg, fin] = fatiar(v, tam);
    return { pos: colocacoes[i], correcaoPorDanca: porDanca(c, avaliadoresC), interpretacaoPorDanca: porDanca(it, avaliadoresI), harmoniaPorDanca: porDanca(h, avaliadoresH), musicaPorDanca: m, ind: ind[0], tpo: tpo[0], reg: reg[0],
      publicado: { correcao: ct[0], interpretacao: itot[0], harmonia: htot[0], musica: mtot[0], total: fin[0] } };
  });
  return { registros, excluidos };
};
export const dtForcaA = dt('dt_forca_a_finalissima', [9, 1, 15, 1, 9, 1, 3, 1, 1, 1, 1, 1], 3, 5, 3);
export const dtForcaB = dt('dt_forca_b_bloco4', [6, 1, 6, 1, 6, 1, 3, 1, 1, 1, 1, 1], 2, 2, 2);
export function entrada(texto) {
  const { dados, colocacoes, excluidos } = lerTabela(texto, 'entrada_forca_a');
  conferirColocacoes('entrada_forca_a', colocacoes, dados.length);
  return { registros: dados.map(({ v }, i) => ({ pos: colocacoes[i], avaliadores: v.slice(0, 3), ind: v[3], publicado: { total: v[4] } })), excluidos };
}
export function rodeio(texto) {
  const { dados, colocacoes, excluidos } = lerTabela(texto, 'rodeio_adulto', { permitirZeradas: true });
  conferirColocacoes('rodeio_adulto', colocacoes, dados.length);
  return {
    registros: dados.map(({ v }, i) => {
      const [c, ct, it, itot, h, htot, fin] = fatiar(v, [3, 1, 3, 1, 3, 1, 1]);
      // O Rodeio não tem música nem desconto: o PDF não traz esses campos, e o recálculo os trata como 0.
      return { pos: colocacoes[i], correcaoPorDanca: c.map((x) => [x]), interpretacaoPorDanca: it.map((x) => [x]), harmoniaPorDanca: h.map((x) => [x]), musicaPorDanca: [0, 0, 0], ind: 0, tpo: 0, reg: 0,
        publicado: { correcao: ct[0], interpretacao: itot[0], harmonia: htot[0], total: fin[0] } };
    }),
    excluidos,
  };
}

const sha256 = (pdf) => createHash('sha256').update(readFileSync(pdf)).digest('hex');
const ARQUIVOS = {
  dt_forca_a_finalissima: ['Geral-Final-DT-ForcaA.pdf', dtForcaA],
  dt_forca_b_bloco4: ['Geral-Classificatoria-DT-ForcaB-Bloco4.pdf', dtForcaB],
  entrada_forca_a: ['Geral-Final-Coreografia-Entrada-ForcaA.pdf', entrada],
  rodeio_adulto: ['Geral-Dancas-Grupo-Adulto.pdf', rodeio],
};
export function extrairPasta(pasta) {
  const saida = { aviso: 'Notas publicadas pelo Sistema Avaliar, em ordem de classificação publicada, sem identificação das entidades.', fontes: {} };
  for (const [chave, [arquivo, fn]] of Object.entries(ARQUIVOS)) {
    const pdf = join(pasta, arquivo);
    const { registros, excluidos } = fn(textoDoPdf(pdf));
    saida[chave] = registros;
    saida.fontes[chave] = { arquivo: basename(pdf), sha256: sha256(pdf), bytes: readFileSync(pdf).length, registros_extraidos: registros.length, registros_excluidos: excluidos.reduce((s, e) => s + e.quantidade, 0), exclusoes: excluidos };
  }
  return saida;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [pasta, destino] = process.argv.slice(2);
  if (!pasta || !destino) { console.error('uso: extrair-publicados.mjs <pasta-dos-pdfs> <saida.json>'); process.exit(2); }
  try {
    const dados = extrairPasta(pasta);
    writeFileSync(destino, JSON.stringify(dados, null, 1) + '\n');
    for (const [k, f] of Object.entries(dados.fontes)) console.log(`${k}: ${f.registros_extraidos} extraídos, ${f.registros_excluidos} excluídos · ${f.arquivo} sha256=${f.sha256}`);
  } catch (e) { console.error(`${e.name}: ${e.message}`); process.exit(3); }
}
