// Reauditoria da auditoria geral, P2-GERAL-10: validação ESTRUTURAL dos arquivos recebidos (autorização de menor,
// comprovante, cartão tradicionalista e anexos da substituição). Antes só o prefixo era conferido ("%PDF-" + HTML passava).
// Um único ponto (validarArquivo), chamado por decodificarArquivo em inscricao.js, que todos os envios usam.
// Sem dependências externas; tudo com limites de processamento (tamanho, dimensões, descompressão, número de objetos).
//
//   PNG   cadeia de chunks com CRC de cada um, IHDR válido, PLTE quando exigido, IDAT descomprimido por inteiro com o
//         tamanho exato que as dimensões pedem (inclusive entrelaçado), filtro de cada linha válido, IEND no fim e nada
//         depois. Chunk crítico desconhecido é recusado.
//   JPEG  marcadores e segmentos com tamanhos coerentes, quadro (SOF0/1/2, 8 bits), tabelas de quantização e Huffman
//         bem formadas e referenciadas; no JPEG sequencial (baseline, o das câmeras de celular) TODOS os blocos de todos
//         os componentes são decodificados (códigos Huffman e coeficientes) com os marcadores de reinício na ordem; no
//         progressivo, a varredura é conferida byte a byte (sem pixels). EOI no fim e nada depois (só zeros).
//   PDF   cabeçalho %PDF-1.x/2.0, %%EOF no fim, startxref apontando para a tabela xref ou para um objeto, /Root, catálogo e
//         ao menos uma página; fluxos Flate (inclusive fluxos de objetos) descomprimidos com limite para procurar conteúdo
//         ativo. Recusa PDF criptografado (não dá para inspecionar) e PDF com JavaScript, ações automáticas, arquivos
//         embutidos, formulário XFA ou mídia (nomes com escape #xx também). Nada é executado nem renderizado.
import { inflateSync, constants } from 'node:zlib';

export const CODIGO_ARQUIVO_INVALIDO = 'W9_FASE3_ARQUIVO_INVALIDO';
const LIMITE_PIXELS = 40e6, LIMITE_LADO = 20000, LIMITE_DESCOMPRIMIDO = 64 * 1024 * 1024, LIMITE_PDF_INFLADO = 16 * 1024 * 1024;

class ArquivoInvalido extends Error {}
const invalido = motivo => { throw new ArquivoInvalido(motivo); };

// Devolve null se o arquivo é válido para o formato; senão, o motivo (texto curto, para a pessoa corrigir).
export function validarArquivo(mime, buf) {
  try {
    if (mime === 'image/png') validarPng(buf);
    else if (mime === 'image/jpeg') validarJpeg(buf);
    else if (mime === 'application/pdf') validarPdf(buf);
    else invalido('formato não aceito');
    return null;
  } catch (e) {
    if (e instanceof ArquivoInvalido) return e.message;
    return 'arquivo corrompido ou incompleto';
  }
}

// ---------------------------------------------------------------- PNG
const TABELA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b, ini, fim) {
  let c = 0xffffffff;
  for (let i = ini; i < fim; i++) c = TABELA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const ASSINATURA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CANAIS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }, BITS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function validarPng(b) {
  if (b.length < 8 || ASSINATURA_PNG.some((x, i) => b[i] !== x)) invalido('assinatura PNG ausente');
  let p = 8, ihdr = null, plte = false, fim = false, n = 0;
  const idat = [];
  while (p < b.length) {
    if (p + 12 > b.length) invalido('PNG truncado');
    const len = b.readUInt32BE(p), tipo = b.toString('latin1', p + 4, p + 8);
    if (len > 0x7fffffff || p + 12 + len > b.length) invalido('PNG truncado');
    if (!/^[A-Za-z]{4}$/.test(tipo)) invalido('bloco PNG inválido');
    if (crc32(b, p + 4, p + 8 + len) !== b.readUInt32BE(p + 8 + len)) invalido('PNG corrompido (CRC)');
    if (++n > 100000) invalido('PNG com blocos demais');
    const d = b.subarray(p + 8, p + 8 + len);
    if (n === 1 && tipo !== 'IHDR') invalido('PNG sem cabeçalho IHDR');
    if (tipo === 'IHDR') {
      if (n !== 1 || len !== 13) invalido('cabeçalho PNG inválido');
      ihdr = { w: d.readUInt32BE(0), h: d.readUInt32BE(4), bits: d[8], cor: d[9], comp: d[10], filtro: d[11], entrelacado: d[12] };
    } else if (tipo === 'PLTE') {
      if (idat.length || plte || len === 0 || len % 3 || len / 3 > 256) invalido('paleta PNG inválida');
      plte = true;
    } else if (tipo === 'IDAT') {
      idat.push(d);
    } else if (tipo === 'IEND') {
      if (len !== 0) invalido('fim PNG inválido');
      fim = true; p += 12; break;
    } else if (tipo.charCodeAt(0) < 0x61) invalido('bloco crítico PNG desconhecido: ' + tipo);
    p += 12 + len;
  }
  if (!fim) invalido('PNG sem fim (IEND)');
  if (p !== b.length) invalido('dados depois do fim do PNG');
  const { w, h, bits, cor, comp, filtro, entrelacado } = ihdr;
  if (!w || !h || w > LIMITE_LADO || h > LIMITE_LADO || w * h > LIMITE_PIXELS) invalido('dimensões da imagem fora do limite');
  if (!BITS[cor]?.includes(bits) || comp !== 0 || filtro !== 0 || entrelacado > 1) invalido('cabeçalho PNG inválido');
  if (cor === 3 && !plte) invalido('PNG com paleta ausente');
  if (!idat.length) invalido('PNG sem dados de imagem');
  const bitsPixel = CANAIS[cor] * bits, linhas = [];
  const passos = entrelacado ? ADAM7.map(([x0, y0, dx, dy]) => [w > x0 ? Math.ceil((w - x0) / dx) : 0, h > y0 ? Math.ceil((h - y0) / dy) : 0]) : [[w, h]];
  for (const [pw, ph] of passos) if (pw && ph) linhas.push([ph, 1 + Math.ceil(pw * bitsPixel / 8)]);
  const esperado = linhas.reduce((s, [ph, bpl]) => s + ph * bpl, 0);
  if (esperado > LIMITE_DESCOMPRIMIDO) invalido('imagem grande demais para conferir');
  let px;
  try { px = inflateSync(Buffer.concat(idat), { maxOutputLength: esperado }); } catch { invalido('dados de imagem PNG corrompidos'); }
  if (px.length !== esperado) invalido('dados de imagem PNG incompletos');
  let q = 0;
  for (const [ph, bpl] of linhas) for (let y = 0; y < ph; y++, q += bpl) if (px[q] > 4) invalido('filtro de linha PNG inválido');
}

// ---------------------------------------------------------------- JPEG
const SOF_ACEITOS = new Set([0xc0, 0xc1, 0xc2]);
const SOF_RECUSADOS = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function tabelaHuffman(contagens, simbolos) {
  // JPEG F.2.2.3: maxcode/valptr/mincode por comprimento; recusa tabela cujos códigos estouram 16 bits.
  const maxcode = new Int32Array(18).fill(-1), mincode = new Int32Array(17), valptr = new Int32Array(17);
  let codigo = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    const n = contagens[l - 1];
    if (n) { valptr[l] = k; mincode[l] = codigo; codigo += n; k += n; maxcode[l] = codigo - 1; if (codigo > (1 << l)) invalido('tabela Huffman inválida'); }
    codigo <<= 1;
  }
  return { maxcode, mincode, valptr, simbolos };
}

class LeitorBits {
  constructor(b, p) { this.b = b; this.p = p; this.byte = 0; this.resta = 0; }
  bit() {
    if (!this.resta) {
      const b = this.b;
      if (this.p >= b.length) invalido('dados de imagem JPEG truncados');
      let v = b[this.p];
      if (v === 0xff) { if (b[this.p + 1] !== 0x00) invalido('dados de imagem JPEG truncados'); this.p += 2; } else this.p += 1;
      this.byte = v; this.resta = 8;
    }
    this.resta--;
    return (this.byte >> this.resta) & 1;
  }
  bits(n) { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | this.bit(); return v; }
  decodificar(t) {
    let codigo = this.bit(), l = 1;
    while (l <= 16 && (t.maxcode[l] < 0 || codigo > t.maxcode[l])) { codigo = (codigo << 1) | this.bit(); l++; }
    if (l > 16) invalido('código Huffman inválido nos dados JPEG');
    const s = t.simbolos[t.valptr[l] + codigo - t.mincode[l]];
    if (s === undefined) invalido('código Huffman inválido nos dados JPEG');
    return s;
  }
  alinhar() { this.resta = 0; }
}

// Decodifica (sem IDCT) todos os blocos de uma varredura sequencial; devolve a posição do próximo marcador.
function decodificarSequencial(b, p, quadro, comps, dri) {
  const { w, h, hmax, vmax } = quadro, ler = new LeitorBits(b, p);
  const unidades = comps.length > 1
    ? { total: Math.ceil(w / (8 * hmax)) * Math.ceil(h / (8 * vmax)), blocos: comps.map(c => c.h * c.v) }
    : { total: Math.ceil(Math.ceil(w * comps[0].h / hmax) / 8) * Math.ceil(Math.ceil(h * comps[0].v / vmax) / 8), blocos: [1] };
  let rst = 0;
  for (let m = 0; m < unidades.total; m++) {
    if (dri && m && m % dri === 0) {
      ler.alinhar();
      if (b[ler.p] !== 0xff || b[ler.p + 1] !== 0xd0 + rst) invalido('marcador de reinício JPEG fora de ordem');
      ler.p += 2; rst = (rst + 1) & 7;
    }
    comps.forEach((c, i) => {
      for (let k = 0; k < unidades.blocos[i]; k++) {
        const s = ler.decodificar(c.dc);
        if (s > 11) invalido('coeficiente JPEG inválido');
        ler.bits(s);
        for (let z = 1; z < 64;) {
          const rs = ler.decodificar(c.ac), r = rs >> 4, t = rs & 15;
          if (!t) { if (r !== 15) break; z += 16; continue; }
          if (t > 10) invalido('coeficiente JPEG inválido');
          z += r; if (z > 63) invalido('coeficiente JPEG fora do bloco');
          ler.bits(t); z++;
        }
      }
    });
  }
  ler.alinhar();
  return ler.p;
}
// Progressivo: confere só o enchimento (FF 00) e os reinícios até o próximo marcador.
function pularVarredura(b, p) {
  let rst = 0;
  while (p < b.length) {
    if (b[p] !== 0xff) { p++; continue; }
    const x = b[p + 1];
    if (x === 0x00) { p += 2; continue; }
    if (x >= 0xd0 && x <= 0xd7) { if (x !== 0xd0 + rst) invalido('marcador de reinício JPEG fora de ordem'); rst = (rst + 1) & 7; p += 2; continue; }
    return p;
  }
  invalido('dados de imagem JPEG truncados');
}

function validarJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) invalido('assinatura JPEG ausente');
  let p = 2, quadro = null, fim = false, varreduras = 0, dri = 0, segmentos = 0;
  const dc = [], ac = [], dqt = new Set(), decodificados = new Set();
  while (p < b.length) {
    if (b[p] !== 0xff) invalido('estrutura JPEG inválida');
    while (b[p] === 0xff) p++;
    if (p >= b.length) invalido('JPEG truncado');
    const m = b[p++];
    if (m === 0xd9) { fim = true; break; }
    if (m === 0x00 || m === 0x01 || m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) invalido('marcador JPEG fora de lugar');
    if (++segmentos > 10000) invalido('JPEG com segmentos demais');
    if (p + 2 > b.length) invalido('JPEG truncado');
    const len = b.readUInt16BE(p);
    if (len < 2 || p + len > b.length) invalido('JPEG truncado');
    const s = b.subarray(p + 2, p + len); p += len;
    if (SOF_RECUSADOS.has(m)) invalido('tipo de JPEG não aceito (sem perdas, aritmético ou hierárquico)');
    if (SOF_ACEITOS.has(m)) {
      if (quadro) invalido('JPEG com mais de um quadro');
      if (s.length < 6) invalido('quadro JPEG inválido');
      const nc = s[5];
      if (s[0] !== 8 || nc < 1 || nc > 4 || s.length !== 6 + 3 * nc) invalido('quadro JPEG inválido');
      const h = s.readUInt16BE(1), w = s.readUInt16BE(3);
      if (!w || !h || w * h > LIMITE_PIXELS) invalido('dimensões da imagem fora do limite');
      const comps = [];
      for (let i = 0; i < nc; i++) {
        const c = { id: s[6 + 3 * i], h: s[7 + 3 * i] >> 4, v: s[7 + 3 * i] & 15, tq: s[8 + 3 * i] };
        if (c.h < 1 || c.h > 4 || c.v < 1 || c.v > 4 || c.tq > 3 || comps.some(x => x.id === c.id)) invalido('quadro JPEG inválido');
        comps.push(c);
      }
      quadro = { progressivo: m === 0xc2, w, h, comps, hmax: Math.max(...comps.map(c => c.h)), vmax: Math.max(...comps.map(c => c.v)) };
    } else if (m === 0xc4) {
      let i = 0;
      while (i < s.length) {
        const tc = s[i] >> 4, th = s[i] & 15;
        if (tc > 1 || th > 3 || i + 17 > s.length) invalido('tabela Huffman inválida');
        const cont = [...s.subarray(i + 1, i + 17)], total = cont.reduce((a, x) => a + x, 0);
        if (!total || total > 256 || i + 17 + total > s.length) invalido('tabela Huffman inválida');
        (tc ? ac : dc)[th] = tabelaHuffman(cont, [...s.subarray(i + 17, i + 17 + total)]);
        i += 17 + total;
      }
    } else if (m === 0xdb) {
      let i = 0;
      while (i < s.length) {
        const pq = s[i] >> 4, tq = s[i] & 15, n = pq ? 128 : 64;
        if (pq > 1 || tq > 3 || i + 1 + n > s.length) invalido('tabela de quantização inválida');
        dqt.add(tq); i += 1 + n;
      }
    } else if (m === 0xdd) {
      if (s.length !== 2) invalido('intervalo de reinício inválido');
      dri = s.readUInt16BE(0);
    } else if (m === 0xda) {
      if (!quadro) invalido('varredura JPEG antes do quadro');
      const ns = s[0];
      if (ns < 1 || ns > 4 || s.length !== 4 + 2 * ns) invalido('varredura JPEG inválida');
      const ss = s[1 + 2 * ns], se = s[2 + 2 * ns], ah = s[3 + 2 * ns] >> 4, al = s[3 + 2 * ns] & 15;
      const comps = [];
      for (let i = 0; i < ns; i++) {
        const c = quadro.comps.find(x => x.id === s[1 + 2 * i]);
        if (!c || comps.includes(c) || !dqt.has(c.tq)) invalido('varredura JPEG com componente ou tabela inexistente');
        comps.push({ ...c, td: s[2 + 2 * i] >> 4, ta: s[2 + 2 * i] & 15 });
      }
      if (ns > 1 && comps.reduce((a, c) => a + c.h * c.v, 0) > 10) invalido('varredura JPEG inválida');
      if (!quadro.progressivo) {
        if (ss !== 0 || se !== 63 || ah || al) invalido('varredura JPEG inválida');
        for (const c of comps) { c.dc = dc[c.td]; c.ac = ac[c.ta]; if (!c.dc || !c.ac) invalido('varredura JPEG sem tabela Huffman'); }
        p = decodificarSequencial(b, p, quadro, comps, dri);
        comps.forEach(c => decodificados.add(c.id));
      } else {
        if (ss > se || se > 63 || (ss === 0 && se !== 0) || (ss > 0 && ns !== 1) || ah > 13 || al > 13) invalido('varredura JPEG inválida');
        if (comps.some(c => ss === 0 ? (!ah && !dc[c.td]) : !ac[c.ta])) invalido('varredura JPEG sem tabela Huffman');
        p = pularVarredura(b, p);
        comps.forEach(c => decodificados.add(c.id));
      }
      varreduras++;
    } else if (m === 0xdc) invalido('JPEG com DNL não aceito');
    // APPn, COM e demais segmentos: só o tamanho é conferido.
  }
  if (!fim) invalido('JPEG sem fim (EOI)');
  for (; p < b.length; p++) if (b[p] !== 0) invalido('dados depois do fim do JPEG');
  if (!quadro || !varreduras || quadro.comps.some(c => !decodificados.has(c.id))) invalido('JPEG sem dados de imagem');
}

// ---------------------------------------------------------------- PDF
// Nomes de conteúdo ativo recusados. /AA = ações automáticas (abrir página, campo); /OpenAction só se apontar para JS.
const NOMES_ATIVOS = new Set(['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'RichMedia', 'XFA', 'AA', 'SubmitForm', 'ImportData', 'GoToE', 'Sound', 'Movie']);
const nomesDe = texto => {
  const nomes = new Set();
  for (const m of texto.matchAll(/\/([^\s/[\]<>(){}%]+)/g)) {
    let n = m[1];
    if (n.includes('#')) n = n.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    nomes.add(n);
  }
  return nomes;
};

function validarPdf(b) {
  const t = b.toString('latin1');
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n\s]/.test(t)) invalido('cabeçalho PDF inválido');
  const sem = t.replace(/[\s\0]+$/, '');
  if (!sem.endsWith('%%EOF')) invalido('PDF sem fim (%%EOF)');
  const cauda = sem.slice(-2048), sx = /startxref\s+(\d+)\s+%%EOF$/.exec(cauda);
  if (!sx) invalido('PDF sem referência cruzada (startxref)');
  const off = Number(sx[1]);
  if (!(off > 8 && off < b.length)) invalido('referência cruzada do PDF fora do arquivo');
  const noOff = t.slice(off, off + 64);
  if (!/^xref\b/.test(noOff) && !/^\d+\s+\d+\s+obj\b/.test(noOff)) invalido('referência cruzada do PDF inválida');
  const textos = [t];
  let inflado = 0, objetos = 0;
  // Fluxos: descomprime os Flate (limite total) para inspecionar dicionários e fluxos de objetos.
  for (const m of t.matchAll(/\b(\d+)\s+(\d+)\s+obj\b/g)) {
    if (++objetos > 200000) invalido('PDF com objetos demais');
    const ini = m.index + m[0].length, fimObj = t.indexOf('endobj', ini);
    if (fimObj < 0) invalido('objeto PDF sem fim (endobj)');
    const corpo = t.slice(ini, fimObj), st = /\bstream(\r\n|\n|\r)/.exec(corpo);
    if (!st) continue;
    const dic = corpo.slice(0, st.index), dIni = ini + st.index + st[0].length;
    const dFim = t.lastIndexOf('endstream', fimObj);
    if (dFim < dIni) invalido('fluxo PDF sem fim (endstream)');
    const nomes = nomesDe(dic);
    if (nomes.has('ObjStm') && !(nomes.has('FlateDecode') || !/\/Filter\b/.test(dic))) invalido('PDF com fluxo de objetos que não dá para inspecionar');
    if (!nomes.has('FlateDecode') || /\/Filter\s*\[[^\]]*\/[A-Za-z0-9]+[^\]]*\/[A-Za-z0-9]+/.test(dic)) continue;
    let dados;
    try { dados = inflateSync(b.subarray(dIni, dFim), { maxOutputLength: LIMITE_PDF_INFLADO - inflado, finishFlush: constants.Z_SYNC_FLUSH }); }
    catch (e) { invalido(e?.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError ? 'PDF grande demais para conferir' : 'fluxo compactado do PDF corrompido'); }
    inflado += dados.length; textos.push(dados.toString('latin1'));
  }
  if (!objetos) invalido('PDF sem objetos');
  const todos = new Set();
  for (const x of textos) for (const n of nomesDe(x)) todos.add(n);
  if (todos.has('Encrypt')) invalido('PDF protegido (criptografado) não é aceito: gere o PDF sem senha');
  const ativos = [...NOMES_ATIVOS].filter(n => todos.has(n));
  if (ativos.length) invalido('PDF com conteúdo ativo não é aceito (' + ativos.join(', ') + '): salve ou imprima como PDF simples');
  if (!/\/Root\s+\d+\s+\d+\s+R/.test(textos.join('\n'))) invalido('PDF sem catálogo (/Root)');
  const tudo = textos.join('\n');
  if (!/\/Type\s*\/Catalog\b/.test(tudo)) invalido('PDF sem catálogo');
  if (!/\/Type\s*\/Page(?![s\w])/.test(tudo)) invalido('PDF sem páginas');
}
