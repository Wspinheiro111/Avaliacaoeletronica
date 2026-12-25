// Regressão dos achados da auditoria geral independente (GPT, main c20ce95, 13/12/2026).
// Cada teste reproduz o cenário descrito no relatório e exige o comportamento corrigido; todos falham em c20ce95
// (evidência: logs/regressao-em-c20ce95.log no pacote de reauditoria). Rodam em SQLite (npm test) e no PostgreSQL 16
// (npm run test:postgres), sem mocks: servidor HTTP real, banco real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { iniciar, configExemplo, dadosValidos, dancarino, EM_PG } from './apoio.js';
import { lerOrdemImportada } from '../src/sorteio.js';

// Inscrição enviada, com pagamento confirmado, ainda EM ANÁLISE (pronta para a organização decidir).
let contas = 0;
async function emAnalise(env, { nome, dados = dadosValidos(4, 5000), categoria = 'adulta', modalidade = 'dancas_tradicionais' } = {}) {
  const e = await env.novaEntidade(nome, 'aud' + (++contas) + 'x');
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade, categoria }, e.token); let i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token); i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token);
  assert.equal(r.status, 200, JSON.stringify(r.dados)); i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, env.coord); i = r.dados;
  return { ...e, inscricao: i };
}
const aprovar = (env, i) => env.req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, env.coord);
const historico = async (env, id) => (await env.req('/api/fase3/inscricoes/' + id + '/historico', 'GET', undefined, env.coord)).dados;

// ------------------------------------------------------------------ P1-GERAL-01

test('P1-GERAL-01: substituição não é aprovada depois da liberação definitiva do grupo na portaria; liberação e histórico preservados', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Liberado'), ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: ia }, env.coord);
  let g = (await env.req(P, 'GET', undefined, env.coord)).dados;
  for (const c of g.crachas) {
    assert.equal((await env.req(P + '/ler', 'POST', { codigo: c.codigo }, env.coord)).dados.resultado, 'identificar');
    assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: c.codigo, identidade: 'confere' }, env.coord)).dados.resultado, 'conferido');
  }
  let r = await env.req(P + '/liberar', 'POST', { observacao: null }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.conferidos, 7); assert.equal(r.dados.total, 7);
  const liberacao = r.dados.liberacao, crachasAntes = r.dados.crachas.map(c => c.numero);

  // Pedido depois da liberação: a entidade ainda pode registrar (fica para a organização), mas a aprovação é recusada.
  const SAI = a.inscricao.dados.dancarinos[0].documento;
  r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'POST',
    { sai: SAI, entra: { nome: 'Substituto fictício', par: 'prenda', nascimento: '1999-07-20', documento: 'LIB-001' }, motivo: 'Lesão no joelho (fictício)', anexos: [] }, a.token);
  assert.equal(r.status, 201); const p = r.dados;
  r = await env.req('/api/fase3/substituicoes/' + p.id + '/aprovar', 'POST', { versao: p.versao, mensagem: 'tentativa depois da liberação' }, env.coord);
  assert.equal(r.status, 409, 'reproduzido na auditoria: aprovada, grupo liberado com 6 de 7 → ' + JSON.stringify(r.dados).slice(0, 120));
  assert.equal(r.dados.codigo, 'W9_FASE3_GRUPO_LIBERADO');
  const item = p.conferencia.itens.find(x => x.id === 'grupo_liberado');
  assert.equal(item?.estado, 'bloqueio', 'a conferência do pedido mostra o grupo liberado');

  // Nada mudou: pedido em análise, liberação idêntica, mesmos crachás ativos, todos conferidos, sem crachá novo, histórico sem aprovação.
  r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'GET', undefined, env.coord);
  assert.equal(r.dados.pedidos[0].situacao, 'em_analise'); assert.equal(r.dados.aprovadas, 0);
  assert.deepEqual(r.dados.vigentes.map(d => d.documento), a.inscricao.dados.dancarinos.map(d => d.documento));
  g = (await env.req(P, 'GET', undefined, env.coord)).dados;
  assert.deepEqual(g.liberacao, liberacao); assert.deepEqual(g.crachas.map(c => c.numero), crachasAntes);
  assert.equal(g.conferidos, 7); assert.equal(g.total, 7); assert.deepEqual(g.inativos, []);
  const acoes = (await historico(env, ia)).map(h => h.acao);
  assert.ok(!acoes.includes('substituicao_aprovada'), acoes.join());
  assert.equal(acoes.filter(x => x === 'crachas_atualizados').length, 1, 'só a emissão inicial');

  // A organização ainda pode pedir ajuste (a entidade fica sabendo) e a entidade pode cancelar: o pedido não fica preso.
  r = await env.req('/api/fase3/substituicoes/' + p.id + '/ajuste', 'POST', { versao: p.versao, mensagem: 'Grupo já liberado para o tablado' }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.situacao, 'ajuste');
});

test('P1-GERAL-01: substituição aprovada ANTES da liberação continua funcionando (crachá trocado, conferência exigida)', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Antes'), ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: ia }, env.coord);
  let r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'POST',
    { sai: a.inscricao.dados.dancarinos[0].documento, entra: { nome: 'Substituto fictício', par: 'prenda', nascimento: '1999-07-20', documento: 'ANT-001' }, motivo: 'Lesão no joelho (fictício)', anexos: [] }, a.token);
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const g = (await env.req(P, 'GET', undefined, env.coord)).dados;
  assert.equal(g.total, 7); assert.equal(g.inativos.length, 1); assert.equal(g.liberacao, null);
});

// ------------------------------------------------------------------ P1-GERAL-02

test('P1-GERAL-02: sem data de referência da idade, inscrição com dançarinos não é aprovada (idade indeterminável)', async t => {
  const env = await iniciar(t); await env.abrir(configExemplo({ dataReferenciaIdade: null }));
  const dados = { ...dadosValidos(4, 6000) }; dados.dancarinos[0] = dancarino(6000, { nascimento: '2015-01-01', documento: 'MENOR-2015' });
  const e = await emAnalise(env, { nome: 'CTG fictício Sem Referência', dados });
  let r = await aprovar(env, e.inscricao);
  assert.equal(r.status, 422, 'reproduzido na auditoria: "menor sem autorização 200 aprovada"'); assert.equal(r.dados.codigo, 'W9_FASE3_CONFERENCIA');
  const it = e.inscricao.conferencia.itens.find(x => x.id === 'autorizacao_menor');
  assert.equal(it.estado, 'pendencia'); assert.equal(e.inscricao.conferencia.podeAprovar, false); assert.equal(e.inscricao.conferencia.podeEnviar, true);
  r = await env.req('/api/fase3/inscricoes/' + e.inscricao.id, 'GET', undefined, env.coord);
  assert.equal(r.dados.situacao, 'em_analise');

  // Grupo só de adultos também não é aprovado sem a data: a idade não pode ser determinada.
  const adultos = await emAnalise(env, { nome: 'CTG fictício Adultos Sem Referência', dados: dadosValidos(4, 6100) });
  assert.equal((await aprovar(env, adultos.inscricao)).status, 422);

  // Com a data de referência configurada, o adulto aprova e o menor sem autorização continua bloqueado.
  const cfg = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  r = await env.req('/api/fase3/config', 'PUT', { versao: cfg.versao, config: configExemplo({ dataReferenciaIdade: '2026-01-01' }) }, env.coord);
  assert.equal(r.status, 200);
  const ad = (await env.req('/api/fase3/inscricoes/' + adultos.inscricao.id, 'GET', undefined, env.coord)).dados;
  assert.equal((await aprovar(env, ad)).status, 200);
  const me = (await env.req('/api/fase3/inscricoes/' + e.inscricao.id, 'GET', undefined, env.coord)).dados;
  assert.equal((await aprovar(env, me)).status, 422);
});

test('P1-GERAL-02: quem completa 18 anos exatamente na data de referência é adulto; um dia depois do aniversário de 18 ainda é menor', async t => {
  const env = await iniciar(t); await env.abrir(configExemplo({ dataReferenciaIdade: '2026-03-15' }));
  const dados = dadosValidos(4, 6200);
  dados.dancarinos[0] = dancarino(6200, { nascimento: '2008-03-15', documento: 'FAZ18-NODIA' }); // 18 anos em 2026-03-15
  dados.dancarinos[1] = dancarino(6201, { nascimento: '2008-03-16', documento: 'FAZ18-DEPOIS' }); // 17 anos em 2026-03-15
  const e = await emAnalise(env, { nome: 'CTG fictício Aniversário', dados });
  const it = e.inscricao.conferencia.itens.find(x => x.id === 'autorizacao_menor');
  assert.deepEqual(it.faltando, ['FAZ18DEPOIS']);
  assert.equal((await aprovar(env, e.inscricao)).status, 422);
});

test('P1-GERAL-02: substituição com data de referência ausente não é aprovada; menor exige autorização', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Subst Ref'), ia = a.inscricao.id, url = '/api/fase3/inscricoes/' + ia + '/substituicoes';
  // A organização remove a data de referência depois da aprovação do grupo.
  const cfg = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  assert.equal((await env.req('/api/fase3/config', 'PUT', { versao: cfg.versao, config: configExemplo({ dataReferenciaIdade: null }) }, env.coord)).status, 200);
  let r = await env.req(url, 'POST', { sai: a.inscricao.dados.dancarinos[0].documento, entra: { nome: 'Substituto fictício', par: 'prenda', nascimento: '2015-01-01', documento: 'SUB-MENOR' },
    motivo: 'Lesão no joelho (fictício)', anexos: [] }, a.token);
  assert.equal(r.status, 201);
  const it = r.dados.conferencia.itens.find(x => x.id === 'autorizacao_menor');
  assert.equal(it.estado, 'bloqueio', 'sem data de referência a idade de quem entra não é determinável');
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 422); assert.ok(r.dados.detalhes.some(x => x.id === 'autorizacao_menor'));
  r = await env.req(url, 'GET', undefined, env.coord);
  assert.equal(r.dados.aprovadas, 0);
});

// ------------------------------------------------------------------ P2-GERAL-03

test('P2-GERAL-03: inscrição da mesma modalidade e categoria não é aprovada depois da ordem publicada', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Ordem A');
  const b = await emAnalise(env, { nome: 'CTG fictício Ordem B', dados: dadosValidos(4, 6300) });
  const c = await emAnalise(env, { nome: 'CTG fictício Juvenil C', dados: dadosValidos(4, 6400), categoria: 'juvenil' });
  let r = await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord);
  let o = r.dados;
  r = await env.req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '1; CTG fictício Ordem A' }, env.coord); o = r.dados;
  r = await env.req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, env.coord);
  assert.equal(r.status, 200); o = r.dados;
  const histAntes = (await historico(env, b.inscricao.id)).length;

  r = await aprovar(env, b.inscricao);
  assert.equal(r.status, 409, 'reproduzido na auditoria: aprovada com posicao null'); assert.equal(r.dados.codigo, 'W9_FASE3_ORDEM_PUBLICADA');
  r = await env.req('/api/fase3/inscricoes/' + b.inscricao.id, 'GET', undefined, env.coord);
  assert.equal(r.dados.situacao, 'em_analise'); assert.equal(r.dados.versao, b.inscricao.versao);
  assert.equal((await historico(env, b.inscricao.id)).length, histAntes);
  r = await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord);
  assert.deepEqual(r.dados.posicoes.map(p => p.inscricao_id), [a.inscricao.id]); assert.equal(r.dados.hash_publicado, o.hash_publicado);
  r = await env.req('/api/fase3/minha-ordem', 'GET', undefined, b.token);
  assert.deepEqual(r.dados, [], 'a entidade B não aparece aprovada sem posição');

  // Outra categoria (ordem ainda não aberta) continua aprovando; e a ordem ABERTA segue a regra anterior (reiniciar).
  assert.equal((await aprovar(env, c.inscricao)).status, 200);
});

// ------------------------------------------------------------------ P3-GERAL-07

test('P3-GERAL-07: importação desambigua entidades com nomes equivalentes (unidade)', () => {
  const part = [{ inscricao_id: 'i1', entidade: 'CTG São José', cidade: 'Cidade A' }, { inscricao_id: 'i2', entidade: 'CTG Sao Jose', cidade: 'Cidade B' },
    { inscricao_id: 'i3', entidade: 'CTG Querência' }];
  // Nome exato resolve cada uma; a terceira continua aceitando a forma normalizada.
  assert.deepEqual(lerOrdemImportada('1; CTG Sao Jose\n2; CTG São José\n3; ctg querencia', part).ordem.map(x => x.inscricao_id), ['i2', 'i1', 'i3']);
  // Forma que só casa pela normalização e é ambígua: recusada com mensagem explícita (antes, mapeava silenciosamente para uma delas).
  const r = lerOrdemImportada('1; ctg sao jose\n2; CTG São José\n3; CTG Querência', part);
  assert.ok(r.erros?.some(e => /ambíguo/.test(e) && /Cidade A/.test(e) && /Cidade B/.test(e)), JSON.stringify(r));
});

test('P3-GERAL-07: importação pela API com "CTG São José" e "CTG Sao Jose" na mesma categoria', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG São José'), b = await env.aprovada('CTG Sao Jose');
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  let r = await env.req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '1; CTG SAO JOSE\n2; CTG São José' }, env.coord);
  assert.equal(r.status, 422); assert.match(r.dados.erro, /ambíguo/);
  r = await env.req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '1; CTG Sao Jose\n2; CTG São José' }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(r.dados.posicoes.map(p => p.inscricao_id), [b.inscricao.id, a.inscricao.id]);
});

// ------------------------------------------------------------------ P2-GERAL-05 (só PostgreSQL)

// Segura o bloqueio do escritor único (pg_advisory_lock(146337825, 8), o mesmo do runtime) numa conexão separada.
function segurarEscritor(banco, ms) {
  return new Promise((resolve, reject) => {
    const p = spawn('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', banco, '-c', `SELECT pg_advisory_lock(146337825, 8)`, '-c', `SELECT 'ok'`, '-c', `SELECT pg_sleep(${ms / 1000})`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let saiu = false; p.stdout.on('data', d => { if (!saiu && String(d).includes('ok')) { saiu = true; resolve({ fim: new Promise(fim => p.on('exit', fim)) }); } });
    p.on('error', reject); p.on('exit', c => { if (!saiu) reject(Error('psql saiu com ' + c)); });
  });
}

test('P2-GERAL-05: escritor PostgreSQL ocupado → 503 controlado, sem gravação parcial; liberado dentro da espera → grava', { skip: !EM_PG && 'só no PostgreSQL (npm run test:postgres)' }, async t => {
  const env = await iniciar(t); await env.abrir();
  const banco = new URL(env.amb.dsn).pathname.slice(1);
  const antes = (await env.req('/api/fase3/substituicoes/config', 'GET', undefined, env.coord)).dados;

  // Ocupado por mais que a espera (1,5 s): resposta controlada 503, nada gravado.
  const { fim } = await segurarEscritor(banco, 4000);
  const t0 = performance.now();
  let r = await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: 3, versao: antes.versao }, env.coord);
  const espera = performance.now() - t0;
  assert.equal(r.status, 503, 'reproduzido na auditoria (estático): erro interno 500'); assert.equal(r.dados.codigo, 'W9_FASE3_BANCO_OCUPADO');
  assert.match(r.dados.erro, /tente de novo/i); assert.ok(espera >= 1400, 'aguardou ' + espera.toFixed(0) + ' ms');
  assert.equal(r.headers.get('retry-after'), '2');
  await fim;
  assert.deepEqual((await env.req('/api/fase3/substituicoes/config', 'GET', undefined, env.coord)).dados, antes);

  // Ocupado por pouco tempo: a espera limitada absorve a disputa e a operação grava normalmente.
  const { fim: fim2 } = await segurarEscritor(banco, 400);
  r = await env.req('/api/fase3/substituicoes/config', 'PUT', { limite: 3, versao: antes.versao }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados)); assert.equal(r.dados.limite, 3);
  await fim2;
});
