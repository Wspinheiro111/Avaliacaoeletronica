// Perfil 'portaria' (fase 1 v9, autorizado pelo Will em 13/12/2026): a organização cria as contas e reemite o PIN; a conta
// de portaria opera a tela 21 (conferir, divergência, decidir, liberar) e mais nada. Roda em SQLite e, com W9_FASE3_PG=1,
// em PostgreSQL (conta criada pela função f3_criar_conta_portaria).
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar } from './apoio.js';
import { passwordHash } from '../../fase1/src/fase1-db.js';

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

// Reauditoria do PR #20, P2-020-01: lista fechada. Toda rota da fase 3 fora da tela 21 é recusada para a portaria ANTES de
// executar (403 W9_FASE3_PORTARIA_FORA_DA_TELA), por URL direta e com IDs reais; nada é gravado. Roda em SQLite e em PG.
test('Portaria: lista fechada de rotas; tudo da fase 3 fora da tela 21 é recusado antes de executar', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A');
  const ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;
  const nova = (await env.req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão 1', login: 'portao1' }, env.coord)).dados;
  const port = await env.login('portao1', nova.pin);
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, env.coord)).status, 200);
  const ordem = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio' }, env.coord)).dados;
  const idOrd = ordem?.id ?? 'ordem-inexistente';
  const contagem = () => ['f3_historico', 'f3_portaria_leitura', 'f3_portaria_divergencia', 'f3_portaria_liberacao', 'f3_substituicao_config',
    'f3_documento', 'f3_substituicao', 'f3_ordem', 'f3_inscricao', 'f3_cracha'].map(x => Number(env.db.prepare('SELECT count(*) AS n FROM ' + x).get().n));
  const antes = contagem();
  const fora = [
    ['GET', '/api/fase3/substituicoes'], ['GET', '/api/fase3/substituicoes/config'], ['PUT', '/api/fase3/substituicoes/config', { limite: 9, versao: 0 }],
    ['GET', '/api/fase3/substituicoes/anexos/x'], ['GET', '/api/fase3/inscricoes/' + ia + '/substituicoes'],
    ['POST', '/api/fase3/inscricoes/' + ia + '/substituicoes', {}], ['POST', '/api/fase3/substituicoes/x/ajuste', {}],
    ['POST', '/api/fase3/substituicoes/x/aprovar', {}], ['POST', '/api/fase3/substituicoes/x/cancelar', {}],
    ['POST', '/api/fase3/portaria/crachas', { inscricao_id: ia }], ['GET', P + '/crachas'],
    ['GET', '/api/fase3/portaria/contas'], ['POST', '/api/fase3/portaria/contas', { nome: 'X', login: 'xport' }],
    ['POST', '/api/fase3/portaria/contas/' + nova.id + '/pin', {}], ['GET', '/api/fase3/portaria/crachas'], ['GET', '/api/fase3/portaria/divergencias'],
    ['GET', '/api/fase3/documentos'], ['GET', '/api/fase3/documentos/x'], ['GET', '/api/fase3/inscricoes/' + ia + '/documentos'],
    ['POST', '/api/fase3/inscricoes/' + ia + '/documentos/cartao_tradicionalista', {}],
    ['POST', '/api/fase3/inscricoes/' + ia + '/documentos/cartao_tradicionalista/devolver', {}],
    ['POST', '/api/fase3/inscricoes/' + ia + '/documentos/cartao_tradicionalista/aprovar', {}],
    ['GET', '/api/fase3/ordens'], ['POST', '/api/fase3/ordens', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio' }],
    ['GET', '/api/fase3/minha-ordem'], ['GET', '/api/fase3/telao/ordens'], ['GET', '/api/fase3/ordens/' + idOrd], ['PUT', '/api/fase3/ordens/' + idOrd, {}],
    ...['sortear', 'desfazer', 'trocar', 'reiniciar', 'importar', 'publicar'].map(x => ['POST', '/api/fase3/ordens/' + idOrd + '/' + x, {}]),
    ['GET', '/api/fase3/config'], ['PUT', '/api/fase3/config', { versao: 1, config: {} }],
    ['GET', '/api/fase3/entidades'], ['POST', '/api/fase3/entidades', { nome: 'X', cidade: 'X', regiao: 'X', estado: 'RS', login: 'xxx1' }],
    ['POST', '/api/fase3/entidades/' + a.id + '/pin', {}], ['GET', '/api/fase3/gestao'], ['GET', '/api/fase3/aprovadas'], ['GET', '/api/fase3/portal'],
    ['POST', '/api/fase3/inscricoes', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }], ['GET', '/api/fase3/anexos/x'],
    ['DELETE', '/api/fase3/inscricoes/' + ia + '/anexos/x', {}], ['GET', '/api/fase3/inscricoes/' + ia], ['GET', '/api/fase3/inscricoes/' + ia + '/historico'],
    ['PUT', '/api/fase3/inscricoes/' + ia, {}], ...['enviar', 'anexos', 'devolver', 'aprovar', 'pagamento'].map(x => ['POST', '/api/fase3/inscricoes/' + ia + '/' + x, {}]),
    // Caminhos da tela 21 com método errado e rotas inexistentes também ficam fora.
    ['PUT', P, {}], ['DELETE', '/api/fase3/portaria'], ['POST', '/api/fase3/portaria', {}], ['GET', P + '/ler'], ['POST', P + '/outra', {}],
    ['GET', '/api/fase3/nao-existe'],
  ];
  for (const [m, c, b] of fora) {
    const r = await env.req(c, m, b, port);
    assert.equal(r.status, 403, `${m} ${c} devolveu ${r.status}`);
    assert.equal(r.dados.codigo, 'W9_FASE3_PORTARIA_FORA_DA_TELA', `${m} ${c}`);
  }
  assert.deepEqual(contagem(), antes, 'nenhuma rota recusada gravou nada');
  // A sessão da portaria continua valendo e a tela 21 segue funcionando.
  assert.equal((await env.req('/api/fase3/portaria', 'GET', undefined, port)).status, 200);
  assert.equal((await env.req(P, 'GET', undefined, port)).status, 200);
  // Os demais perfis não mudam: organização e entidade continuam lendo a configuração de substituições.
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'GET', undefined, env.coord)).status, 200);
  assert.equal((await env.req('/api/fase3/substituicoes/config', 'GET', undefined, a.token)).status, 200);
  assert.equal((await env.req('/api/fase3/portaria/contas', 'GET', undefined, env.coord)).status, 200);
  // Login e logout da fase 1 continuam para a portaria.
  assert.equal((await env.req('/api/logout', 'POST', {}, port)).status, 200);
  assert.equal((await env.req('/api/fase3/portaria', 'GET', undefined, port)).status, 401);
});

test('Portaria: dentro da tela 21, IDs de outro evento ou inexistentes não mostram nem gravam nada', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A');
  const ia = a.inscricao.id;
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, env.coord)).status, 200);
  const g = (await env.req('/api/fase3/portaria/' + ia, 'GET', undefined, env.coord)).dados;
  // Segundo evento fictício, com uma conta de portaria própria (inserida direto no banco, como o provisionamento faria).
  env.db.prepare("INSERT INTO org VALUES('org-b','Organização fictícia B','SC')").run();
  env.db.prepare("INSERT INTO regulamento VALUES('reg-b','org-b','2026','{}')").run();
  env.db.prepare("INSERT INTO evento VALUES('evento-b','org-b','reg-b','Evento fictício B','Promotora B','Cidade B','Região B','SC','truncar')").run();
  env.db.prepare('INSERT INTO usuario(id,evento_id,nome,login,hash,perfil,quesito) VALUES(?,?,?,?,?,?,NULL)')
    .run('port-b', 'evento-b', 'Portão do evento B', 'portb', passwordHash('482913'), 'portaria');
  const r0 = await env.req('/api/login', 'POST', { evento: 'evento-b', login: 'portb', pin: '482913' });
  assert.equal(r0.status, 200); const portB = r0.dados.token;
  const contagem = () => ['f3_historico', 'f3_portaria_leitura', 'f3_portaria_divergencia', 'f3_portaria_liberacao']
    .map(x => Number(env.db.prepare('SELECT count(*) AS n FROM ' + x).get().n));
  const antes = contagem();
  assert.deepEqual((await env.req('/api/fase3/portaria', 'GET', undefined, portB)).dados.grupos, []);
  for (const id of [ia, 'inscricao-inexistente']) {
    const P = '/api/fase3/portaria/' + id;
    for (const [m, c, b] of [['GET', P], ['POST', P + '/ler', { codigo: g.crachas[0].codigo }],
      ['POST', P + '/confirmar', { codigo: g.crachas[0].codigo, identidade: 'confere' }],
      ['POST', P + '/divergencia', { nome: 'Pessoa fictícia', detalhe: 'sem crachá na entrada' }], ['POST', P + '/liberar', { observacao: 'demais crachás conferidos por lista' }],
      ['POST', P + '/divergencias/d-x/decidir', { acao: 'liberar', justificativa: 'conferida pelo documento' }]]) {
      const r = await env.req(c, m, b, portB);
      assert.ok([403, 404].includes(r.status), `${m} ${c} devolveu ${r.status}`);
      assert.notEqual(r.dados.codigo, 'W9_FASE3_PORTARIA_FORA_DA_TELA', 'rota da tela 21: recusa vem da verificação interna');
    }
  }
  assert.deepEqual(contagem(), antes);
});

// Reauditoria do PR #20, P3-020-02: a regra de impressão de crachás da etapa 3D continua a mesma (organização e entidade
// dona do grupo); a conta de portaria e outra entidade não imprimem. Este teste fixa a regra que a documentação descreve.
test('Imprimir crachás: organização e entidade dona sim; portaria e outra entidade não (regra da etapa 3D, inalterada)', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A'), b = await env.aprovada('CTG fictício B');
  const C = '/api/fase3/portaria/' + a.inscricao.id + '/crachas';
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, env.coord)).status, 200);
  const nova = (await env.req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão 1', login: 'portao1' }, env.coord)).dados;
  const port = await env.login('portao1', nova.pin);
  let r = await env.req(C, 'GET', undefined, env.coord);
  assert.equal(r.status, 200); assert.ok(r.dados.crachas.length > 0);
  r = await env.req(C, 'GET', undefined, a.token);
  assert.equal(r.status, 200); assert.equal(r.dados.crachas.length, (await env.req(C, 'GET', undefined, env.coord)).dados.crachas.length);
  assert.ok([403, 404].includes((await env.req(C, 'GET', undefined, b.token)).status), 'outra entidade não imprime');
  r = await env.req(C, 'GET', undefined, port);
  assert.equal(r.status, 403); assert.equal(r.dados.codigo, 'W9_FASE3_PORTARIA_FORA_DA_TELA');
});
