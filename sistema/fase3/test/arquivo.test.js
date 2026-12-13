// Reauditoria da auditoria geral, P2-GERAL-10: validação estrutural de PDF, JPEG e PNG, num ponto só, usada pelos anexos
// da inscrição, pelos cartões e pelos anexos da substituição. Antes só o prefixo era conferido.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { iniciar, dadosValidos, PDF, comIdentidade } from './apoio.js';
import * as A from './arquivos-sinteticos.js';

const validar = async (mime, buf) => (await import('../src/arquivo.js')).validarArquivo(mime, buf);
const recusa = async (mime, buf, re) => { const m = await validar(mime, buf); assert.ok(m, 'devia recusar'); if (re) assert.match(m, re); };

test('P2-GERAL-10: arquivos válidos são aceitos (PDF com xref, PNG, JPEG sequencial)', async () => {
  assert.equal(await validar('application/pdf', A.PDF_VALIDO), null);
  assert.equal(await validar('application/pdf', A.montarPdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>'], { versao: '2.0' })), null);
  assert.equal(await validar('image/png', A.PNG_VALIDO), null);
  assert.equal(await validar('image/png', A.montarPng(1, 1)), null);
  assert.equal(await validar('image/jpeg', A.JPEG_VALIDO), null);
});

test('P2-GERAL-10: PDF falso ou com conteúdo ativo é recusado', async () => {
  await recusa('application/pdf', Buffer.from('%PDF-1.4\n<html><script>alert(1)</script></html>\n'), /fim|startxref/);
  await recusa('application/pdf', Buffer.from('%PDF-1.4\n% só cabeçalho\n%%EOF\n'), /startxref/);
  await recusa('application/pdf', A.PDF_VALIDO.subarray(0, A.PDF_VALIDO.length - 40));
  await recusa('application/pdf', Buffer.concat([A.PDF_VALIDO, Buffer.from('<html><script>alert(1)</script>')]), /%%EOF/);
  await recusa('application/pdf', A.pdfValido('/OpenAction 5 0 R ', ['<< /S /JavaScript /JS (app.alert(1)) >>']), /JavaScript/);
  await recusa('application/pdf', A.pdfJsEscapado(), /JavaScript/);
  await recusa('application/pdf', A.pdfJsEmObjStm(), /JavaScript/);
  await recusa('application/pdf', A.pdfAnexoEmbutido(), /EmbeddedFiles/);
  await recusa('application/pdf', A.pdfValido('/AcroForm << /XFA 5 0 R >> ', ['<< >>']), /XFA/);
  await recusa('application/pdf', A.pdfValido('', ['<< /S /Launch /F (cmd.exe) >>']), /Launch/);
  await recusa('application/pdf', A.pdfCriptografado(), /criptografado/);
  await recusa('application/pdf', A.pdfSemPaginas(), /páginas/);
  // startxref apontando para o lugar errado.
  await recusa('application/pdf', Buffer.from(A.PDF_VALIDO.toString('latin1').replace(/startxref\n\d+/, 'startxref\n20'), 'latin1'), /referência cruzada/);
  // Bomba de descompressão dentro do PDF: limite de processamento.
  await recusa('application/pdf', A.pdfValido('', [Buffer.concat([Buffer.from('<< /Filter /FlateDecode /Length 0 >>\nstream\n'), deflateSync(Buffer.alloc(40 * 1024 * 1024)), Buffer.from('\nendstream')])]), /grande demais/);
});

test('P2-GERAL-10: PNG corrompido, truncado, com sobra ou bomba é recusado', async () => {
  const png = A.PNG_VALIDO;
  await recusa('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  await recusa('image/png', png.subarray(0, png.length - 5), /truncado|fim/);
  await recusa('image/png', Buffer.concat([png, Buffer.from('<html>')]), /depois do fim/);
  const crc = Buffer.from(png); crc[30] ^= 0xff; await recusa('image/png', crc, /CRC/);
  await recusa('image/png', A.montarPng(4, 3, { brutos: Buffer.alloc(10) }), /incompletos|corrompidos/);
  await recusa('image/png', A.montarPng(4, 3, { brutos: Buffer.alloc(13 * 3, 9) }), /filtro/);
  await recusa('image/png', A.montarPng(4, 3, { extras: [A.blocoPng('ABCD', Buffer.alloc(1))] }), /crítico/);
  // Bomba: IHDR pequeno e IDAT que descomprime muito mais que o esperado.
  await recusa('image/png', A.montarPng(4, 3, { brutos: Buffer.alloc(30 * 1024 * 1024) }), /corrompidos|incompletos/);
  await recusa('image/png', A.montarPng(30000, 2), /limite/);
});

test('P2-GERAL-10: JPEG truncado, corrompido ou com sobra é recusado', async () => {
  const j = A.JPEG_VALIDO;
  await recusa('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Buffer.alloc(14)]));
  await recusa('image/jpeg', j.subarray(0, j.length - 30), /truncado/);
  await recusa('image/jpeg', Buffer.concat([j, Buffer.from('<html><script>alert(1)</script>')]), /depois do fim/);
  const sos = j.lastIndexOf(Buffer.from([0xff, 0xda])), ruim = Buffer.from(j);
  ruim.fill(0xff, sos + 20, sos + 60); await recusa('image/jpeg', ruim);
  await recusa('image/jpeg', Buffer.concat([j.subarray(0, sos), Buffer.from([0xff, 0xd9])]), /sem dados/);
});

test('P2-GERAL-10: anexo da inscrição, cartão e anexo da substituição recusam arquivo inválido com 415 e nada gravam', async t => {
  const env = await iniciar(t); await env.abrir();
  const falso = Buffer.from('%PDF-1.4\n<html><script>alert(1)</script></html>\n').toString('base64');
  const e = await env.novaEntidade('CTG fictício arquivos', 'arq1x');
  let i = (await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(4, 8800), versao: i.versao }, e.token)).dados;
  let r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'x.pdf', mime: 'application/pdf', conteudo: falso, versao: i.versao }, e.token);
  assert.equal(r.status, 415); assert.equal(r.dados.codigo, 'W9_FASE3_ARQUIVO_INVALIDO');
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
  assert.equal(i.anexos.length, 0);
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/documentos/cartao_tradicionalista', 'POST', await comIdentidade(env, i.id, { referencia: i.dados.dancarinos[0].documento, numero_mtg: 'M1', nome: 'c.jpg', mime: 'image/jpeg', conteudo: Buffer.concat([A.JPEG_VALIDO, Buffer.from('<html>')]).toString('base64'), versao: 0 }, e.token), e.token);
  assert.equal(r.status, 415); assert.equal(r.dados.codigo, 'W9_FASE3_ARQUIVO_INVALIDO');
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/documentos/cartao_tradicionalista', 'POST', await comIdentidade(env, i.id, { referencia: i.dados.dancarinos[0].documento, numero_mtg: 'M1', nome: 'c.jpg', mime: 'image/jpeg', conteudo: A.JPEG_VALIDO.toString('base64'), versao: 0 }, e.token), e.token);
  assert.equal(r.status, 201, 'JPEG válido aceito no cartão');
  // Substituição: grupo aprovado, pedido com comprovante falso.
  const a = await env.aprovada('CTG fictício arquivos subst');
  const sai = a.inscricao.dados.dancarinos[0];
  r = await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/substituicoes', 'POST', { sai: sai.documento, entra: { nome: 'Substituto fictício', par: sai.par, nascimento: '1995-01-01', documento: 'SUBARQ1' }, motivo: 'Lesão (teste)', anexos: [{ tipo: 'comprovante', nome: 'c.pdf', mime: 'application/pdf', conteudo: falso }] }, a.token);
  assert.equal(r.status, 415, JSON.stringify(r.dados)); assert.equal(r.dados.codigo, 'W9_FASE3_ARQUIVO_INVALIDO');
  r = await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/substituicoes', 'POST', { sai: sai.documento, entra: { nome: 'Substituto fictício', par: sai.par, nascimento: '1995-01-01', documento: 'SUBARQ1' }, motivo: 'Lesão (teste)', anexos: [{ tipo: 'comprovante', nome: 'c.pdf', mime: 'application/pdf', conteudo: PDF }] }, a.token);
  assert.equal(r.status, 201, JSON.stringify(r.dados).slice(0, 300));
});
