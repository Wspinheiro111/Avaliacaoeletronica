// Investigação das observações da seção 6 da auditoria geral (GPT, c20ce95). NÃO são testes de regressão:
// cada caso registra, com t.diagnostic, o comportamento OBSERVADO no código atual, sem presumir que seja falha.
// As asserções descrevem o que acontece hoje; a classificação (defeito, limitação conhecida, controle suficiente)
// está em docs/W9-FASE3-AUDITORIA-GERAL-CORRECOES.md. Fora de npm test, de propósito (não trava comportamento).
//   npm run test:investigacao                     # SQLite
//   W9_FASE3_PG=1 npm run test:investigacao       # PostgreSQL 16 (inclui a restauração integral do backup, OBS-5)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { iniciar, configExemplo, dadosValidos, dancarino, PDF, EM_PG, comIdentidade, SEGUNDO } from './apoio.js';

let contas = 0;
const T = 'cartao_tradicionalista';
async function enviada(env, nome, dados = dadosValidos(4, 8000)) {
  const e = await env.novaEntidade(nome, 'inv' + (++contas) + 'x');
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token); let i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token); i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token); i = r.dados;
  return { ...e, inscricao: i };
}

test('OBS-1 (P2-GERAL-08, corrigido): cartão aprovado e autorização de menor deixam de valer depois de mudar nome e nascimento com o mesmo documento', async t => {
  const env = await iniciar(t); await env.abrir();
  const dados = dadosValidos(4, 8000); dados.dancarinos[0] = dancarino(8000, { nascimento: '2010-01-01', documento: 'OBS1-DOC' });
  const e = await enviada(env, 'CTG fictício OBS1', dados), id = e.inscricao.id, url = '/api/fase3/inscricoes/' + id + '/documentos';
  // Autorização do menor anexada e cartão do mesmo dançarino enviado e aprovado pela organização.
  let r = await env.req('/api/fase3/inscricoes/' + id, 'GET', undefined, e.token);
  r = await env.req('/api/fase3/inscricoes/' + id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: 'OBS1-DOC', nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: r.dados.versao }, e.token);
  assert.equal(r.status, 201);
  r = await env.req(url + '/' + T, 'POST', await comIdentidade(env, id, { referencia: 'OBS1-DOC', numero_mtg: 'MTG-1', nome: 'cartao.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, e.token), e.token);
  const c = r.dados.itens.find(x => x.referencia === 'OBS1DOC');
  r = await env.req(url + '/' + T + '/aprovar', 'POST', { referencia: 'OBS1-DOC', versao: c.versao, documento_id: c.documento_id, parecer: null }, env.coord);
  assert.equal(r.status, 200);
  // Organização devolve a inscrição; a entidade troca NOME e NASCIMENTO (agora adulto) mantendo o documento.
  let i = (await env.req('/api/fase3/inscricoes/' + id, 'GET', undefined, env.coord)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + id + '/devolver', 'POST', { mensagem: 'Ajuste a lista (investigação)', versao: i.versao }, env.coord)).dados;
  const novo = structuredClone(i.dados); novo.dancarinos[0] = { ...novo.dancarinos[0], nome: 'Outra pessoa fictícia', nascimento: '1990-05-05' };
  r = await env.req('/api/fase3/inscricoes/' + id, 'PUT', { dados: novo, versao: i.versao }, e.token);
  assert.equal(r.status, 200);
  const doc = (await env.req(url, 'GET', undefined, env.coord)).dados.itens.find(x => x.referencia === 'OBS1DOC');
  t.diagnostic(`cartão depois da troca de nome/nascimento: situacao=${doc.situacao}, reconferir=${doc.reconferir}, dancarino na tela=${doc.dancarino}`);
  // Em 7e0f170 o cartão continuava 'aprovado' (virou P2-GERAL-08). Corrigido: a aprovação é da identidade (documento+nome+nascimento).
  assert.equal(doc.situacao, 'faltando', 'cartão aprovado da pessoa anterior não vale para a pessoa nova');
  assert.equal(doc.reconferir, true); assert.equal(doc.dancarino, 'Outra pessoa fictícia');
  const aut = r.dados.anexos.filter(a => a.tipo === 'autorizacao_menor');
  t.diagnostic(`autorização de menor guardada: ${aut.length}, da identidade atual: ${aut.filter(a => a.identidade_atual).length}`);
  assert.equal(aut.filter(a => a.identidade_atual).length, 0);
  const hist = (await env.req('/api/fase3/inscricoes/' + id + '/historico', 'GET', undefined, env.coord)).dados.map(h => h.acao);
  t.diagnostic('histórico: ' + hist.join(' → '));
  assert.ok(hist.includes('dados_salvos'), 'a mudança fica no histórico com hash dos dados');
});

test('OBS-2: sorteio reiniciado ou desfeito repetidamente: cada vez fica na ata com a semente anterior e o motivo; não há limite', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const n of ['A', 'B', 'C', 'D']) await env.aprovada('CTG fictício OBS2 ' + n, n < 'C' ? '1ª RT' : '2ª RT');
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  const compromissos = [o.compromisso], primeiros = [];
  for (let k = 0; k < 5; k++) {
    o = (await env.req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, env.coord)).dados; primeiros.push(o.posicoes[0].entidade);
    o = (await env.req('/api/fase3/ordens/' + o.id + '/reiniciar', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: 'reinício ' + (k + 1) + ' (investigação)' }, env.coord)).dados; compromissos.push(o.compromisso);
  }
  const desfeitos = [];
  o = (await env.req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, env.coord)).dados; desfeitos.push(o.posicoes[0].entidade);
  for (let k = 0; k < 3; k++) {
    o = (await env.req('/api/fase3/ordens/' + o.id + '/desfazer', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: 'desfazer ' + (k + 1) + ' (investigação)' }, env.coord)).dados;
    o = (await env.req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, env.coord)).dados; desfeitos.push(o.posicoes[0].entidade);
  }
  const reg = o.registro.map(x => x.acao);
  t.diagnostic('1º lugar em cada tentativa após reiniciar: ' + primeiros.join(' | '));
  t.diagnostic('1º lugar após cada desfazer + sortear: ' + desfeitos.join(' | '));
  t.diagnostic('ata (ações): ' + reg.join(','));
  assert.equal(reg.filter(x => x === 'reiniciar').length, 5); assert.equal(reg.filter(x => x === 'desfazer').length, 3);
  assert.equal(new Set(compromissos).size, 6, 'cada reinício troca a semente e publica novo compromisso');
  assert.ok(o.registro.filter(x => x.acao === 'reiniciar').every(x => /^[0-9a-f]{32}$/.test(x.detalhe.sementeAnterior) && x.detalhe.motivo), 'semente anterior revelada e motivo na ata');
  // A entidade não vê a ata nem quantas vezes houve reinício antes da publicação.
  const ent = await env.novaEntidade('CTG fictício OBS2 leitor', 'inv' + (++contas) + 'x');
  assert.equal((await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, ent.token)).status, 403);
});

test('OBS-3 (P2-GERAL-10, corrigido): "%PDF-" + HTML é recusado pela validação estrutural; o download segue anexo, nosniff e CSP', async t => {
  const env = await iniciar(t); await env.abrir();
  const e = await enviada(env, 'CTG fictício OBS3'), id = e.inscricao.id;
  const poliglota = Buffer.from('%PDF-1.4\n<html><script>alert(1)</script></html>\n').toString('base64');
  let r = await env.req('/api/fase3/inscricoes/' + id, 'GET', undefined, e.token);
  r = await env.req('/api/fase3/inscricoes/' + id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'x.pdf', mime: 'application/pdf', conteudo: poliglota, versao: r.dados.versao }, e.token);
  t.diagnostic('upload de "%PDF-" + HTML: HTTP ' + r.status + ' ' + (r.dados.erro ?? ''));
  // Em 7e0f170 era aceito (201): virou P2-GERAL-10.
  assert.equal(r.status, 415); assert.equal(r.dados.codigo, 'W9_FASE3_ARQUIVO_INVALIDO');
  r = await env.req('/api/fase3/inscricoes/' + id, 'GET', undefined, e.token);
  r = await env.req('/api/fase3/inscricoes/' + id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'x.pdf', mime: 'application/pdf', conteudo: PDF, versao: r.dados.versao }, e.token);
  assert.equal(r.status, 201);
  const a = r.dados.anexos.at(-1);
  r = await env.req('/api/fase3/anexos/' + a.id, 'GET', undefined, env.coord);
  const h = Object.fromEntries(['content-type', 'content-disposition', 'x-content-type-options', 'content-security-policy'].map(k => [k, r.headers.get(k)]));
  t.diagnostic('cabeçalhos do download: ' + JSON.stringify(h));
  assert.equal(h['content-type'], 'application/pdf'); assert.match(h['content-disposition'], /^attachment;/); assert.equal(h['x-content-type-options'], 'nosniff');
  assert.match(h['content-security-policy'], /default-src 'self'/);
  // Formato declarado diferente do conteúdo é recusado.
  r = await env.req('/api/fase3/inscricoes/' + id, 'GET', undefined, e.token);
  r = await env.req('/api/fase3/inscricoes/' + id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'x.png', mime: 'image/png', conteudo: PDF, versao: r.dados.versao }, e.token);
  assert.equal(r.status, 415);
});

test('OBS-4 (P3-GERAL-11, corrigido): QR com etiqueta autenticada; número digitado exige confirmação e fica marcado como digitado', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício OBS4'), P = '/api/fase3/portaria/' + a.inscricao.id;
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const imp = (await env.req(P + '/crachas', 'GET', undefined, env.coord)).dados.crachas;
  const numeros = imp.map(c => c.numero);
  t.diagnostic('números emitidos: ' + numeros.join(',') + ' · conteúdo do QR: ' + imp[0].conteudo);
  assert.deepEqual(numeros, numeros.map((_, i) => numeros[0] + i), 'número sequencial continua sendo a identificação humana');
  // Em 7e0f170 o número digitado conferia na hora: virou P3-GERAL-11.
  let r = await env.req(P + '/ler', 'POST', { codigo: String(numeros[2]) }, env.coord);
  assert.equal(r.dados.resultado, 'identificar'); assert.equal(r.dados.cracha.origem, 'digitado');
  r = await env.req(P + '/ler', 'POST', { codigo: imp[3].conteudo.replace(/.$/, x => x === 'a' ? 'b' : 'a') }, env.coord);
  t.diagnostic('QR adulterado: HTTP ' + r.status + ' ' + r.dados.codigo);
  assert.equal(r.status, 409);
  assert.equal((await env.req(P + '/ler', 'POST', { codigo: '9999' }, env.coord)).status, 404);
});

test('OBS-6: configuração alterada depois de aprovações: aprovada continua aprovada; a tela mostra a conferência pela regra nova', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício OBS6');
  const cfg = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  const nova = configExemplo(); nova.modalidades[0].dancarinos = { min: 6, max: 32 };
  let r = await env.req('/api/fase3/config', 'PUT', { versao: cfg.versao, config: nova }, env.coord);
  assert.equal(r.status, 200);
  r = await env.req('/api/fase3/inscricoes/' + a.inscricao.id, 'GET', undefined, env.coord);
  const q = r.dados.conferencia.itens.find(x => x.id === 'qtd_dancarinos');
  t.diagnostic(`depois de mudar o mínimo para 6: situacao=${r.dados.situacao}, item qtd_dancarinos=${q.estado} (${q.rotulo})`);
  assert.equal(r.dados.situacao, 'aprovada'); assert.equal(q.estado, 'bloqueio', 'OBSERVADO: a conferência exibida usa a configuração vigente');
  const h = (await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/historico', 'GET', undefined, env.coord)).dados.find(x => x.acao === 'aprovada');
  t.diagnostic('histórico da aprovação registra a versão da configuração usada: config_versao=' + h.detalhe.config_versao);
  assert.equal(h.detalhe.config_versao, cfg.versao);
});

test('OBS-5: backup da fase 3 (pg_dump -Fc) restaurado por inteiro em banco novo; runtime sobe e os dados conferem', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício OBS5');
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const origem = new URL(env.amb.dsn).pathname.slice(1), destino = 'w9_test_rest' + randomBytes(3).toString('hex');
  const dir = mkdtempSync(join(tmpdir(), 'w9-bkp-')), arq = join(dir, 'f3.dump');
  const psql = (db, sql) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8' }).trim();
  try { await restaurar(); } finally { rmSync(dir, { recursive: true, force: true }); psql('postgres', `DROP DATABASE IF EXISTS ${destino} WITH (FORCE)`); }
  async function restaurar() {
  execFileSync('pg_dump', ['-Fc', '-f', arq, origem]);
  psql('postgres', `CREATE DATABASE ${destino}`);
  execFileSync('pg_restore', ['--exit-on-error', '-d', destino, arq]);
  const contagem = db => psql(db, `SELECT string_agg(t || '=' || n, ',' ORDER BY t) FROM (SELECT 'inscricao' t, count(*) n FROM w9_fase3.f3_inscricao UNION ALL
    SELECT 'cracha', count(*) FROM w9_fase3.f3_cracha UNION ALL SELECT 'historico', count(*) FROM w9_fase3.f3_historico UNION ALL
    SELECT 'entidade', count(*) FROM w9_fase3.f3_entidade UNION ALL SELECT 'usuario', count(*) FROM w9_avaliacao.usuario) x`);
  const hash = db => psql(db, `SELECT md5(string_agg(id || dados || situacao, '|' ORDER BY id)) FROM w9_fase3.f3_inscricao`);
  t.diagnostic('origem: ' + contagem(origem) + ' · destino: ' + contagem(destino));
  assert.equal(contagem(destino), contagem(origem)); assert.equal(hash(destino), hash(origem));
  // Gatilhos de imutabilidade restaurados: alterar inscrição aprovada no banco restaurado é recusado até para o proprietário.
  assert.throws(() => psql(destino, `UPDATE w9_fase3.f3_inscricao SET mensagem='x' WHERE situacao='aprovada'`), /aprovada é imutável/);
  // O runtime real sobe no banco restaurado (papel de runtime do ambiente; permissões vieram no dump) e mede o manifesto.
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const { instalarFase3 } = await import('../src/esquema.js');
  const url = new URL(env.amb.dsn); url.pathname = '/' + destino;
  // OBSERVADO: pg_dump sem --create não leva as permissões do BANCO (REVOKE TEMPORARY de PUBLIC, CONNECT do runtime);
  // o procedimento oficial (deploy/restaurar-backup.sh, P2-GERAL-12) reaplica e confere isso na etapa 3;
  // o runtime recusa o banco restaurado (fail-closed) até reaplicar sql/permissoes-runtime.sql da fase 1.
  assert.throws(() => openPostgres(url.href), e => { t.diagnostic('runtime no banco recém-restaurado: ' + e.code); return e.code === 'W9_SCHEMA_ACESSO'; });
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', destino, '-v', 'runtime_role=' + env.amb.papel.user,
    '-f', new URL('../../fase1/sql/permissoes-runtime.sql', import.meta.url).pathname]);
  t.diagnostic('reaplicadas as permissões da fase 1 (nível de banco) no destino');
  const db = openPostgres(url.href);
  try { const f3 = instalarFase3(db); db.exec('BEGIN IMMEDIATE'); try { assert.equal(Number(f3.prepare('SELECT count(*) n FROM f3_cracha').get().n), 7); } finally { db.exec('ROLLBACK'); } }
  finally { db.close(); }
  t.diagnostic('restauração integral conferida: contagens, hash das inscrições, gatilhos e manifesto do runtime');
  }
});

test('OBS-7: inventário de dados pessoais guardados pela fase 3 (sem retenção/descarte automático)', t => {
  const ddl = readFileSync(new URL('../src/esquema.js', import.meta.url), 'utf8');
  const campos = ['nascimento', 'documento', 'conteudo', 'numero_mtg'].filter(c => ddl.includes(c));
  const semDelete = [...ddl.matchAll(/CREATE TRIGGER IF NOT EXISTS (f3_\w+_sem_delete) BEFORE DELETE ON (f3_\w+)/g)].map(m => m[2]);
  assert.ok(campos.length >= 3);
  t.diagnostic('campos pessoais no esquema: ' + campos.join(', ') + ' · tabelas com exclusão bloqueada por gatilho: ' + semDelete.join(', '));
});
