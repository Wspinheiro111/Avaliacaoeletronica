// D5 · Recálculo dos resultados publicados (Sistema Avaliar, 39º ENART 2026) com o motor da fase 1, tolerância zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { recalcularTudo, recalcularModalidade, validarModalidade, totais, ErroValidacao } from '../validacao/recalcular-publicados.mjs';
import { dtForcaA, dtForcaB, entrada, rodeio, extrairPasta, ErroExtracao } from '../validacao/extrair-publicados.mjs';

const dados = () => JSON.parse(readFileSync(new URL('./fixtures/publicados-anonimos.json', import.meta.url), 'utf8'));
const CLI = new URL('../validacao/recalcular-publicados.mjs', import.meta.url).pathname;

test('D5: o motor da fase 1 reproduz todos os pontos e todas as colocações publicados (zero divergência)', () => {
  const rel = recalcularTudo(dados());
  assert.deepEqual(rel.map((m) => m.linhas), [20, 8, 39, 3]);
  assert.deepEqual(rel.flatMap((m) => m.achados), []);
});

// P3-008-03: o relatório separa o que vem dos PDFs do que é verificação interna.
test('D5 (P3-008-03): contagens separadas — 191 comparações derivadas do PDF, 3 verificações internas, 70 colocações', () => {
  const t = totais(recalcularTudo(dados()));
  assert.deepEqual(t, { comparacoesPdf: 191, verificacoesInternas: 3, classificacoes: 70, divergencias: 0 });
  const rodeioRel = recalcularTudo(dados()).find((m) => m.chave === 'rodeio_adulto');
  assert.equal(rodeioRel.comparacoesPdf, 12); // 3 grupos × (correção, interpretação, harmonia, total); música não vem do PDF
  assert.equal(rodeioRel.verificacoesInternas, 3);
});

test('D5: a fixture não é identificável: só números e metadados dos arquivos, em ordem publicada', () => {
  const d = dados();
  assert.ok(!/CTG|DTG|PTG|CPF|Entidade|Cidade/i.test(JSON.stringify(d).replace(/Notas publicadas.*?entidades\./, '').replace(/"arquivo":"[^"]*"/g, '')));
  for (const g of d.dt_forca_a_finalissima) {
    assert.equal(g.correcaoPorDanca.length, 3);
    assert.equal(g.interpretacaoPorDanca[0].length, 5);
    assert.equal(g.harmoniaPorDanca[2].length, 3);
  }
  // P3-008-04: cada fonte registra SHA-256, nome, extraídos e excluídos (sem identificar entidades).
  for (const [k, f] of Object.entries(d.fontes)) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.match(f.arquivo, /\.pdf$/);
    assert.equal(f.registros_extraidos, d[k].length);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(d.fontes).map(([k, f]) => [k, [f.registros_extraidos, f.registros_excluidos]])),
    { dt_forca_a_finalissima: [20, 0], dt_forca_b_bloco4: [8, 0], entrada_forca_a: [39, 0], rodeio_adulto: [3, 1] });
  assert.match(d.fontes.rodeio_adulto.exclusoes[0].motivo, /não realizada/);
});

test('D5: o recálculo detecta 0,001 de diferença e troca de colocação (o zero não é vácuo)', () => {
  const d = dados();
  const alterado = structuredClone(d.dt_forca_a_finalissima);
  alterado[4].publicado.interpretacao += 0.001;
  alterado[4].publicado.total += 0.001;
  const r = recalcularModalidade('dt_forca_a_finalissima', alterado);
  assert.ok(r.achados.some((a) => a.tipo === 'pontos' && a.campo === 'interpretacao' && a.linha === 5));
  assert.ok(r.achados.some((a) => a.tipo === 'pontos' && a.campo === 'total' && a.linha === 5));

  const trocado = structuredClone(d.entrada_forca_a);
  [trocado[0], trocado[1]] = [{ ...trocado[1], pos: 1 }, { ...trocado[0], pos: 2 }];
  assert.ok(recalcularModalidade('entrada_forca_a', trocado).achados.some((a) => a.tipo === 'colocacao'));

  const sem = structuredClone(d.dt_forca_b_bloco4);
  sem[2].publicado.total += 0.001;
  assert.ok(recalcularModalidade('dt_forca_b_bloco4', sem).achados.some((a) => a.tipo === 'pontos' && a.campo === 'total'));
});

// ---- P2-008-01: a validação não pode aprovar dados vazios ou incompletos ----
test('D5 (P2-008-01): entrada vazia, modalidade vazia ou ausente é erro, não "zero divergência"', () => {
  assert.throws(() => recalcularTudo({}), ErroValidacao);
  assert.throws(() => recalcularTudo(null), ErroValidacao);
  for (const k of Object.keys(dados()).filter((x) => Array.isArray(dados()[x]))) {
    const d = dados(); d[k] = [];
    assert.throws(() => recalcularTudo(d), (e) => e instanceof ErroValidacao && /vazia/.test(e.message), k);
    const s = dados(); delete s[k];
    assert.throws(() => recalcularTudo(s), ErroValidacao, k);
  }
  assert.throws(() => recalcularModalidade('rodeio_adulto', []), ErroValidacao);
});

test('D5 (P2-008-01): campo ausente, não numérico ou estrutura incompleta é erro (nunca ignorado)', () => {
  const quebrar = (k, fn) => { const d = dados(); fn(d[k]); return d; };
  const casos = [
    ['dt_forca_a_finalissima', (l) => { delete l[2].publicado.total; }, /publicado\.total/],
    ['dt_forca_a_finalissima', (l) => { delete l[0].publicado.musica; }, /publicado\.musica/],
    ['dt_forca_a_finalissima', (l) => { l[1].publicado.harmonia = 'x'; }, /publicado\.harmonia/],
    ['dt_forca_a_finalissima', (l) => { delete l[3].correcaoPorDanca; }, /correcaoPorDanca/],
    ['dt_forca_a_finalissima', (l) => { l[3].interpretacaoPorDanca[1].pop(); }, /interpretacaoPorDanca/],
    ['dt_forca_a_finalissima', (l) => { l[3].harmoniaPorDanca[0][0] = NaN; }, /harmoniaPorDanca/],
    ['dt_forca_a_finalissima', (l) => { delete l[4].musicaPorDanca; }, /musicaPorDanca/],
    ['dt_forca_a_finalissima', (l) => { delete l[5].tpo; }, /tpo/],
    ['dt_forca_b_bloco4', (l) => { l[0].correcaoPorDanca[0].push(3); }, /correcaoPorDanca/],
    ['entrada_forca_a', (l) => { l[0].avaliadores.pop(); }, /avaliadores/],
    ['entrada_forca_a', (l) => { delete l[0].ind; }, /\.ind/],
    ['entrada_forca_a', (l) => { delete l[0].publicado; }, /publicado/],
    ['rodeio_adulto', (l) => { l[0].publicado.correcao = undefined; }, /publicado\.correcao/],
    ['rodeio_adulto', (l) => { l[1].correcaoPorDanca[0] = [3, 3]; }, /correcaoPorDanca/],
  ];
  for (const [k, fn, re] of casos) assert.throws(() => recalcularTudo(quebrar(k, fn)), (e) => e instanceof ErroValidacao && re.test(e.message), `${k} ${re}`);
});

test('D5 (P2-008-01): as fontes (SHA-256 e contagens) são obrigatórias e precisam bater com os dados', () => {
  const semFontes = dados(); delete semFontes.fontes;
  assert.throws(() => recalcularTudo(semFontes), (e) => /fontes ausentes/.test(e.message));
  const contagem = dados(); contagem.fontes.entrada_forca_a.registros_extraidos = 40;
  assert.throws(() => recalcularTudo(contagem), (e) => /declara 40/.test(e.message));
  const sha = dados(); sha.fontes.rodeio_adulto.sha256 = 'abc';
  assert.throws(() => recalcularTudo(sha), (e) => /sem sha256/.test(e.message));
});

test('D5 (P2-008-01): o comando falha (≠0) com entrada vazia ou incompleta e passa com a fixture íntegra', () => {
  const dir = mkdtempSync(join(tmpdir(), 'w9d5-'));
  const roda = (obj) => { const f = join(dir, 'e.json'); writeFileSync(f, JSON.stringify(obj)); return spawnSync(process.execPath, [CLI, f], { encoding: 'utf8' }); };
  const vazio = roda({}); assert.equal(vazio.status, 3); assert.match(vazio.stderr, /ErroValidacao/);
  const incompleto = dados(); delete incompleto.dt_forca_a_finalissima[0].publicado.total;
  assert.equal(roda(incompleto).status, 3);
  const ok = roda(dados()); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /191 comparações derivadas do PDF \+ 3 verificações internas \+ 70 colocações; 0 divergência/);
  const diverge = dados(); diverge.entrada_forca_a[0].publicado.total += 0.001;
  assert.equal(roda(diverge).status, 1);
});

// ---- P2-008-02: a colocação publicada é lida do PDF, a estrutura é exata ----
test('D5 (P2-008-02): colocações publicadas inválidas na entrada são recusadas (duplicadas fora de empate, ausentes, fora da faixa)', () => {
  const d = dados();
  for (const alterar of [(l) => { l[3].pos = 99; }, (l) => { l[0].pos = 2; }, (l) => { delete l[1].pos; }, (l) => { l[2].pos = 1.5; }, (l) => { l[5].pos = 0; }]) {
    const c = structuredClone(d.dt_forca_a_finalissima); alterar(c);
    assert.ok(validarModalidade('dt_forca_a_finalissima', c).length > 0);
  }
  // Colocação publicada ≠ colocação recalculada continua sendo um achado, agora sem depender da ordem do arquivo.
  const embaralhado = structuredClone(d.dt_forca_a_finalissima).reverse();
  assert.ok(recalcularModalidade('dt_forca_a_finalissima', embaralhado).achados.length === 0, 'a ordem das linhas não decide a colocação: vale o `pos` lido do PDF');
});

// Texto sintético no layout do pdftotext (-layout): colocação sozinha ou na linha de dados, números com 3 casas.
const fmt = (x, v = '.') => x.toFixed(3).replace('.', v);
const numerosDe = (r, tipo) => {
  if (tipo === 'A') return [...r.correcaoPorDanca[0].flatMap((_, a) => r.correcaoPorDanca.map((d) => d[a])), r.publicado.correcao, ...r.interpretacaoPorDanca[0].flatMap((_, a) => r.interpretacaoPorDanca.map((d) => d[a])), r.publicado.interpretacao, ...r.harmoniaPorDanca[0].flatMap((_, a) => r.harmoniaPorDanca.map((d) => d[a])), r.publicado.harmonia, ...r.musicaPorDanca, r.publicado.musica, r.ind, r.tpo, r.reg, r.publicado.total];
  if (tipo === 'B') return numerosDe(r, 'A');
  if (tipo === 'E') return [...r.avaliadores, r.ind, r.publicado.total];
  return [...r.correcaoPorDanca.map((d) => d[0]), r.publicado.correcao, ...r.interpretacaoPorDanca.map((d) => d[0]), r.publicado.interpretacao, ...r.harmoniaPorDanca.map((d) => d[0]), r.publicado.harmonia, r.publicado.total];
};
const textoDe = (linhas, tipo, { colocacaoSozinha = false, mexer = (v) => v, v = '.' } = {}) => ['#  Entidade  Cidade', ...linhas.flatMap((r, i) => {
  const nums = mexer(numerosDe(r, tipo), i).map((x) => fmt(x, v)).join(' ');
  return colocacaoSozinha ? [`${r.pos}`, `        NOME DA ENTIDADE   CIDADE  7   ${nums}`] : [`${r.pos}   NOME DA ENTIDADE   CIDADE  7   ${nums}`];
})].join('\n');
const A = () => dados().dt_forca_a_finalissima.slice(0, 5).map((r, i) => ({ ...r, pos: i + 1 }));

test('D5 (P2-008-02): o extrator lê colocação e números do layout, com a colocação na linha ou sozinha', () => {
  const linhas = A();
  for (const opc of [{}, { colocacaoSozinha: true }, { v: ',' }]) {
    const { registros, excluidos } = dtForcaA(textoDe(linhas, 'A', opc));
    assert.deepEqual(registros.map((r) => r.pos), [1, 2, 3, 4, 5]); assert.deepEqual(excluidos, []);
    assert.deepEqual(registros[3].publicado, linhas[3].publicado); assert.deepEqual(registros[3].interpretacaoPorDanca, linhas[3].interpretacaoPorDanca);
  }
});

test('D5 (P2-008-02): o extrator recusa coluna a mais ou a menos (Força A exatamente 44, Força B exatamente 29)', () => {
  const linhas = A();
  assert.throws(() => dtForcaA(textoDe(linhas, 'A', { mexer: (v, i) => (i === 2 ? [...v, 3.0] : v) })), (e) => e instanceof ErroExtracao && /45 colunas.*44/.test(e.message));
  assert.throws(() => dtForcaA(textoDe(linhas, 'A', { mexer: (v, i) => (i === 2 ? v.slice(1) : v) })), (e) => /43 colunas/.test(e.message));
  assert.deepEqual(dtForcaB(textoDe(dados().dt_forca_b_bloco4.slice(0, 3), 'B')).registros.map((r) => r.pos), [1, 2, 3]);
  assert.throws(() => dtForcaB(textoDe(linhas, 'A')), (e) => /44 colunas.*exatamente 29/.test(e.message), 'linha da Força A (44) no leitor da Força B');
});

test('D5 (P2-008-02): o extrator recusa texto vazio, colocação ausente, fora de ordem ou que não bate com as linhas', () => {
  assert.throws(() => dtForcaA(''), (e) => e instanceof ErroExtracao && /nenhuma linha/.test(e.message));
  assert.throws(() => dtForcaA('#  Entidade\nsem notas aqui'), ErroExtracao);
  const linhas = A();
  const semColocacao = textoDe(linhas, 'A').replace(/^3 {3}/m, '    ');
  assert.throws(() => dtForcaA(semColocacao), (e) => /4 colocações lidas para 5 linhas/.test(e.message));
  const foraDeOrdem = textoDe(linhas.map((r, i) => ({ ...r, pos: [1, 2, 3, 2, 5][i] })), 'A');
  assert.throws(() => dtForcaA(foraDeOrdem), (e) => /fora de ordem/.test(e.message));
  const naoComecaEmUm = textoDe(linhas.map((r) => ({ ...r, pos: r.pos + 1 })), 'A');
  assert.throws(() => dtForcaA(naoComecaEmUm), (e) => /não 1/.test(e.message));
  const salto = textoDe(linhas.map((r, i) => ({ ...r, pos: i === 4 ? 9 : r.pos })), 'A');
  assert.throws(() => dtForcaA(salto), (e) => /maior que/.test(e.message));
});

test('D5 (P2-008-02): entrada e rodeio — exclusão só do grupo zerado, declarada; qualquer outra linha estranha interrompe', () => {
  const E = dados().entrada_forca_a.slice(0, 4);
  assert.deepEqual(entrada(textoDe(E, 'E')).registros.map((r) => r.pos), [1, 2, 3, 4]);
  assert.throws(() => entrada(textoDe(E, 'E', { mexer: (v, i) => (i === 1 ? v.slice(0, 4) : v) })), (e) => /4 colunas.*5/.test(e.message));
  const R = dados().rodeio_adulto;
  const zerada = '    CTG DESISTENTE   CIDADE   1ª   0,000   0,000   0,000   0,000';
  const r = rodeio([textoDe(R, 'R', { v: ',' }), zerada].join('\n'));
  assert.equal(r.registros.length, 3); assert.equal(r.excluidos.length, 1); assert.match(r.excluidos[0].motivo, /não realizada/);
  // Linha com 4 colunas e valores ≠ 0 não é exclusão justificada: interrompe.
  assert.throws(() => rodeio([textoDe(R, 'R', { v: ',' }), '    CTG X   1ª   9,000   3,000   2,000   1,000'].join('\n')), ErroExtracao);
  // A linha zerada só é aceita no rodeio; na Força A é erro de coluna.
  assert.throws(() => dtForcaA([textoDe(A(), 'A'), zerada].join('\n')), ErroExtracao);
});

// Com os PDFs originais disponíveis (fora do repositório): reextrai e compara com a fixture e com os SHA-256 registrados.
test('D5 (P3-008-04): reextração dos PDFs originais reproduz a fixture, os SHA-256 e as contagens', { skip: !process.env.W9_D5_PDFS && 'defina W9_D5_PDFS=<pasta com os 4 PDFs> para reextrair' }, () => {
  assert.deepEqual(extrairPasta(process.env.W9_D5_PDFS), dados());
});
