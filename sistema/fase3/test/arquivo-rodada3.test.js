// Reauditoria 3 da auditoria geral, P2-GERAL-10: casos do auditor e variantes que antes passavam sem inspeção completa.
// JPEG progressivo agora é DECODIFICADO (antes só se conferia o enchimento); /Root precisa resolver para o catálogo;
// filtros de texto encadeados são decodificados e inspecionados; filtros que não dá para inspecionar são recusados.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from './arquivos-sinteticos.js';

const validar = async (mime, buf) => (await import('../src/arquivo.js')).validarArquivo(mime, buf);
const aceita = async (mime, buf) => assert.equal(await validar(mime, buf), null);
const recusa = async (mime, buf, re) => { const m = await validar(mime, buf); assert.ok(m, 'devia recusar'); if (re) assert.match(m, re); };

test('P2-GERAL-10 (rodada 3): JPEG progressivo válido é aceito; sem os dados das varreduras é recusado', async () => {
  await aceita('image/jpeg', A.JPEG_PROGRESSIVO);
  const vazio = A.semDadosDeVarredura(A.JPEG_PROGRESSIVO);
  assert.ok(vazio.length < A.JPEG_PROGRESSIVO.length, 'o caso remove os dados das varreduras');
  await recusa('image/jpeg', vazio, /truncad|sem dados/);
  // Dados de uma varredura no meio trocados por zeros: códigos Huffman inexistentes.
  const sos = [...A.JPEG_PROGRESSIVO.entries()].filter(([i, x]) => x === 0xff && A.JPEG_PROGRESSIVO[i + 1] === 0xda).map(([i]) => i);
  const ruim = Buffer.from(A.JPEG_PROGRESSIVO), ini = sos[2] + 2 + ruim.readUInt16BE(sos[2] + 2);
  ruim.fill(0x00, ini, sos[3]); await recusa('image/jpeg', ruim);
});

test('P2-GERAL-10 (rodada 3): PDF com /Root apontando para objeto inexistente é recusado', async () => {
  await aceita('application/pdf', A.pdfValido());
  await recusa('application/pdf', A.pdfRootInexistente(), /Root/);
});

test('P2-GERAL-10 (rodada 3): filtros encadeados de texto são decodificados e inspecionados; os não inspecionáveis são recusados', async () => {
  await aceita('application/pdf', A.pdfComFiltros(['ASCII85Decode', 'FlateDecode']));
  await aceita('application/pdf', A.pdfComFiltros(['ASCIIHexDecode', 'ASCII85Decode', 'FlateDecode']));
  await recusa('application/pdf', A.pdfJsEmObjStmEncadeado(), /conteúdo ativo/);
  await recusa('application/pdf', A.pdfComFiltros(['LZWDecode']), /não dá para inspecionar/);
  await recusa('application/pdf', A.pdfComFiltros(['FlateDecode', 'RunLengthDecode']), /não dá para inspecionar/);
  await recusa('application/pdf', A.pdfComFiltros(['DCTDecode', 'FlateDecode']), /imagem/);
});

test('P2-GERAL-10 (rodada 3): imagem JPEG dentro do PDF passa pela mesma validação do JPEG', async () => {
  await aceita('application/pdf', A.pdfComJpeg(A.JPEG_PROGRESSIVO));
  await aceita('application/pdf', A.pdfComJpeg(A.JPEG_VALIDO));
  await recusa('application/pdf', A.pdfComJpeg(A.semDadosDeVarredura(A.JPEG_PROGRESSIVO)), /JPEG dentro do PDF/);
});
