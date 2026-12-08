// D5 · Recalcula, com o motor da fase 1 (calculo.js e classificacao.js, sem alteração), os resultados já
// publicados e compara ponto a ponto e colocação a colocação. Tolerância zero. Divergência é achado para a
// comissão: nenhuma regra é alterada para caber no publicado.
//
// Rodada 1 (P2-008-01 / P3-008-03): ANTES de recalcular, a entrada é validada contra o esquema de cada
// modalidade (campos obrigatórios, dimensões, números finitos, colocações inteiras e coerentes, contagem
// conferida com a das fontes). Faltou campo, modalidade vazia ou estrutura incompleta → ErroValidacao, nunca
// "zero divergência". O relatório separa o que veio dos PDFs do que é verificação interna.
import { readFileSync } from 'node:fs';
import { EXCLUSOES_ESPERADAS } from './extrair-publicados.mjs';

// Manifesto de referência, versionado à parte: independe do JSON de entrada. Fixa, por relatório, o arquivo, o SHA-256,
// o tamanho e as quantidades esperadas de registros e de exclusões. Perder um registro E reduzir a contagem declarada no
// próprio JSON não passa: a quantidade esperada vem daqui.
export const MANIFESTO = JSON.parse(readFileSync(new URL('./manifesto-referencia-d5.json', import.meta.url), 'utf8'));
import { notaFinal, agregar } from '../../fase1/src/calculo.js';
import { ordenar } from '../../fase1/src/classificacao.js';

export class ErroValidacao extends Error {
  constructor(problemas) { super(problemas.join('\n')); this.name = 'ErroValidacao'; this.problemas = problemas; }
}

const milesimos = (x) => Math.round(x * 1000);
// Números publicados nunca são negativos nestes relatórios (descontos entram como valor positivo).
const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const inteiro = (x, min) => Number.isInteger(x) && x >= min;

// tipo → esquema. `dim` = [danças, avaliadores]; `publicados` = campos que o PDF traz e que são comparados.
export const ESQUEMAS = {
  dt_forca_a_finalissima: { nome: 'Danças Tradicionais Força A (Finalíssima)', tipo: 'dt', dim: { correcaoPorDanca: [3, 3], interpretacaoPorDanca: [3, 5], harmoniaPorDanca: [3, 3] }, publicados: ['correcao', 'interpretacao', 'harmonia', 'musica', 'total'] },
  dt_forca_b_bloco4: { nome: 'Danças Tradicionais Força B (Bloco 4)', tipo: 'dt', dim: { correcaoPorDanca: [3, 2], interpretacaoPorDanca: [3, 2], harmoniaPorDanca: [3, 2] }, publicados: ['correcao', 'interpretacao', 'harmonia', 'musica', 'total'] },
  entrada_forca_a: { nome: 'Coreografia de Entrada Força A', tipo: 'entrada', publicados: ['total'] },
  rodeio_adulto: { nome: 'Rodeio · Danças Grupo Adulto', tipo: 'dt', dim: { correcaoPorDanca: [3, 1], interpretacaoPorDanca: [3, 1], harmoniaPorDanca: [3, 1] }, publicados: ['correcao', 'interpretacao', 'harmonia', 'total'], musicaNaoAplicavel: true },
};

export function validarModalidade(chave, linhas) {
  const e = ESQUEMAS[chave], p = [], onde = (i, c) => `${chave}[${i}].${c}`;
  if (!e) return [`${chave}: modalidade desconhecida.`];
  if (!Array.isArray(linhas) || linhas.length === 0) return [`${chave}: modalidade ausente ou vazia (nada a recalcular não é "zero divergência").`];
  linhas.forEach((l, i) => {
    if (!l || typeof l !== 'object') { p.push(`${chave}[${i}]: registro inválido.`); return; }
    if (!Number.isInteger(l.pos) || l.pos < 1 || l.pos > linhas.length) p.push(`${onde(i, 'pos')}: colocação publicada ausente ou fora de 1..${linhas.length} (${l.pos}).`);
    if (!l.publicado || typeof l.publicado !== 'object') p.push(`${onde(i, 'publicado')}: ausente.`);
    else for (const c of e.publicados) if (!num(l.publicado[c])) p.push(`${onde(i, 'publicado.' + c)}: campo obrigatório ausente ou não numérico.`);
    if (e.tipo === 'entrada') {
      if (!Array.isArray(l.avaliadores) || l.avaliadores.length !== 3 || !l.avaliadores.every(num)) p.push(`${onde(i, 'avaliadores')}: esperados 3 números.`);
      if (!num(l.ind)) p.push(`${onde(i, 'ind')}: desconto ausente ou não numérico.`);
    } else {
      for (const [campo, [d, a]] of Object.entries(e.dim)) {
        const v = l[campo];
        if (!Array.isArray(v) || v.length !== d || !v.every((x) => Array.isArray(x) && x.length === a && x.every(num))) p.push(`${onde(i, campo)}: esperado ${d} danças × ${a} avaliador(es), com números.`);
      }
      if (!Array.isArray(l.musicaPorDanca) || l.musicaPorDanca.length !== 3 || !l.musicaPorDanca.every(num)) p.push(`${onde(i, 'musicaPorDanca')}: esperados 3 números.`);
      for (const c of ['ind', 'tpo', 'reg']) if (!num(l[c])) p.push(`${onde(i, c)}: ausente ou não numérico.`);
    }
  });
  // Colocações publicadas: a primeira é 1 e cada uma é no máximo (posição na lista ordenada) — empate permitido.
  const ordenadas = linhas.map((l) => l && l.pos).filter(Number.isInteger).sort((a, b) => a - b);
  if (!p.length) ordenadas.forEach((v, i) => { if (v > i + 1 || (i === 0 && v !== 1)) p.push(`${chave}: colocações publicadas incoerentes (${ordenadas.join(',')}).`); });
  return p;
}

function recalcularLinha(l) {
  if (l.avaliadores) return { total: Math.round((agregar(l.avaliadores, 'soma') - l.ind) * 1000) / 1000 }; // entrada: soma dos avaliadores menos desconto
  return notaFinal(l);
}

// Retorna contagens separadas: comparacoesPdf (campo publicado × recalculado), verificacoesInternas (itens que o
// PDF não traz, como "música não aplicável" no Rodeio) e classificacoes (colocação publicada × recalculada).
export function recalcularModalidade(chave, linhas) {
  const problemas = validarModalidade(chave, linhas);
  if (problemas.length) throw new ErroValidacao(problemas);
  const e = ESQUEMAS[chave], achados = [];
  let comparacoesPdf = 0, verificacoesInternas = 0;
  const resultados = linhas.map((l) => {
    const r = recalcularLinha(l);
    for (const c of e.publicados) {
      comparacoesPdf++;
      if (!num(r[c])) achados.push({ tipo: 'sem_recalculo', modalidade: e.nome, linha: l.pos, campo: c });
      else if (milesimos(l.publicado[c]) !== milesimos(r[c])) achados.push({ tipo: 'pontos', modalidade: e.nome, linha: l.pos, campo: c, publicado: l.publicado[c], recalculado: r[c], diferenca: Math.round((r[c] - l.publicado[c]) * 1000) / 1000 });
    }
    if (e.musicaNaoAplicavel) { verificacoesInternas++; if (r.musica !== 0) achados.push({ tipo: 'interno', modalidade: e.nome, linha: l.pos, campo: 'musica', esperado: 0, recalculado: r.musica }); }
    return { id: String(l.pos), resultado: r };
  });
  // O desempate da fase 1 usa total, correção, interpretação, harmonia e música; a entrada só tem o total.
  const ranking = ordenar(resultados.map((x) => ({ ...x, resultado: { correcao: 0, interpretacao: 0, harmonia: 0, musica: 0, ...x.resultado } })));
  let classificacoes = 0;
  for (const r of ranking) {
    classificacoes++;
    const publicada = Number(r.id);
    if (r.posicao !== publicada) achados.push({ tipo: 'colocacao', modalidade: e.nome, linha: publicada, publicado: publicada, recalculado: r.posicao, empate: r.empate });
    else if (r.empate) achados.push({ tipo: 'empate_nao_resolvido', modalidade: e.nome, linha: publicada, posicao: r.posicao });
  }
  return { modalidade: e.nome, chave, linhas: linhas.length, comparacoesPdf, verificacoesInternas, classificacoes, achados };
}

// Metadados de uma fonte: validados por inteiro e contra o manifesto (independente do JSON).
export function validarFonte(chave, f, ref) {
  const p = [], at = (c) => `${chave}.fontes.${c}`;
  if (!f || typeof f !== 'object') return [`${chave}: fonte ausente.`];
  if (typeof f.arquivo !== 'string' || !/^[\w.-]+\.pdf$/.test(f.arquivo)) p.push(`${at('arquivo')}: nome do arquivo ausente ou inválido.`);
  if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) p.push(`${at('sha256')}: SHA-256 ausente ou inválido.`);
  if (!inteiro(f.bytes, 1)) p.push(`${at('bytes')}: tamanho ausente ou não positivo.`);
  if (!inteiro(f.registros_extraidos, 1)) p.push(`${at('registros_extraidos')}: inteiro positivo esperado.`);
  if (!inteiro(f.registros_excluidos, 0)) p.push(`${at('registros_excluidos')}: inteiro não negativo esperado (${f.registros_excluidos}).`);
  if (!Array.isArray(f.exclusoes)) p.push(`${at('exclusoes')}: lista de justificativas ausente.`);
  else {
    for (const [i, x] of f.exclusoes.entries()) {
      if (!x || typeof x.motivo !== 'string' || !x.motivo.trim()) p.push(`${at('exclusoes')}[${i}]: justificativa ausente.`);
      if (!x || !inteiro(x.quantidade, 1)) p.push(`${at('exclusoes')}[${i}]: quantidade inválida.`);
    }
    const soma = f.exclusoes.reduce((t, x) => t + (x && Number.isInteger(x.quantidade) ? x.quantidade : 0), 0);
    if (inteiro(f.registros_excluidos, 0) && soma !== f.registros_excluidos) p.push(`${at('exclusoes')}: as justificativas somam ${soma}, mas registros_excluidos é ${f.registros_excluidos}.`);
  }
  if (!ref) { p.push(`${chave}: sem entrada no manifesto de referência.`); return p; }
  for (const c of ['arquivo', 'sha256', 'bytes', 'registros_extraidos', 'registros_excluidos']) if (f[c] !== ref[c]) p.push(`${at(c)}: ${JSON.stringify(f[c])} difere do manifesto de referência (${JSON.stringify(ref[c])}).`);
  if (Array.isArray(f.exclusoes) && JSON.stringify(f.exclusoes) !== JSON.stringify(ref.exclusoes)) p.push(`${at('exclusoes')}: difere do manifesto de referência.`);
  return p;
}

export function recalcularTudo(dados, manifesto = MANIFESTO) {
  const problemas = [];
  if (!dados || typeof dados !== 'object') throw new ErroValidacao(['entrada inválida: objeto esperado.']);
  const fontes = dados.fontes;
  if (!fontes || typeof fontes !== 'object') problemas.push('fontes ausentes: o JSON precisa trazer, por modalidade, nome, SHA-256, tamanho e contagens.');
  for (const k of Object.keys(ESQUEMAS)) {
    const ref = manifesto?.fontes?.[k];
    problemas.push(...validarModalidade(k, dados[k]));
    if (fontes) problemas.push(...validarFonte(k, fontes[k], ref));
    if (ref && Array.isArray(dados[k]) && dados[k].length !== ref.registros_extraidos) problemas.push(`${k}: ${dados[k].length} linhas na entrada, mas o manifesto de referência exige ${ref.registros_extraidos}.`);
    if (ref && ref.registros_excluidos !== EXCLUSOES_ESPERADAS[k]) problemas.push(`${k}: o manifesto declara ${ref.registros_excluidos} exclusão(ões), mas o relatório admite ${EXCLUSOES_ESPERADAS[k]}.`);
  }
  if (problemas.length) throw new ErroValidacao(problemas);
  return Object.keys(ESQUEMAS).map((k) => recalcularModalidade(k, dados[k]));
}

export const totais = (rel) => ({
  comparacoesPdf: rel.reduce((s, m) => s + m.comparacoesPdf, 0),
  verificacoesInternas: rel.reduce((s, m) => s + m.verificacoesInternas, 0),
  classificacoes: rel.reduce((s, m) => s + m.classificacoes, 0),
  divergencias: rel.reduce((s, m) => s + m.achados.length, 0),
});

if (import.meta.url === `file://${process.argv[1]}`) {
  let rel;
  try { rel = recalcularTudo(JSON.parse(readFileSync(process.argv[2], 'utf8'))); }
  catch (e) { console.error(`${e.name}: ${e.message}`); process.exit(e instanceof ErroValidacao ? 3 : 2); }
  for (const m of rel) console.log(`${m.modalidade}: ${m.linhas} linhas · ${m.comparacoesPdf} comparações com o PDF · ${m.verificacoesInternas} verificações internas · ${m.classificacoes} colocações · ${m.achados.length} divergência(s)`);
  const t = totais(rel);
  console.log(`TOTAL: ${t.comparacoesPdf} comparações derivadas do PDF + ${t.verificacoesInternas} verificações internas + ${t.classificacoes} colocações; ${t.divergencias} divergência(s)`);
  for (const a of rel.flatMap((m) => m.achados)) console.log(JSON.stringify(a));
  if (t.comparacoesPdf === 0) { console.error('Nenhuma comparação foi feita: resultado inválido.'); process.exit(3); }
  process.exit(t.divergencias ? 1 : 0);
}
