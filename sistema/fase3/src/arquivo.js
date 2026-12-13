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
//   PDF   SUBCONJUNTO RESTRITO (rodada 4), sem biblioteca externa (o sistema roda sem rede e só aceita o que consegue
//         inspecionar): cabeçalho %PDF-1.x/2.0, %%EOF no fim, startxref apontando para uma tabela xref bem formada
//         (subseções com entradas de 20 bytes e trailer) ou para um fluxo de referência cruzada /Type /XRef cujo tamanho
//         decodificado bate com /W, /Index e /Size; objeto comum no startxref é recusado. Nomes lidos de um jeito só: os
//         escapes #xx são decodificados ANTES de qualquer busca de chave (/Filter, /Type, /Root, /Pages, /Kids...).
//         /Root que resolve para o catálogo existente e árvore de páginas que chega a uma página (rodada 3); fluxos
//         Flate/ASCII85/ASCIIHex (inclusive fluxos de objetos) decodificados com limite para procurar conteúdo
//         ativo. Imagem só em JPEG (DCTDecode, validado como JPEG); JPX, CCITT e JBIG2 são recusados (rodada 4: não há
//         inspeção real desses formatos). Recusa PDF criptografado (não dá para inspecionar) e PDF com JavaScript, ações automáticas, arquivos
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
// Progressivo (reauditoria 3, P2-GERAL-10): cada varredura é DECODIFICADA como na sequencial (JPEG anexo G): DC inicial
// e refinamento, AC inicial (com sequências de EOB) e AC de refinamento, que exige saber quais coeficientes já são não
// nulos (mapa de bits por bloco). Varredura sem dados, cortada ou com código Huffman que não existe é recusada.
const LIMITE_PIXELS_PROGRESSIVO = 24e6;
function blocosDoComponente(quadro, c) {
  const bw = Math.ceil(Math.ceil(quadro.w * c.h / quadro.hmax) / 8), bh = Math.ceil(Math.ceil(quadro.h * c.v / quadro.vmax) / 8);
  return { bw, bh, total: bw * bh };
}
function decodificarProgressiva(b, p, quadro, comps, dri, ss, se, ah, al) {
  const ler = new LeitorBits(b, p);
  const interleaved = comps.length > 1;
  const total = interleaved ? Math.ceil(quadro.w / (8 * quadro.hmax)) * Math.ceil(quadro.h / (8 * quadro.vmax)) : blocosDoComponente(quadro, comps[0]).total;
  const c0 = comps[0];
  if (ss > 0 && !c0.naoNulos) c0.naoNulos = new Uint8Array(blocosDoComponente(quadro, c0).total * 8);
  const marcado = (bloco, k) => (c0.naoNulos[bloco * 8 + (k >> 3)] >> (k & 7)) & 1;
  const marcar = (bloco, k) => { c0.naoNulos[bloco * 8 + (k >> 3)] |= 1 << (k & 7); };
  let rst = 0, eobrun = 0;
  for (let m = 0; m < total; m++) {
    if (dri && m && m % dri === 0) {
      ler.alinhar();
      if (b[ler.p] !== 0xff || b[ler.p + 1] !== 0xd0 + rst) invalido('marcador de reinício JPEG fora de ordem');
      ler.p += 2; rst = (rst + 1) & 7; eobrun = 0;
    }
    if (ss === 0) {
      // DC: intercalado por MCU (h*v blocos de cada componente) ou um bloco por unidade.
      for (const c of comps) for (let k = 0, n = interleaved ? c.h * c.v : 1; k < n; k++) {
        if (ah) { ler.bit(); continue; }
        const t = ler.decodificar(c.dc);
        if (t > 11) invalido('coeficiente JPEG inválido');
        ler.bits(t);
      }
      continue;
    }
    if (!ah) { // AC inicial
      if (eobrun) { eobrun--; continue; }
      for (let k = ss; k <= se;) {
        const rs = ler.decodificar(c0.ac), r = rs >> 4, t = rs & 15;
        if (!t) {
          if (r < 15) { eobrun = (1 << r) - 1; if (r) eobrun += ler.bits(r); break; }
          k += 16; continue;
        }
        if (t > 10) invalido('coeficiente JPEG inválido');
        k += r; if (k > se) invalido('coeficiente JPEG fora da faixa da varredura');
        ler.bits(t); marcar(m, k); k++;
      }
      continue;
    }
    // AC de refinamento (como decode_mcu_AC_refine da libjpeg).
    let k = ss;
    if (!eobrun) {
      for (; k <= se; k++) {
        const rs = ler.decodificar(c0.ac);
        let r = rs >> 4; const t = rs & 15;
        if (t) { if (t !== 1) invalido('coeficiente JPEG de refinamento inválido'); ler.bit(); }
        else if (r !== 15) { eobrun = 1 << r; if (r) eobrun += ler.bits(r); break; }
        for (; k <= se; k++) {
          if (marcado(m, k)) ler.bit();
          else if (--r < 0) break;
        }
        if (t) { if (k > se) invalido('coeficiente JPEG fora da faixa da varredura'); marcar(m, k); }
      }
    }
    if (eobrun) {
      for (; k <= se; k++) if (marcado(m, k)) ler.bit();
      eobrun--;
    }
  }
  ler.alinhar();
  // Depois dos dados vem um marcador (enchimento 0xFF permitido); qualquer outro byte é sobra não decodificada.
  if (b[ler.p] !== 0xff) invalido('dados de imagem JPEG com sobra');
  return ler.p;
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
        if (quadro.w * quadro.h > LIMITE_PIXELS_PROGRESSIVO) invalido('JPEG progressivo grande demais para conferir');
        for (const c of comps) { c.dc = dc[c.td]; c.ac = ac[c.ta]; if (ss === 0 ? (!ah && !c.dc) : !c.ac) invalido('varredura JPEG sem tabela Huffman'); }
        // O mapa de coeficientes não nulos é do componente do quadro (vale entre varreduras).
        if (ss > 0) { const q = quadro.comps.find(x => x.id === comps[0].id); comps[0] = Object.assign(q, { dc: comps[0].dc, ac: comps[0].ac }); }
        if (ss === 0 && !ah) comps.forEach(c => quadro.comps.find(x => x.id === c.id).dcInicial = true);
        if (ss === 0 && ah && comps.some(c => !quadro.comps.find(x => x.id === c.id).dcInicial)) invalido('refinamento DC antes da varredura inicial');
        p = decodificarProgressiva(b, p, quadro, comps, dri, ss, se, ah, al);
        if (ss === 0 && !ah) comps.forEach(c => decodificados.add(c.id));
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
// Leitura UNIFORME dos nomes (rodada 4, P2-GERAL-10): um nome com escapes #xx vira a forma decodificada antes de
// qualquer busca de chave, para que "/Filt#65r" seja /Filter em todo lugar (antes só nomesDe decodificava). Um nome cuja
// decodificação daria espaço, delimitador ou byte fora do ASCII visível fica como está: não é nenhuma das chaves
// procuradas (e strings com "#", como URLs, não são alteradas de forma que mude a estrutura).
const normalizarNomes = texto => texto.includes('#') ? texto.replace(/\/([^\s\0/[\]<>(){}%]*#[^\s\0/[\]<>(){}%]*)/g, (m, n) => {
  if (/#(?![0-9A-Fa-f]{2})/.test(n)) return m;
  const d = n.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return /^[\x21-\x7e]*$/.test(d) && !/[/[\]<>(){}%]/.test(d) ? '/' + d : m;
}) : texto;
const nomesDe = texto => {
  const nomes = new Set();
  for (const m of texto.matchAll(/\/([^\s/[\]<>(){}%]+)/g)) {
    let n = m[1];
    if (n.includes('#')) n = n.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    nomes.add(n);
  }
  return nomes;
};

// Filtros (reauditoria 3, P2-GERAL-10). Os filtros de texto FlateDecode, ASCII85Decode e ASCIIHexDecode são DECODIFICADOS
// (também encadeados, até 4) e o resultado é inspecionado. O único filtro de IMAGEM aceito é o JPEG (DCTDecode), só como
// último da cadeia e nunca em fluxo de objetos ou de xref, validado como um JPEG enviado sozinho. Rodada 4: JPX, CCITT e
// JBIG2 eram aceitos sem inspeção e passaram a ser recusados, como qualquer outro filtro (LZW, RunLength, Crypt...),
// filtro indireto ou fluxo de objetos com parâmetros de predição: o que não dá para inspecionar não entra.
const FILTROS_IMAGEM = new Set(['DCTDecode']);
const FILTROS_TEXTO = new Set(['FlateDecode', 'ASCII85Decode', 'ASCIIHexDecode']);
function filtrosDoFluxo(dic) {
  const m = /\/Filter\s*(\[[^\]]*\]|\/[^\s/[\]<>(){}%]+|\d+\s+\d+\s+R)/.exec(dic);
  if (!m) return [];
  if (/R$/.test(m[1])) invalido('PDF com filtro de fluxo indireto não dá para inspecionar');
  if (m[1].startsWith('[') && /[^\s\/A-Za-z0-9#\[\]]/.test(m[1])) invalido('PDF com filtro de fluxo inválido');
  const nomes = [...m[1].matchAll(/\/([^\s/[\]<>(){}%]+)/g)].map(x => x[1].replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
  if (nomes.length > 4) invalido('PDF com filtros encadeados demais');
  nomes.forEach((n, i) => {
    if (FILTROS_TEXTO.has(n)) return;
    if (!FILTROS_IMAGEM.has(n)) invalido('PDF com compactação ' + n + ' não dá para inspecionar: salve ou imprima como PDF simples');
    if (i !== nomes.length - 1) invalido('PDF com compactação de imagem no meio da cadeia');
  });
  return nomes;
}
function ascii85(d) {
  const t = d.toString('latin1').replace(/\s+/g, ''), fim = t.indexOf('~>');
  if (fim < 0) invalido('fluxo ASCII85 do PDF sem fim');
  const out = []; let grupo = [];
  for (const ch of t.slice(0, fim).replace(/^<~/, '')) {
    if (ch === 'z' && !grupo.length) { out.push(0, 0, 0, 0); continue; }
    const v = ch.charCodeAt(0) - 33;
    if (v < 0 || v > 84) invalido('fluxo ASCII85 do PDF inválido');
    grupo.push(v);
    if (grupo.length === 5) { const n = grupo.reduce((a, x) => a * 85 + x, 0); if (n > 0xffffffff) invalido('fluxo ASCII85 do PDF inválido'); out.push(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255); grupo = []; }
  }
  if (grupo.length === 1) invalido('fluxo ASCII85 do PDF inválido');
  if (grupo.length) { const k = grupo.length; while (grupo.length < 5) grupo.push(84); const n = grupo.reduce((a, x) => a * 85 + x, 0); out.push(...[n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].slice(0, k - 1)); }
  return Buffer.from(out);
}
function asciiHex(d) {
  const t = d.toString('latin1'), fim = t.indexOf('>'), h = (fim < 0 ? t : t.slice(0, fim)).replace(/\s+/g, '');
  if (/[^0-9A-Fa-f]/.test(h)) invalido('fluxo ASCIIHex do PDF inválido');
  return Buffer.from(h.length % 2 ? h + '0' : h, 'hex');
}

// Objetos definidos (no corpo e dentro dos fluxos de objetos) para resolver /Root e /Pages.
function objetosDoPdf(t, fluxosDeObjetos) {
  const objs = new Map();
  for (const m of t.matchAll(/\b(\d+)\s+(\d+)\s+obj\b/g)) {
    const fim = t.indexOf('endobj', m.index);
    objs.set(m[1] + ' ' + m[2], normalizarNomes(t.slice(m.index + m[0].length, fim)));
  }
  for (const { dic, dados } of fluxosDeObjetos) {
    const n = Number(/\/N\s+(\d+)/.exec(dic)?.[1]), first = Number(/\/First\s+(\d+)/.exec(dic)?.[1]);
    if (!Number.isInteger(n) || !Number.isInteger(first) || first > dados.length) invalido('fluxo de objetos do PDF inválido');
    const cab = dados.slice(0, first).trim().split(/\s+/).filter(Boolean).map(Number);
    if (cab.length !== 2 * n || cab.some(x => !Number.isInteger(x) || x < 0)) invalido('fluxo de objetos do PDF inválido');
    for (let i = 0; i < n; i++) {
      const ini = first + cab[2 * i + 1], fim = i + 1 < n ? first + cab[2 * i + 3] : dados.length;
      if (ini > fim || fim > dados.length) invalido('fluxo de objetos do PDF inválido');
      if (!objs.has(cab[2 * i] + ' 0')) objs.set(cab[2 * i] + ' 0', normalizarNomes(dados.slice(ini, fim)));
    }
  }
  return objs;
}
// Tabela xref clássica no startxref: "xref", subseções "<início> <quantidade>" com entradas "nnnnnnnnnn ggggg n|f" e
// "trailer <<". Rodada 4: antes bastava a palavra xref ou um objeto qualquer.
function conferirTabelaXref(t, off) {
  const re = /\s*(?:(trailer)\s*<<|(\d+)[ \t]+(\d+)[ \t]*(?:\r\n|\r|\n))/y, ent = /[ \t]*\d{10}[ \t]\d{5}[ \t][fn](?:[ \t]*\r\n|[ \t]*\r|[ \t]*\n|[ \t]+)/y;
  re.lastIndex = off + 4; let subsecoes = 0, total = 0;
  for (;;) {
    const m = re.exec(t);
    if (!m) invalido('tabela de referência cruzada do PDF malformada');
    if (m[1]) break;
    const n = Number(m[3]); if (++subsecoes > 100000 || (total += n) > 10000000) invalido('tabela de referência cruzada do PDF grande demais');
    ent.lastIndex = re.lastIndex;
    for (let i = 0; i < n; i++) if (!ent.exec(t)) invalido('tabela de referência cruzada do PDF malformada');
    re.lastIndex = ent.lastIndex;
  }
  if (!subsecoes) invalido('tabela de referência cruzada do PDF vazia');
}
// Fluxo de referência cruzada no startxref (PDF 1.5+): /Type /XRef, /Size, /W com três larguras e, decodificado, exatamente
// (soma de /W [+1 byte do preditor PNG]) bytes por entrada declarada em /Index (ou [0 Size]).
function conferirFluxoXref(alvo) {
  if (!alvo || !/\/Type\s*\/XRef\b/.test(alvo.dic)) invalido('referência cruzada do PDF aponta para um objeto que não é a tabela de referência cruzada');
  const size = Number(/\/Size\s+(\d+)/.exec(alvo.dic)?.[1]), w = /\/W\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(alvo.dic);
  if (!Number.isInteger(size) || !w) invalido('fluxo de referência cruzada do PDF sem /Size ou /W');
  const largura = Number(w[1]) + Number(w[2]) + Number(w[3]);
  if (!largura || largura > 32) invalido('fluxo de referência cruzada do PDF com /W inválido');
  const idx = /\/Index\s*\[([^\]]*)\]/.exec(alvo.dic), nums = idx ? idx[1].trim().split(/\s+/).filter(Boolean).map(Number) : [0, size];
  if (nums.length % 2 || nums.some(x => !Number.isInteger(x) || x < 0)) invalido('fluxo de referência cruzada do PDF com /Index inválido');
  let entradas = 0; for (let i = 1; i < nums.length; i += 2) entradas += nums[i];
  const pred = Number(/\/Predictor\s+(\d+)/.exec(alvo.dic)?.[1] ?? 1);
  if (pred >= 10 && Number(/\/Columns\s+(\d+)/.exec(alvo.dic)?.[1] ?? 1) !== largura) invalido('fluxo de referência cruzada do PDF com preditor incoerente');
  if (pred > 1 && pred < 10) invalido('fluxo de referência cruzada do PDF com preditor não aceito');
  if (alvo.dados.length !== entradas * (largura + (pred >= 10 ? 1 : 0))) invalido('fluxo de referência cruzada do PDF com tamanho incoerente');
}
const referencia = (texto, chave) => { const m = new RegExp('/' + chave + '\\s+(\\d+)\\s+(\\d+)\\s+R').exec(texto); return m ? m[1] + ' ' + m[2] : null; };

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
  // Rodada 4: o alvo do startxref precisa ser a ESTRUTURA de referência cruzada, não um objeto qualquer.
  const tabelaXref = /^xref\b/.test(noOff);
  if (tabelaXref) conferirTabelaXref(t, off);
  else if (!/^\d+\s+\d+\s+obj\b/.test(noOff)) invalido('referência cruzada do PDF inválida');
  let alvoXref = null;
  const textos = [t], fluxosDeObjetos = [];
  let inflado = 0, objetos = 0;
  // Fluxos: decodifica as cadeias de filtros de texto (limite total) para inspecionar dicionários e fluxos de objetos.
  for (const m of t.matchAll(/\b(\d+)\s+(\d+)\s+obj\b/g)) {
    if (++objetos > 200000) invalido('PDF com objetos demais');
    const ini = m.index + m[0].length, fimObj = t.indexOf('endobj', ini);
    if (fimObj < 0) invalido('objeto PDF sem fim (endobj)');
    const corpo = t.slice(ini, fimObj), st = /\bstream(\r\n|\n|\r)/.exec(corpo);
    if (!st) continue;
    const dic = normalizarNomes(corpo.slice(0, st.index)), dIni = ini + st.index + st[0].length;
    const dFim = t.lastIndexOf('endstream', fimObj);
    if (dFim < dIni) invalido('fluxo PDF sem fim (endstream)');
    const nomes = nomesDe(dic), filtros = filtrosDoFluxo(dic), estrutural = nomes.has('ObjStm') || nomes.has('XRef');
    const imagem = FILTROS_IMAGEM.has(filtros.at(-1));
    if (imagem && (estrutural || (filtros.at(-1) !== 'DCTDecode' && !nomes.has('Image')))) invalido('PDF com compactação de imagem fora de imagem');
    if (nomes.has('ObjStm') && /\/(DecodeParms|DP)\b/.test(dic)) invalido('PDF com fluxo de objetos que não dá para inspecionar');
    const ehAlvo = !tabelaXref && m.index === off;
    let dados = b.subarray(dIni, dFim);
    for (const f of imagem ? filtros.slice(0, -1) : filtros) {
      if (f === 'ASCII85Decode') dados = ascii85(dados);
      else if (f === 'ASCIIHexDecode') dados = asciiHex(dados);
      else {
        try { dados = inflateSync(dados, { maxOutputLength: LIMITE_PDF_INFLADO - inflado, finishFlush: constants.Z_SYNC_FLUSH }); }
        catch (e) { invalido(e?.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError ? 'PDF grande demais para conferir' : 'fluxo compactado do PDF corrompido'); }
      }
      if (inflado + dados.length > LIMITE_PDF_INFLADO) invalido('PDF grande demais para conferir');
    }
    // Imagem JPEG dentro do PDF: passa pela mesma validação estrutural do JPEG enviado sozinho.
    if (filtros.at(-1) === 'DCTDecode') {
      const fimDados = dados.length - (dados.at(-2) === 0x0d && dados.at(-1) === 0x0a ? 2 : /[\r\n]/.test(String.fromCharCode(dados.at(-1) ?? 0)) ? 1 : 0);
      try { validarJpeg(dados.subarray(0, fimDados)); } catch (e) { invalido('imagem JPEG dentro do PDF inválida' + (e instanceof ArquivoInvalido ? ' (' + e.message + ')' : '')); }
    }
    if (ehAlvo) alvoXref = { dic, dados };
    if (imagem || !filtros.length) { if (nomes.has('ObjStm')) fluxosDeObjetos.push({ dic, dados: dados.toString('latin1') }); continue; }
    inflado += dados.length; textos.push(dados.toString('latin1'));
    if (nomes.has('ObjStm')) fluxosDeObjetos.push({ dic, dados: dados.toString('latin1') });
  }
  if (!objetos) invalido('PDF sem objetos');
  if (!tabelaXref) conferirFluxoXref(alvoXref);
  const todos = new Set();
  for (const x of textos) for (const n of nomesDe(x)) todos.add(n);
  if (todos.has('Encrypt')) invalido('PDF protegido (criptografado) não é aceito: gere o PDF sem senha');
  const ativos = [...NOMES_ATIVOS].filter(n => todos.has(n));
  if (ativos.length) invalido('PDF com conteúdo ativo não é aceito (' + ativos.join(', ') + '): salve ou imprima como PDF simples');
  // /Root precisa apontar para um objeto que EXISTE e é o catálogo; o catálogo, para uma árvore de páginas que existe e
  // chega a ao menos uma página (reauditoria 3: /Root para objeto inexistente era aceito).
  const objs = objetosDoPdf(t, fluxosDeObjetos);
  const trailers = [...t.matchAll(/trailer\s*<<([\s\S]*?)>>\s*startxref/g)].map(m => normalizarNomes(m[1]));
  const xrefStm = [...t.matchAll(/\b\d+\s+\d+\s+obj\s*<<([\s\S]*?)>>\s*stream/g)].map(m => normalizarNomes(m[1])).filter(d => /\/Type\s*\/XRef\b/.test(d));
  const raiz = [...trailers, ...xrefStm].map(d => referencia(d, 'Root')).filter(Boolean).at(-1);
  if (!raiz) invalido('PDF sem catálogo (/Root)');
  const catalogo = objs.get(raiz);
  if (catalogo === undefined) invalido('PDF com /Root apontando para objeto inexistente');
  if (!/\/Type\s*\/Catalog\b/.test(catalogo)) invalido('PDF sem catálogo');
  const vistos = new Set();
  const temPagina = (ref, prof = 0) => {
    if (!ref || vistos.has(ref) || prof > 64 || vistos.size > 100000) return false;
    vistos.add(ref);
    const o = objs.get(ref);
    if (o === undefined) return false;
    if (/\/Type\s*\/Page(?![s\w])/.test(o)) return true;
    if (!/\/Type\s*\/Pages\b/.test(o)) return false;
    const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o)?.[1] ?? '';
    return [...kids.matchAll(/(\d+)\s+(\d+)\s+R/g)].some(k => temPagina(k[1] + ' ' + k[2], prof + 1));
  };
  const pages = referencia(catalogo, 'Pages');
  if (!pages || objs.get(pages) === undefined) invalido('PDF com árvore de páginas inexistente');
  if (!temPagina(pages)) invalido('PDF sem páginas');
}
