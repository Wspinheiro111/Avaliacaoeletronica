// Reauditoria 4 da auditoria geral, P2-GERAL-10: casos do auditor que a validação de 860b961 aceitava (JPX inválido, Flate
// inválido com nome de chave escapado, startxref apontando para objeto comum) e o subconjunto restrito de PDF:
// nomes lidos de um jeito só, filtros de imagem não inspecionáveis recusados, estrutura do startxref conferida.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from './arquivos-sinteticos.js';

const validar = async (mime, buf) => (await import('../src/arquivo.js')).validarArquivo(mime, buf);
const aceita = async (buf, nome) => assert.equal(await validar('application/pdf', buf), null, nome);
const recusa = async (buf, re, nome) => { const m = await validar('application/pdf', buf); assert.ok(m, (nome ?? '') + ': devia recusar'); if (re) assert.match(m, re, nome); };

test('P2-GERAL-10 (rodada 4): caso do auditor, PDF com imagem JPX inválida é recusado; JPX, CCITT e JBIG2 não são aceitos sem inspeção', async () => {
  await recusa(A.pdfComJpxInvalido(), /JPXDecode não dá para inspecionar/);
  for (const f of ['JPXDecode', 'CCITTFaxDecode', 'JBIG2Decode']) await recusa(A.pdfComFiltroImagem(f), /não dá para inspecionar/, f);
  await aceita(A.pdfComJpeg(A.JPEG_VALIDO), 'JPEG (DCT) validado continua aceito');
});

test('P2-GERAL-10 (rodada 4): caso do auditor, Flate inválido com a chave /Filter escapada é descomprimido e recusado', async () => {
  await recusa(A.pdfFlateInvalidoChaveEscapada('/Filter'), /corrompido/, 'chave normal');
  await recusa(A.pdfFlateInvalidoChaveEscapada(), /corrompido/, 'chave /Filt#65r');
  await recusa(A.pdfFlateInvalidoChaveEscapada('/#46ilter', '/Fl#61teDecode'), /corrompido/, 'chave e valor escapados');
  await recusa(A.pdfFlateInvalidoChaveEscapada('/Filt#65r', '/JBIG#32Decode'), /não dá para inspecionar/, 'filtro escapado não inspecionável');
  // O mesmo truque escondia JavaScript num fluxo de objetos: agora é descomprimido e o conteúdo ativo é encontrado.
  await recusa(A.pdfJsObjStmChavesEscapadas(), /conteúdo ativo/);
});

test('P2-GERAL-10 (rodada 4): caso do auditor, startxref apontando para objeto comum é recusado; a estrutura apontada é conferida', async () => {
  await recusa(A.pdfXrefParaObjetoComum(), /não é a tabela de referência cruzada/);
  await recusa(A.pdfXrefMalformada(), /referência cruzada do PDF malformada/);
  await recusa(A.pdfComXrefStream({ quebrar: true }), /tamanho incoerente/);
  await recusa(A.pdfComXrefStream({ tipo: '/XObject' }), /não é a tabela de referência cruzada/);
  // Controles: tabela xref clássica e fluxo /XRef (com e sem preditor PNG) válidos continuam aceitos.
  await aceita(A.pdfValido(), 'xref clássica');
  await aceita(A.pdfComXrefStream(), 'fluxo XRef');
  await aceita(A.pdfComXrefStream({ preditor: true }), 'fluxo XRef com preditor 12');
  await aceita(A.pdfComXrefStream({ tipo: '/X#52ef' }), 'fluxo XRef com /Type escapado');
});

test('P2-GERAL-10 (rodada 4): nomes com escape que não formam chave e strings com "#" não causam recusa indevida', async () => {
  await aceita(A.pdfNomesEstranhosValidos());
  await recusa(A.pdfJsEscapado(), /conteúdo ativo/, 'JavaScript escapado continua recusado');
});
