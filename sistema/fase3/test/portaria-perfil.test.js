// Perfil 'portaria' (fase 1 v9, autorizado pelo Will em 13/12/2026): a organização cria as contas e reemite o PIN; a conta
// de portaria opera a tela 21 (conferir, divergência, decidir, liberar) e mais nada. Roda em SQLite e, com W9_FASE3_PG=1,
// em PostgreSQL (conta criada pela função f3_criar_conta_portaria).
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar } from './apoio.js';

test('Contas de portaria: só a organização cria, lista e reemite PIN; login repetido e dados inválidos recusados', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A');
  const C = '/api/fase3/portaria/contas';
  for (const tk of [a.token]) {
    assert.equal((await env.req(C, 'GET', undefined, tk)).status, 403);
    assert.equal((await env.req(C, 'POST', { nome: 'X', login: 'xport' }, tk)).status, 403);
  }
  let r = await env.req(C, 'POST', { nome: 'Portão 1', login: 'portao1' }, env.coord);
  assert.equal(r.status, 201); assert.match(r.dados.pin, /^\d{6}$/); assert.equal(r.dados.login, 'portao1');
  const conta = r.dados;
  assert.equal(env.db.prepare('SELECT perfil, quesito FROM usuario WHERE id=?').get(conta.id).perfil, 'portaria');
  assert.equal((await env.req(C, 'POST', { nome: 'Outro', login: 'portao1' }, env.coord)).status, 409);
  assert.equal((await env.req(C, 'POST', { nome: 'Outro', login: 'coord' }, env.coord)).status, 409);
  for (const b of [{ nome: '', login: 'ok123' }, { nome: 'X', login: 'A B' }, { nome: 'X', login: 'ok123', perfil: 'coordenador' }, { nome: 'X' }])
    assert.equal((await env.req(C, 'POST', b, env.coord)).status, 400, JSON.stringify(b));
  r = await env.req(C, 'GET', undefined, env.coord);
  assert.deepEqual(r.dados, [{ id: conta.id, nome: 'Portão 1', login: 'portao1' }]);

  // A conta entra; a portaria não lista nem cria contas.
  const port = await env.login('portao1', conta.pin);
  assert.equal((await env.req(C, 'GET', undefined, port)).status, 403);
  assert.equal((await env.req(C, 'POST', { nome: 'X', login: 'xport' }, port)).status, 403);
  assert.equal((await env.req(C + '/' + conta.id + '/pin', 'POST', {}, port)).status, 403);

  // Novo PIN: o anterior deixa de valer e a sessão aberta cai.
  assert.equal((await env.req(C + '/' + a.id + '/pin', 'POST', {}, env.coord)).status, 404); // conta que não é de portaria
  r = await env.req(C + '/' + conta.id + '/pin', 'POST', {}, env.coord);
  assert.equal(r.status, 200); assert.notEqual(r.dados.pin, conta.pin);
  assert.equal((await env.req('/api/fase3/portaria', 'GET', undefined, port)).status, 401);
  assert.equal((await env.req('/api/login', 'POST', { evento: 'demo', login: 'portao1', pin: conta.pin })).status, 401);
  await env.login('portao1', r.dados.pin);

  const acoes = env.db.prepare("SELECT acao FROM f3_historico WHERE acao LIKE 'portaria_%' ORDER BY em").all().map(x => x.acao);
  assert.deepEqual(acoes, ['portaria_conta_criada', 'portaria_pin_reemitido']);
});

test('Conta de portaria opera a tela 21 (conferir, divergência, decidir, liberar) e não acessa o resto', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A');
  const ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;
  const nova = (await env.req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão 1', login: 'portao1' }, env.coord)).dados;
  const port = await env.login('portao1', nova.pin);

  // Emitir crachás é da organização.
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, port)).status, 403);
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, env.coord)).status, 200);

  let r = await env.req('/api/fase3/portaria', 'GET', undefined, port);
  assert.equal(r.status, 200); assert.equal(r.dados.grupos.length, 1);
  r = await env.req(P, 'GET', undefined, port);
  assert.equal(r.status, 200); const g = r.dados;
  // Desde a reauditoria P3-GERAL-11 (main): ler identifica e a entrada só vale quando o operador confirma.
  r = await env.req(P + '/ler', 'POST', { codigo: g.crachas[0].codigo }, port);
  assert.equal(r.status, 200); assert.equal(r.dados.resultado, 'identificar');
  r = await env.req(P + '/confirmar', 'POST', { codigo: g.crachas[0].codigo, identidade: 'confere' }, port);
  assert.equal(r.status, 200); assert.equal(r.dados.resultado, 'conferido');
  r = await env.req(P + '/divergencia', 'POST', { nome: 'Pessoa fictícia', detalhe: 'sem crachá na entrada' }, port);
  assert.equal(r.status, 201); const d = r.dados.divergencias[0];
  r = await env.req(P + '/divergencias/' + d.id + '/decidir', 'POST', { acao: 'liberar', justificativa: 'conferida pelo documento' }, port);
  assert.equal(r.status, 200); assert.equal(r.dados.divergencias[0].decidido_por, 'Portão 1');
  r = await env.req(P + '/liberar', 'POST', { observacao: 'demais crachás conferidos por lista' }, port);
  assert.equal(r.status, 200); assert.equal(r.dados.liberacao.por, 'Portão 1');
  const hist = env.db.prepare("SELECT perfil FROM f3_historico WHERE acao='portaria_grupo_liberado'").get();
  assert.equal(hist.perfil, 'portaria');

  // Fora da tela 21: nada de inscrição, crachás para imprimir, documentos, substituições, ordem, gestão ou fase 1/2.
  const bloqueadas = [
    ['/api/fase3/gestao', 'GET'], ['/api/fase3/entidades', 'GET'], ['/api/fase3/inscricoes/' + ia, 'GET'],
    [P + '/crachas', 'GET'], ['/api/fase3/documentos', 'GET'], ['/api/fase3/substituicoes', 'GET'],
    ['/api/fase3/entidades', 'POST', { nome: 'X', cidade: 'X', regiao: 'X', estado: 'RS', login: 'xxx1' }],
    ['/api/fase3/portaria/crachas', 'POST', { inscricao_id: ia }],
    ['/api/planilhas', 'GET'], ['/api/preparacao', 'GET'],
  ];
  for (const [c, m, b] of bloqueadas) {
    const x = await env.req(c, m, b, port);
    assert.ok([403, 404].includes(x.status), `${m} ${c} devolveu ${x.status}`);
  }
});
