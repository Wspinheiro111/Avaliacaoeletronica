import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, configExemplo, dadosValidos, dancarino, PDF, PNG } from './apoio.js';

const nova = (req, tk, modalidade = 'dancas_tradicionais', categoria = 'adulta') => req('/api/fase3/inscricoes', 'POST', { modalidade, categoria }, tk);

test('Inscrição: fluxo completo rascunho → envio → devolução → reenvio → pagamento → aprovação', async t => {
  const { req, coord, abrir, novaEntidade } = await iniciar(t);
  const e = await novaEntidade('CTG Exemplo fictício', 'ctgexemplo');
  assert.match(e.pin, /^\d{6}$/);
  assert.equal((await nova(req, e.token)).status, 409, 'sem configuração as inscrições não abrem');
  await abrir();
  let r = await nova(req, e.token);
  assert.equal(r.status, 201); let i = r.dados;
  assert.equal(i.situacao, 'rascunho'); assert.equal(i.versao, 1);
  assert.equal((await nova(req, e.token)).status, 409, 'uma inscrição por modalidade e categoria');

  r = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: 1 }, e.token);
  assert.equal(r.status, 422, 'rascunho vazio não envia'); assert.ok(r.dados.conferencia.bloqueios > 0);

  const d = dadosValidos(4); d.dancarinos[0].nascimento = '2009-05-01'; // menor: exige autorização
  r = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: d, versao: 1 }, e.token); assert.equal(r.status, 200); i = r.dados;
  assert.equal(i.taxa.total, 30000 + 4 * 2000);
  assert.equal(i.conferencia.podeEnviar, true); assert.equal(i.conferencia.podeAprovar, false);
  r = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: d, versao: 1 }, e.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CONFLITO');

  r = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token); assert.equal(r.status, 200); i = r.dados;
  assert.equal(i.situacao, 'em_analise');
  assert.equal((await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: d, versao: i.versao }, e.token)).status, 409, 'em análise não edita');

  r = await req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, coord);
  assert.equal(r.status, 422, 'pendência (autorização e pagamento) impede aprovar');
  assert.equal((await req('/api/fase3/inscricoes/' + i.id + '/devolver', 'POST', { mensagem: 'ok', versao: i.versao }, coord)).status, 400, 'mensagem curta');
  r = await req('/api/fase3/inscricoes/' + i.id + '/devolver', 'POST', { mensagem: 'Falta a autorização do responsável e o comprovante.', versao: i.versao }, coord);
  assert.equal(r.status, 200); i = r.dados; assert.equal(i.situacao, 'pendencia');

  r = await req('/api/fase3/portal', 'GET', undefined, e.token);
  assert.equal(r.dados.inscricoes[0].mensagem, 'Falta a autorização do responsável e o comprovante.');

  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: 'DOC99999', nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
  assert.equal(r.status, 400, 'autorização precisa apontar um dançarino da inscrição');
  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: d.dancarinos[0].documento, nome: 'aut.pdf', mime: 'image/png', conteudo: PDF, versao: i.versao }, e.token);
  assert.equal(r.status, 415, 'conteúdo diferente do formato declarado');
  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: d.dancarinos[0].documento, nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
  assert.equal(r.status, 201); i = r.dados;
  assert.equal(i.conferencia.itens.find(x => x.id === 'autorizacao_menor').estado, 'ok');
  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'pix.png', mime: 'image/png', conteudo: PNG, versao: i.versao }, e.token);
  i = r.dados; assert.equal(i.pagamento, 'comprovante_enviado');
  r = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token); i = r.dados;
  assert.equal(i.situacao, 'em_analise');

  const anexo = i.anexos.find(a => a.tipo === 'comprovante_pagamento');
  r = await req('/api/fase3/anexos/' + anexo.id, 'GET', undefined, coord);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.match(r.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual(Buffer.from(r.dados), Buffer.from(PNG, 'base64'));

  r = await req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, coord); i = r.dados;
  assert.equal(i.pagamento, 'confirmado'); assert.equal(i.conferencia.podeAprovar, true);
  r = await req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, coord);
  assert.equal(r.status, 200); i = r.dados; assert.equal(i.situacao, 'aprovada');
  assert.equal((await req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'pendente', versao: i.versao }, coord)).status, 409, 'aprovada é imutável');

  r = await req('/api/fase3/aprovadas', 'GET', undefined, coord);
  assert.deepEqual(r.dados.map(x => [x.entidade, x.modalidade, x.categoria]), [['CTG Exemplo fictício', 'dancas_tradicionais', 'adulta']]);
  r = await req('/api/fase3/gestao', 'GET', undefined, coord);
  assert.deepEqual({ ...r.dados.numeros }, { inscritas: 1, aprovadas: 1, comPendencia: 0, rascunhos: 0, valorPago: 38000, valorTotal: 38000 });
  r = await req('/api/fase3/inscricoes/' + i.id + '/historico', 'GET', undefined, e.token);
  assert.deepEqual(r.dados.map(h => h.acao), ['criada', 'dados_salvos', 'enviada', 'devolvida', 'anexo_incluido', 'anexo_incluido', 'reenviada', 'pagamento', 'aprovada']);
});

test('Inscrição: prazo encerrado impede criar, editar e enviar; devolvida pode ser ajustada depois do prazo', async t => {
  const { req, coord, relogio, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const a = await novaEntidade(), b = await novaEntidade();
  let ia = (await nova(req, a.token)).dados;
  ia = (await req('/api/fase3/inscricoes/' + ia.id, 'PUT', { dados: dadosValidos(4), versao: 1 }, a.token)).dados;
  ia = (await req('/api/fase3/inscricoes/' + ia.id + '/enviar', 'POST', { versao: ia.versao }, a.token)).dados;
  let ib = (await nova(req, b.token)).dados;
  relogio.agora = Date.parse('2026-12-21T00:00:00-03:00');
  let r = await req('/api/fase3/inscricoes/' + ib.id, 'PUT', { dados: dadosValidos(4, 50), versao: ib.versao }, b.token);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_PRAZO_ENCERRADO');
  assert.equal((await nova(req, b.token, 'entrada_saida')).dados.codigo, 'W9_FASE3_PRAZO_ENCERRADO');
  assert.equal((await req('/api/fase3/portal', 'GET', undefined, b.token)).dados.prazoAberto, false);
  ia = (await req('/api/fase3/inscricoes/' + ia.id + '/devolver', 'POST', { mensagem: 'Ajuste a lista de músicos.', versao: ia.versao }, coord)).dados;
  r = await req('/api/fase3/inscricoes/' + ia.id, 'PUT', { dados: dadosValidos(6), versao: ia.versao }, a.token);
  assert.equal(r.status, 200, 'devolvida ajusta após o prazo');
  r = await req('/api/fase3/inscricoes/' + ia.id + '/enviar', 'POST', { versao: r.dados.versao }, a.token);
  assert.equal(r.status, 200); assert.equal(r.dados.situacao, 'em_analise');
});

test('Inscrição: dançarino em outra inscrição da mesma categoria vira pendência; a entidade não vê de qual grupo', async t => {
  const { req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const a = await novaEntidade('CTG Herança fictício', 'heranca'), b = await novaEntidade('CTG Tradição fictício', 'tradicao');
  const da = dadosValidos(4, 1), db = dadosValidos(4, 10); db.dancarinos[1] = dancarino(11, { documento: 'doc.000.01' }); // mesmo documento de da[0] (DOC00001)
  for (const [ent, dados] of [[a, da], [b, db]]) {
    let i = (await nova(req, ent.token)).dados;
    i = (await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, ent.token)).dados;
    ent.insc = (await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, ent.token)).dados;
  }
  const vistaB = (await req('/api/fase3/inscricoes/' + b.insc.id, 'GET', undefined, b.token)).dados.conferencia.itens.find(x => x.id === 'outro_grupo');
  assert.equal(vistaB.estado, 'pendencia'); assert.ok(!JSON.stringify(vistaB).includes('Herança'));
  const vistaOrg = (await req('/api/fase3/inscricoes/' + b.insc.id, 'GET', undefined, coord)).dados.conferencia.itens.find(x => x.id === 'outro_grupo');
  assert.match(vistaOrg.detalhe, /CTG Herança fictício/);
  // Outra categoria não conflita.
  let j = (await nova(req, a.token, 'dancas_tradicionais', 'juvenil')).dados;
  j = (await req('/api/fase3/inscricoes/' + j.id, 'PUT', { dados: dadosValidos(4, 1), versao: j.versao }, a.token)).dados;
  assert.equal(j.conferencia.itens.find(x => x.id === 'outro_grupo').estado, 'ok');
});

test('Inscrição: isolamento entre entidades e perfis', async t => {
  const { req, login, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const a = await novaEntidade(), b = await novaEntidade();
  const ia = (await nova(req, a.token)).dados;
  assert.equal((await req('/api/fase3/inscricoes/' + ia.id, 'GET', undefined, b.token)).status, 404, 'outra entidade não vê');
  assert.equal((await req('/api/fase3/inscricoes/' + ia.id, 'PUT', { dados: dadosValidos(4), versao: 1 }, b.token)).status, 404);
  assert.equal((await req('/api/fase3/gestao', 'GET', undefined, a.token)).status, 403, 'entidade não vê a gestão');
  assert.equal((await req('/api/fase3/inscricoes/' + ia.id + '/aprovar', 'POST', { versao: 1 }, a.token)).status, 403);
  assert.equal((await req('/api/fase3/portal', 'GET', undefined, coord)).status, 403);
  assert.equal((await req('/api/fase3/inscricoes/' + ia.id, 'PUT', { dados: dadosValidos(4), versao: 1 }, coord)).status, 403, 'organização não edita a inscrição da entidade');
  const avaliador = await login('a1', '111111');
  for (const p of ['/api/fase3/portal', '/api/fase3/gestao', '/api/fase3/inscricoes/' + ia.id]) assert.ok([403, 404].includes((await req(p, 'GET', undefined, avaliador)).status), p);
  assert.equal((await req('/api/fase3/gestao')).status, 401);
  assert.equal((await req('/api/planilhas', 'GET', undefined, a.token)).status, 403, 'entidade não acessa as fichas da fase 1');
});

test('Entidades: login único, PIN reemitido invalida sessões; configuração versionada com conflito', async t => {
  const { req, login, coord, abrir, novaEntidade } = await iniciar(t);
  const a = await novaEntidade('CTG Único fictício', 'unico');
  let r = await req('/api/fase3/entidades', 'POST', { nome: 'Outro fictício', cidade: 'C', regiao: 'R', estado: 'RS', login: 'unico' }, coord);
  assert.equal(r.status, 409);
  r = await req('/api/fase3/entidades', 'POST', { nome: 'Outro fictício', cidade: 'C', regiao: 'R', estado: 'rs', login: 'outro' }, coord);
  assert.equal(r.status, 400);
  r = await req('/api/fase3/entidades', 'GET', undefined, coord);
  assert.deepEqual(r.dados.map(x => x.login), ['unico']); assert.ok(!('pin' in r.dados[0]));
  r = await req('/api/fase3/entidades/' + a.id + '/pin', 'POST', {}, coord);
  assert.match(r.dados.pin, /^\d{6}$/);
  assert.equal((await req('/api/fase3/portal', 'GET', undefined, a.token)).status, 401, 'sessão antiga encerrada');
  await login('unico', r.dados.pin);

  await abrir();
  r = await req('/api/fase3/config', 'PUT', { versao: 0, config: configExemplo() }, coord);
  assert.equal(r.status, 409); assert.equal(r.dados.versao, 1);
  r = await req('/api/fase3/config', 'PUT', { versao: 1, config: configExemplo({ dataReferenciaIdade: '2026-02-30' }) }, coord);
  assert.equal(r.status, 400);
  const semFuso = configExemplo(); semFuso.prazos.inscricao = '2026-12-20T23:59:00';
  assert.equal((await req('/api/fase3/config', 'PUT', { versao: 1, config: semFuso }, coord)).status, 400, 'prazo exige fuso');
  const ruim = configExemplo(); ruim.modalidades[0].categorias = ['adulta', 'senior'];
  assert.equal((await req('/api/fase3/config', 'PUT', { versao: 1, config: ruim }, coord)).status, 400);
  r = await req('/api/fase3/config', 'PUT', { versao: 1, config: configExemplo({ taxas: { grupo: 0, porDancarino: 0 } }) }, coord);
  assert.equal(r.status, 200); assert.equal(r.dados.versao, 2);
  assert.equal((await req('/api/fase3/config', 'GET', undefined, coord)).dados.vigente.versao, 2);
});

test('Anexos: limite de 1 MB, remoção lógica e comprovante removido volta o pagamento a pendente', async t => {
  const { req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const a = await novaEntidade();
  let i = (await nova(req, a.token)).dados;
  const grande = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(1024 * 1024)]).toString('base64');
  let r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'g.pdf', mime: 'application/pdf', conteudo: grande, versao: i.versao }, a.token);
  assert.equal(r.status, 413);
  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: '../x.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, a.token);
  assert.equal(r.status, 400, 'nome com barra recusado');
  i = (await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'pix.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, a.token)).dados;
  assert.equal(i.pagamento, 'comprovante_enviado');
  const anexoId = i.anexos[0].id;
  r = await req('/api/fase3/inscricoes/' + i.id + '/anexos/' + anexoId, 'DELETE', { versao: i.versao }, a.token);
  assert.equal(r.status, 200); i = r.dados;
  assert.equal(i.pagamento, 'pendente'); assert.equal(i.anexos.length, 0);
  assert.equal((await req('/api/fase3/anexos/' + anexoId, 'GET', undefined, a.token)).status, 404, 'entidade não baixa anexo removido');
  assert.equal((await req('/api/fase3/anexos/' + anexoId, 'GET', undefined, coord)).status, 200, 'organização preserva para auditoria');
});

test('Banco: histórico, configuração e anexos não aceitam alteração direta; aprovada é imutável no banco', async t => {
  const { db, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const a = await novaEntidade();
  const i = (await nova(req, a.token)).dados;
  assert.throws(() => db.prepare('DELETE FROM f3_historico').run(), /histórico/);
  assert.throws(() => db.prepare('UPDATE f3_config_inscricao SET payload=?').run('{}'), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM f3_inscricao').run(), /não é apagada/);
  assert.throws(() => db.prepare("UPDATE f3_inscricao SET situacao='aprovada' WHERE id=?").run(i.id), /versão/);
  assert.throws(() => db.prepare("UPDATE f3_inscricao SET categoria='juvenil', versao=versao+1 WHERE id=?").run(i.id), /identidade/);
  db.prepare("UPDATE f3_inscricao SET situacao='aprovada', versao=versao+1 WHERE id=?").run(i.id);
  assert.throws(() => db.prepare('UPDATE f3_inscricao SET mensagem=?, versao=versao+1 WHERE id=?').run('x', i.id), /aprovada/);
  const r = await req('/api/fase3/gestao', 'GET', undefined, coord);
  assert.equal(r.status, 200);
});
