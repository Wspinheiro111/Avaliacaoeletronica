// D5 · Recálculo dos resultados publicados (Sistema Avaliar, 39º ENART 2026) com o motor da fase 1, tolerância zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { recalcularTudo, recalcularModalidade, validarModalidade, validarFonte, totais, ErroValidacao, MANIFESTO } from '../validacao/recalcular-publicados.mjs';
import { dtForcaA, dtForcaB, entrada, rodeio, extrairPasta, ErroExtracao, EXCLUSOES_ESPERADAS } from '../validacao/extrair-publicados.mjs';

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
  assert.throws(() => recalcularTudo(contagem), (e) => /registros_extraidos.*difere do manifesto/.test(e.message));
  const sha = dados(); sha.fontes.rodeio_adulto.sha256 = 'abc';
  assert.throws(() => recalcularTudo(sha), (e) => /SHA-256 ausente ou inválido/.test(e.message));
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

// ---- Rodada 2 de auditoria (a88af74): os contraexemplos do auditor ----
const roda = (obj) => { const dir = mkdtempSync(join(tmpdir(), 'w9d5-')); const f = join(dir, 'e.json'); writeFileSync(f, JSON.stringify(obj)); return spawnSync(process.execPath, [CLI, f], { encoding: 'utf8' }); };

test('D5 (P2-008-01 r2): perder o último grupo da Entrada e reduzir a contagem do próprio JSON (mantendo o SHA) é recusado pelo manifesto independente', () => {
  const d = dados();
  d.entrada_forca_a.pop(); d.fontes.entrada_forca_a.registros_extraidos = 38;
  assert.throws(() => recalcularTudo(d), (e) => e instanceof ErroValidacao && /registros_extraidos.*difere do manifesto/.test(e.message) && /38 linhas.*exige 39/.test(e.message));
  const r = roda(d); assert.equal(r.status, 3); assert.match(r.stderr, /ErroValidacao/);
  // O mesmo para qualquer modalidade, e para excesso.
  for (const k of ['dt_forca_a_finalissima', 'dt_forca_b_bloco4', 'rodeio_adulto']) {
    const x = dados(); x[k].pop(); x.fontes[k].registros_extraidos--;
    assert.throws(() => recalcularTudo(x), ErroValidacao, k);
  }
  const mais = dados(); mais.entrada_forca_a.push({ ...mais.entrada_forca_a[0], pos: 40 }); mais.fontes.entrada_forca_a.registros_extraidos = 40;
  assert.throws(() => recalcularTudo(mais), ErroValidacao);
  assert.deepEqual(Object.fromEntries(Object.entries(MANIFESTO.fontes).map(([k, f]) => [k, [f.registros_extraidos, f.registros_excluidos]])), { dt_forca_a_finalissima: [20, 0], dt_forca_b_bloco4: [8, 0], entrada_forca_a: [39, 0], rodeio_adulto: [3, 1] });
  assert.equal(roda(dados()).status, 0);
});

const zerada4 = '    CTG DESISTENTE   CIDADE   1ª   0,000   0,000   0,000   0,000';
const textoRodeio = (extra = []) => [textoDe(dados().rodeio_adulto, 'R', { v: ',' }), ...extra].join('\n');
test('D5 (P2-008-02 r2): só o formato específico da desistência do Rodeio é exclusão; linhas zeradas incompletas ou extras interrompem', () => {
  assert.equal(rodeio(textoRodeio([zerada4])).excluidos.length, 1);
  for (const linha of ['    CTG X   0,000', '    CTG X   0,000   0,000', '    CTG X   0,000   0,000   0,000', '    CTG X   ' + Array(13).fill('0,000').join('   '), '5   CTG X   0,000   0,000   0,000   0,000']) {
    assert.throws(() => rodeio(textoRodeio([zerada4, linha])), (e) => e instanceof ErroExtracao && /linha zerada|colocações/.test(e.message), linha);
    assert.throws(() => rodeio(textoRodeio([linha])), ErroExtracao, 'sozinha: ' + linha);
  }
  // Contraexemplo do auditor: duas linhas com um único 0,000, somadas aos três resultados válidos.
  assert.throws(() => rodeio(textoRodeio(['    X   0,000', '    Y   0,000'])), ErroExtracao);
  // Duas desistências no formato correto também não: o relatório tem exatamente 1.
  assert.throws(() => rodeio(textoRodeio([zerada4, zerada4])), (e) => /2 exclusão\(ões\).*exatamente 1/.test(e.message));
  // E nenhuma desistência onde o relatório tem uma também é inconsistente.
  assert.throws(() => rodeio(textoRodeio()), (e) => /0 exclusão\(ões\).*exatamente 1/.test(e.message));
  assert.equal(EXCLUSOES_ESPERADAS.rodeio_adulto, 1);
  // Nas demais modalidades nenhuma linha zerada é aceita.
  for (const f of [dtForcaA, dtForcaB, entrada]) assert.throws(() => f([textoDe(A(), 'A'), zerada4].join('\n')), ErroExtracao);
});

test('D5 (P2-008-02 r2): valor negativo nunca é lido como positivo (rejeitado na extração e na validação)', () => {
  const linhas = A();
  for (const sinal of ['-', '\u2212', '\u2013']) {
    const t = textoDe(linhas, 'A', { mexer: (v, i) => v }).replace(/(\d\.\d{3})/, (m0) => m0).replace(/ 3\.000/, ` ${sinal}0.100`);
    assert.throws(() => dtForcaA(t), (e) => e instanceof ErroExtracao && /negativo/.test(e.message), 'sinal ' + sinal.charCodeAt(0));
  }
  assert.throws(() => entrada(textoDe(dados().entrada_forca_a.slice(0, 3), 'E').replace(/ (\d)\.(\d{3})/, ' -$1.$2')), (e) => /negativo/.test(e.message));
  assert.throws(() => rodeio(textoRodeio([zerada4]).replace(/ 3,\d{3}/, ' -0,100')), (e) => /negativo/.test(e.message));
  const d = dados(); d.entrada_forca_a[0].ind = -0.1;
  assert.throws(() => recalcularTudo(d), (e) => e instanceof ErroValidacao && /\.ind/.test(e.message));
  const n = dados(); n.dt_forca_a_finalissima[0].publicado.total = -1;
  assert.throws(() => recalcularTudo(n), ErroValidacao);
});

// Rodada 3: o auditor executou as funções reais com 16 combinações; 10 viravam positivas. Aqui, o extrator completo (e o recálculo
// em seguida) com todos os sinais, espaçamentos e separadores decimais.
const SINAIS = ['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212', '\uFE63', '\uFF0D'];
const ESPACOS = ['', ' ', '  ', '\t', '\t\t', ' \t ', '\u00A0', '\u00A0\u00A0'];
test('D5 (P2-008-02 r3): nenhum sinal negativo, com qualquer espaçamento e separador decimal, vira positivo no extrator completo', () => {
  // Um valor-marcador (7.777) ocupa a posição do número que vira negativo; depois é trocado por "<sinal><espaço>0,100".
  const MARCA = 7.777;
  const E = dados().entrada_forca_a.slice(0, 4);
  const injeta = (txt, sep, sinal, esp) => {
    const alvo = fmt(MARCA, sep); assert.equal(txt.split(alvo).length, 2, 'o marcador deve aparecer exatamente uma vez');
    return txt.replace(alvo, `${sinal}${esp}0${sep}100`);
  };
  const ultimoDa = (tipo) => (v, i) => (i === 1 ? [...v.slice(0, -1), MARCA] : v);
  let n = 0;
  for (const sinal of SINAIS) for (const esp of ESPACOS) for (const sep of ['.', ',']) {
    const ctx = JSON.stringify({ sinal, esp, sep });
    const ehNeg = (e) => e instanceof ErroExtracao && /negativo/.test(e.message);
    assert.throws(() => entrada(injeta(textoDe(E, 'E', { v: sep, mexer: ultimoDa('E') }), sep, sinal, esp)), ehNeg, 'Entrada ' + ctx);
    assert.throws(() => dtForcaA(injeta(textoDe(A(), 'A', { v: sep, mexer: ultimoDa('A') }), sep, sinal, esp)), ehNeg, 'Força A ' + ctx);
    const R = dados().rodeio_adulto.map((r, i) => (i === 1 ? { ...r, publicado: { ...r.publicado, total: MARCA } } : r));
    assert.throws(() => rodeio([textoDe(R, 'R', { v: sep }), zerada4].join('\n').replace(fmt(MARCA, sep), `${sinal}${esp}0${sep}100`)), ehNeg, 'Rodeio ' + ctx);
    n++;
  }
  assert.equal(n, SINAIS.length * ESPACOS.length * 2);
  // Hífen em nome, ao lado de texto, continua válido (não é número negativo).
  assert.equal(entrada(textoDe(E, 'E').replace(/NOME DA ENTIDADE/g, 'CTG A-B 10 - Bloco 4')).registros.length, 4);
});

test('D5 (P3-008-04 r2): os metadados das fontes são validados por inteiro e contra o manifesto', () => {
  const quebrar = (fn, re, k = 'rodeio_adulto') => { const d = dados(); fn(d.fontes[k]); assert.throws(() => recalcularTudo(d), (e) => e instanceof ErroValidacao && re.test(e.message), String(re)); assert.equal(roda(d).status, 3); };
  // O contraexemplo do auditor: sem nome, sem justificativas e com exclusões negativas.
  quebrar((f) => { delete f.arquivo; delete f.exclusoes; f.registros_excluidos = -7; }, /arquivo.*ausente[^]*registros_excluidos.*não negativo[^]*exclusoes.*ausente/);
  quebrar((f) => { delete f.arquivo; }, /fontes\.arquivo: nome/);
  quebrar((f) => { delete f.exclusoes; }, /exclusoes: lista de justificativas ausente/);
  quebrar((f) => { f.registros_excluidos = -1; }, /não negativo/);
  quebrar((f) => { f.bytes = 0; }, /tamanho ausente ou não positivo/);
  quebrar((f) => { delete f.bytes; }, /tamanho/);
  quebrar((f) => { f.sha256 = 'a'.repeat(64); }, /sha256.*difere do manifesto/);
  quebrar((f) => { f.arquivo = 'outro.pdf'; }, /arquivo.*difere do manifesto/);
  quebrar((f) => { f.exclusoes[0].motivo = ' '; }, /justificativa ausente/);
  quebrar((f) => { f.exclusoes[0].quantidade = 2; }, /somam 2, mas registros_excluidos é 1/);
  quebrar((f) => { f.exclusoes = []; }, /somam 0, mas registros_excluidos é 1/);
  quebrar((f) => { f.registros_excluidos = 0; f.exclusoes = []; }, /registros_excluidos.*difere do manifesto/);
  quebrar((f) => { f.registros_extraidos = 0; }, /inteiro positivo/, 'entrada_forca_a');
  quebrar((f) => { f.registros_extraidos = 1.5; }, /inteiro positivo/, 'dt_forca_b_bloco4');
  assert.deepEqual(validarFonte('rodeio_adulto', dados().fontes.rodeio_adulto, MANIFESTO.fontes.rodeio_adulto), []);
  assert.ok(validarFonte('x', null, null).length);
});

// Com os PDFs originais disponíveis (fora do repositório): reextrai e compara com a fixture e com os SHA-256 registrados.
test('D5 (P3-008-04): reextração dos PDFs originais reproduz a fixture, os SHA-256 e as contagens', { skip: !process.env.W9_D5_PDFS && 'defina W9_D5_PDFS=<pasta com os 4 PDFs> para reextrair' }, () => {
  assert.deepEqual(extrairPasta(process.env.W9_D5_PDFS), dados());
});
