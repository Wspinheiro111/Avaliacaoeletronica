// Arquivos SINTÉTICOS e estruturalmente válidos para os testes (reauditoria P2-GERAL-10): PDF mínimo com xref correta,
// PNG com CRC e IDAT reais, JPEG sequencial pequeno. Nenhum dado real. Também monta variações inválidas.
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------- PDF
// objetos: corpo de cada objeto (string ou Buffer), numerados a partir de 1. O 1 é o catálogo.
export function montarPdf(objetos, { versao = '1.4', depois = '' } = {}) {
  const partes = [Buffer.from(`%PDF-${versao}\n%\xe2\xe3\xcf\xd3\n`, 'latin1')], offs = [];
  let tam = partes[0].length;
  objetos.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : Buffer.from(o, 'latin1'), Buffer.from('\nendobj\n')]);
    offs.push(tam); partes.push(b); tam += b.length;
  });
  const xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')
    + `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${tam}\n%%EOF\n` + depois;
  partes.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(partes);
}
const fluxo = (dic, dados) => Buffer.concat([Buffer.from(`<< ${dic} /Length ${dados.length} >>\nstream\n`, 'latin1'), dados, Buffer.from('\nendstream')]);
const conteudo = fluxo('', Buffer.from('BT 20 100 Td (Documento sintetico de teste) Tj ET'));
const paginas = ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>', conteudo];
export const pdfValido = (extraCatalogo = '', extras = []) => montarPdf([`<< /Type /Catalog /Pages 2 0 R ${extraCatalogo}>>`, ...paginas, ...extras]);
// JavaScript escondido: nome com escape #xx, e dentro de um fluxo de objetos comprimido (ObjStm).
export const pdfJsEscapado = () => pdfValido('/OpenAction 5 0 R ', ['<< /S /J#61vaScript /J#53 (app.alert(1)) >>']);
export function pdfJsEmObjStm() {
  const corpo = Buffer.from('6 0 << /S /JavaScript /JS (app.alert(1)) >>'), dados = deflateSync(corpo);
  return pdfValido('/OpenAction 6 0 R ', [fluxo('/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode', dados)]);
}
export const pdfAnexoEmbutido = () => pdfValido('/Names << /EmbeddedFiles 5 0 R >> ', ['<< /Names [(x.exe) 6 0 R] >>', '<< /Type /Filespec /F (x.exe) >>']);
export const pdfCriptografado = () => { const b = pdfValido().toString('latin1').replace('/Root 1 0 R', '/Root 1 0 R /Encrypt << /Filter /Standard /V 1 >>'); return Buffer.from(b, 'latin1'); };
export const pdfSemPaginas = () => montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>']);

// ---------------------------------------------------------------- PNG
const TAB = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = TAB[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function blocoPng(tipo, dados) {
  const t = Buffer.concat([Buffer.from(tipo, 'latin1'), dados]), b = Buffer.alloc(12 + dados.length);
  b.writeUInt32BE(dados.length, 0); t.copy(b, 4); b.writeUInt32BE(crc(t), 8 + dados.length);
  return b;
}
const ASS = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Imagem w x h RGB 8 bits; linhas com filtro 0. `brutos` substitui os dados descomprimidos (para montar bombas e erros).
export function montarPng(w = 4, h = 3, { brutos, extras = [] } = {}) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const px = brutos ?? Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 40 + y * 30)])));
  return Buffer.concat([ASS, blocoPng('IHDR', ihdr), ...extras, blocoPng('IDAT', deflateSync(px)), blocoPng('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- JPEG
// 16x16, sequencial (baseline), 4:2:0, gerado uma vez com Pillow a partir de um desenho sintético (dois retângulos).
export const JPEG_VALIDO = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAeEAAABAcAAAAAAAAAAAAAAAAFERITAAEVI0JRYf/EABUBAQEAAAAAAAAAAAAAAAAAAAMF/8QAIBEAAAILAAAAAAAAAAAAAAAAABETFCMkMVFiY4GR8P/aAAwDAQACEQMRAD8AuMi1LZsOuqzSRFye4AwtVHrDTSc1GZ8lqAyE1Rm+00rBRmXZagDBNLevuupwSRH2e4kuSldzPUOMM0SUj//Z', 'base64');

export const PDF_VALIDO = pdfValido(), PNG_VALIDO = montarPng();

// ---------------------------------------------------------------- rodada 3 (P2-GERAL-10)
// JPEG PROGRESSIVO sintético (24x16, gerado com Pillow a partir de pixels aleatórios; nenhum dado real).
export const JPEG_PROGRESSIVO = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAQABgDASIAAhEBAxEB/8QAFwAAAwEAAAAAAAAAAAAAAAAAAAYHBP/EABcBAAMBAAAAAAAAAAAAAAAAAAQFBgf/2gAMAwEAAhADEAAAAZVQFV1NfOxuIHN//8QAGxAAAwEAAwEAAAAAAAAAAAAAAQIDBAAFESP/2gAIAQEAAQUCwTogxKynrYvPmP62yD04pFH/AP/EACARAAECBgMBAAAAAAAAAAAAAAECAwAEEjFBYQVxwfD/2gAIAQMBAT8B5V9LYNJtbA8+7h6eVLqpbJF951H/xAAbEQABBAMAAAAAAAAAAAAAAAACAAEGEQMEQv/aAAgBAgEBPwHejt8rPGmM7cV//8QAIhAAAQMEAAcAAAAAAAAAAAAAAQIRIQASMWEDQVFxkdHw/9oACAEBAAY/AnSmOaS57VwyRYpXTGvvVRKk5AOBQsSWAjWN0l12tMjdLFzgQxjzFf/EAB0QAQACAgMBAQAAAAAAAAAAAAERITFRAEFhgbH/2gAIAQEAAT8hzSpUyMuXcVeIji4IJMmX1V+RffDyhYASbK/IoMYBRe66xF7EPN44I8Hbdwgx91p4JaiGUhgwRo5//9oADAMBAAIAAwAAABAoH//EABsRAQEBAAIDAAAAAAAAAAAAAAEhEQAxUZGh/9oACAEDAQE/ECBUhKaGKimNNYhXajiyyCeQjv0vwnP/xAAcEQABBAMBAAAAAAAAAAAAAAABABEhMVFhsfD/2gAIAQIBAT8QKZeRuHOsv7CMQjWur//EABoQAQEBAQEBAQAAAAAAAAAAAAERMSEAQVH/2gAIAQEAAT8QFgBMcwGTiEIK2F9JcRSrArQDabchQl+05+aZQBNDOPB2kVpUFEJgxxMPF9BFuzlIrki2qQlHW9QcLqF8FESCHP/Z', 'base64');
// Mesmo JPEG com os dados de TODAS as varreduras removidos (ficam só os cabeçalhos SOS): caso do auditor.
export function semDadosDeVarredura(j) {
  const partes = []; let p = 2, ultimo = 0;
  while (p < j.length) {
    while (j[p] === 0xff) p++;
    const m = j[p++];
    if (m === 0xd9) break;
    const fimSeg = p + j.readUInt16BE(p);
    if (m !== 0xda) { p = fimSeg; continue; }
    let q = fimSeg;
    while (!(j[q] === 0xff && j[q + 1] !== 0 && !(j[q + 1] >= 0xd0 && j[q + 1] <= 0xd7))) q++;
    partes.push(j.subarray(ultimo, fimSeg)); ultimo = q; p = q;
  }
  partes.push(j.subarray(ultimo));
  return Buffer.concat(partes);
}
// PDF cujo /Root aponta para um objeto que não existe.
export const pdfRootInexistente = () => Buffer.from(pdfValido().toString('latin1').replace('/Root 1 0 R', '/Root 9 0 R'), 'latin1');
// Conteúdo da página com filtros encadeados (a ordem do array é a ordem de DECODIFICAÇÃO).
const codificar = (filtros, dados) => [...filtros].reverse().reduce((d, f) => f === 'FlateDecode' ? deflateSync(d)
  : f === 'ASCIIHexDecode' ? Buffer.from(d.toString('hex') + '>') : f === 'ASCII85Decode' ? Buffer.from(ascii85(d) + '~>', 'latin1') : Buffer.from('xxxx'), dados);
function ascii85(d) {
  let s = '';
  for (let i = 0; i < d.length; i += 4) {
    const g = Buffer.alloc(4); d.copy(g, 0, i, i + 4); const k = Math.min(4, d.length - i);
    let n = g.readUInt32BE(0); if (n === 0 && k === 4) { s += 'z'; continue; }
    const c = []; for (let j = 0; j < 5; j++) { c.unshift(String.fromCharCode(33 + (n % 85))); n = Math.floor(n / 85); }
    s += c.join('').slice(0, k + 1);
  }
  return s;
}
export const pdfComFiltros = (filtros, texto = 'BT 20 100 Td (Documento sintetico) Tj ET') => montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', paginas[0], paginas[1],
  fluxo('/Filter [' + filtros.map(f => '/' + f).join(' ') + ']', codificar(filtros, Buffer.from(texto)))]);
// JavaScript num fluxo de objetos codificado com ASCII85 + Flate (antes, filtros encadeados não eram inspecionados).
export function pdfJsEmObjStmEncadeado() {
  const corpo = Buffer.from('6 0 << /S /JavaScript /JS (app.alert(1)) >>');
  return pdfValido('/OpenAction 6 0 R ', [fluxo('/Type /ObjStm /N 1 /First 4 /Filter [/ASCII85Decode /FlateDecode]', codificar(['ASCII85Decode', 'FlateDecode'], corpo))]);
}
// Página com uma imagem JPEG (DCTDecode); a imagem pode ser inválida.
export const pdfComJpeg = jpeg => montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', paginas[0],
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>',
  fluxo('', Buffer.from('q 24 0 0 16 10 10 cm /Im0 Do Q')),
  fluxo('/Type /XObject /Subtype /Image /Width 24 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', jpeg)]);

// ---------------------------------------------------------------- PDF, rodada 4 (P2-GERAL-10): casos do auditor
const pagImagem = (dicImg, dados) => montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', paginas[0],
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>',
  fluxo('', Buffer.from('q 24 0 0 16 10 10 cm /Im0 Do Q')),
  fluxo('/Type /XObject /Subtype /Image /Width 24 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 ' + dicImg, dados)]);
// Imagem JPX (JPEG 2000) com dados inválidos: antes aceita sem inspeção.
export const pdfComJpxInvalido = () => pagImagem('/Filter /JPXDecode', Buffer.from('isto nao e JPEG 2000'));
export const pdfComFiltroImagem = f => pagImagem('/Filter /' + f, Buffer.from('dados nao inspecionados'));
// Fluxo Flate corrompido com a CHAVE /Filter escapada (/Filt#65r): antes o fluxo não era descomprimido.
export const pdfFlateInvalidoChaveEscapada = (chave = '/Filt#65r', valor = '/FlateDecode') => montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', paginas[0], paginas[1],
  fluxo(chave + ' ' + valor, Buffer.from('nao e zlib'))]);
// JavaScript num fluxo de objetos com /Type e /Filter escapados: antes não era descomprimido nem inspecionado.
export function pdfJsObjStmChavesEscapadas() {
  const corpo = Buffer.from('6 0 << /S /JavaScript /JS (app.alert(1)) >>');
  return pdfValido('/OpenAction 6 0 R ', [fluxo('/Typ#65 /ObjStm /N 1 /First 4 /Filt#65r /Fl#61teDecode', deflateSync(corpo))]);
}
// startxref apontando para um objeto comum (o catálogo) em vez da tabela xref.
export function pdfXrefParaObjetoComum() {
  const t = pdfValido().toString('latin1'), off = t.indexOf('1 0 obj');
  return Buffer.from(t.replace(/startxref\n\d+\n/, `startxref\n${off}\n`), 'latin1');
}
// Tabela xref com entrada malformada.
export const pdfXrefMalformada = () => Buffer.from(pdfValido().toString('latin1').replace(/0000000000 65535 f \n/, 'xxxxxxxxxx 65535 f \n'), 'latin1');
// PDF 1.5 com fluxo de referência cruzada (/Type /XRef), com ou sem preditor PNG; "quebrar" desalinha o tamanho.
export function pdfComXrefStream({ preditor = false, quebrar = false, tipo = '/XRef' } = {}) {
  const objetos = ['<< /Type /Catalog /Pages 2 0 R >>', ...paginas];
  const partes = [Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1')], offs = [];
  let tam = partes[0].length;
  objetos.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : Buffer.from(o, 'latin1'), Buffer.from('\nendobj\n')]);
    offs.push(tam); partes.push(b); tam += b.length;
  });
  const n = objetos.length + 2, linhas = [];
  const linha = (tipoE, campo2, campo3) => { const r = Buffer.alloc(7); r[0] = tipoE; r.writeUInt32BE(campo2, 1); r.writeUInt16BE(campo3, 5); return r; };
  linhas.push(linha(0, 0, 65535)); for (const o of offs) linhas.push(linha(1, o, 0)); linhas.push(linha(1, tam, 0));
  let cru = preditor ? Buffer.concat(linhas.map(l => Buffer.concat([Buffer.from([0]), l]))) : Buffer.concat(linhas);
  if (quebrar) cru = cru.subarray(0, cru.length - 3);
  const dados = deflateSync(cru);
  const dic = `/Type ${tipo} /Size ${n} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode` + (preditor ? ' /DecodeParms << /Columns 7 /Predictor 12 >>' : '');
  partes.push(Buffer.from(`${n - 1} 0 obj\n`), fluxo(dic, dados), Buffer.from(`\nendobj\nstartxref\n${tam}\n%%EOF\n`));
  return Buffer.concat(partes);
}
// Nomes com escapes que não formam chaves (decodificariam para espaço) e string com "#": continuam aceitos.
export const pdfNomesEstranhosValidos = () => pdfValido('/A#20B 1 /PieceInfo << /W9 << /Private (http://exemplo.invalid/#frag) >> >> ');
