// Rodada 2: testes positivos e negativos para cada achado da auditoria independente do PR #5.
// Identificadores P2-F2-xx / P3-F2-xx referem-se ao relatório da auditoria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { passwordHash, transaction, digest } from '../../fase1/src/fase1-db.js';
import { previa } from '../../fase1/src/apuracao.js';
import { compatibilidadeFicha, criarVerificador, manifestoDoEvento } from '../src/contexto.js';
import { estadoQuesito, validarLiberacao, fichasDoQuesito, conferirLiberacao, contextoLiberacao, liberarQuesito, registrarAcao } from '../src/revisao.js';
import { etapasDaApresentacao } from '../src/coordenacao.js';
import { configuracaoVigente } from '../src/rodeio.js';
import { escritorDeFluxo } from '../src/rotas.js';
import { iniciar, novaApresentacao, enviarTodas, enviar, configRodeio, ROSTER, SEGREDO, PIN_EXTRA, cronometroVisto } from './apoio.js';

const REVISORES = { correcao: 'rev-correcao', interpretacao: 'rev-interpretacao', harmonia: 'rev-harmonia' };

// Mantém todas as pendências e libera os quesitos com revisor ligado, sempre com a versão do painel atual.
async function liberarTudo(env, m) {
  const { req, tokens } = env;
  for (const [q, conta] of Object.entries(REVISORES)) {
    const url = '/api/fase2/revisao/' + m.id, tk = tokens[conta];
    for (const x of (await req(url, 'GET', null, tk)).dados.pendencias.filter(p => !p.resolvida)) {
      const v = (await req(url, 'GET', null, tk)).dados.versao;
      assert.equal((await req(url + '/acoes', 'POST', { acao: 'manter', pendencia_id: x.id, texto: 'Conferido', versao: v }, tk)).status, 201);
    }
    const p = (await req(url, 'GET', null, tk)).dados;
    if (p.estado === 'dispensado') continue;
    const r = await req(url + '/liberar', 'POST', { manifesto_hash: m.hash, versao: p.versao }, tk);
    assert.equal(r.status, 201, q + ': ' + JSON.stringify(r.dados));
  }
}
const painelCoord = async env => (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados;

test('P2-F2-01: etapas separadas; TPO pendente e REG sem registro nunca indicam prontidão', async t => {
  const env = await iniciar(t);
  const { req, tokens } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo etapas');
  await enviarTodas(env, m);
  await liberarTudo(env, m);
  let linha = (await painelCoord(env)).mapa[0];
  assert.equal(linha.revisaoConcluida, true);
  assert.equal(linha.etapas.tpo.ok, false); assert.equal(linha.prontaParaHomologar, false);

  // Cronômetro encerrado dentro do tempo: não há TPO a decidir. Mesmo assim REG continua sem registro: não fica pronta.
  assert.equal((await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'iniciar' }, tokens.coord)).status, 201);
  assert.equal((await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'encerrar', ...await cronometroVisto(env) }, tokens.coord)).status, 201);
  const p = await painelCoord(env);
  linha = p.mapa[0];
  assert.equal(linha.etapas.tpo.ok, true); assert.equal(linha.etapas.configuracao.ok, true); assert.equal(linha.etapas.fichas.ok, true);
  assert.equal(linha.etapas.reg.ok, false); assert.equal(linha.apuracaoConcluida, false); assert.equal(linha.prontaParaHomologar, false);
  assert.deepEqual(linha.bloqueios, ['REG sem registro na fase 1 (dependência)']);
  assert.equal(linha.etapas.homologacaoOficial, false);
  const r = p.classificacao[0].ranking[0];
  assert.equal(r.situacao, 'revisada'); assert.equal(r.carater, 'demonstrativo'); assert.equal(r.tpoApurado, true); assert.equal(r.regRegistrado, false);
  assert.equal(p.numeros.prontasParaHomologar, 0); assert.equal(p.homologacao.disponivel, false);
});

test('P2-F2-01/02: etapasDaApresentacao bloqueia por cada etapa isoladamente', () => {
  const ok = { correcao: { estado: 'liberado' }, musica: { estado: 'dispensado' }, entrada: { estado: 'sem_escala' } };
  const tab = { estado: 'encerrado', tpoSugerido: 0 };
  const cfg = {};
  const base = etapasDaApresentacao(ok, cfg, [], tab, null);
  assert.equal(base.revisaoConcluida, true); assert.equal(base.prontaParaHomologar, false); // REG
  assert.equal(etapasDaApresentacao({ ...ok, correcao: { estado: 'pronto' } }, cfg, [], tab, null).revisao.ok, false);
  assert.equal(etapasDaApresentacao({ ...ok, correcao: { estado: 'avaliando' } }, cfg, [], tab, null).fichas.ok, false);
  assert.equal(etapasDaApresentacao({ ...ok, correcao: { estado: 'integridade' } }, cfg, [], tab, null).fichas.motivo, 'há ficha com integridade não confirmada');
  assert.equal(etapasDaApresentacao(ok, null, [], tab, null).configuracao.motivo, 'evento sem configuração');
  assert.equal(etapasDaApresentacao(ok, cfg, [{ quesito: 'interpretacao' }], tab, null).configuracao.motivo, 'escala do manifesto difere da configuração');
  assert.equal(etapasDaApresentacao(ok, cfg, [], { estado: 'em_curso' }, null).tpo.motivo, 'cronômetro não encerrado');
  assert.equal(etapasDaApresentacao(ok, cfg, [], { estado: 'encerrado', tpoSugerido: null }, null).tpo.motivo, 'tempo por grupo não configurado');
  assert.equal(etapasDaApresentacao(ok, cfg, [], { estado: 'encerrado', tpoSugerido: 2 }, null).tpo.motivo, 'TPO sugerido aguarda decisão da coordenação');
  assert.equal(etapasDaApresentacao(ok, cfg, [], tab, { codigo: 'x' }).configuracao.ok, false);
});

test('P2-F2-02: manifesto com 3 avaliadores de Interpretação numa configuração de 5 bloqueia a prontidão (estado legado, sem o guarda D4)', async t => {
  const env = await iniciar(t, { semGuarda: true });
  const { req, tokens } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo divergente', { roster: { ...ROSTER, interpretacao: ['i1', 'i2', 'i3'] } });
  await enviarTodas(env, m);
  await liberarTudo(env, m);
  await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'iniciar' }, tokens.coord);
  await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'encerrar', ...await cronometroVisto(env) }, tokens.coord);
  const p = await painelCoord(env), linha = p.mapa[0];
  assert.equal(linha.revisaoConcluida, true, 'as três fichas foram verificadas e liberadas');
  assert.deepEqual(linha.divergencias, [{ quesito: 'interpretacao', configurado: 5, manifesto: 3 }]);
  assert.equal(linha.etapas.configuracao.ok, false);
  assert.ok(linha.bloqueios.includes('escala do manifesto difere da configuração'));
  assert.equal(linha.prontaParaHomologar, false);
  assert.ok(p.alertas.some(a => a.tipo === 'divergencia_configuracao' && /prontidão bloqueada/.test(a.texto)));
});

test('P2-F2-03: evento sem configuração e com manifesto fechado fica explicitamente impedido, sem edição retroativa', async t => {
  const env = await iniciar(t, { semGuarda: true });
  const { req, tokens } = env;
  let c = (await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados;
  assert.equal(c.situacao.estado, 'aberta');
  const m = await novaApresentacao(env, 'Grupo sem configuração');
  c = (await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados;
  assert.equal(c.situacao.estado, 'impedido_sem_configuracao'); assert.equal(c.situacao.codigo, 'W9_FASE2_EVENTO_SEM_CONFIGURACAO');
  const put = await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord);
  assert.equal(put.status, 409); assert.equal(put.dados.codigo, 'W9_FASE2_EVENTO_SEM_CONFIGURACAO');
  assert.equal(env.db.prepare('SELECT count(*) n FROM f2_config_evento').get().n, 0, 'nenhuma configuração retroativa gravada');
  await enviarTodas(env, m);
  await liberarTudo(env, m);
  const p = await painelCoord(env);
  assert.equal(p.impedimento.codigo, 'W9_FASE2_EVENTO_SEM_CONFIGURACAO');
  assert.ok(p.alertas.some(a => a.tipo === 'impedimento'));
  assert.equal(p.mapa[0].prontaParaHomologar, false);
  assert.ok(p.mapa[0].bloqueios.includes('evento impedido: sem configuração'));
  // Evento regular (configuração antes do manifesto) continua "vigente", não impedido.
  // (coberto em rodeio.test.js: travada com configuração existente)
});

test('P2-F2-03: com configuração cadastrada antes do manifesto o estado é "vigente"', async t => {
  const env = await iniciar(t);
  const { req, tokens } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  await novaApresentacao(env, 'Grupo regular');
  const c = (await req('/api/fase2/configuracao', 'GET', null, tokens.coord)).dados;
  assert.equal(c.situacao.estado, 'vigente');
  const put = await req('/api/fase2/configuracao', 'PUT', { versao: 1, config: configRodeio() }, tokens.coord);
  assert.equal(put.status, 409); assert.equal(put.dados.codigo, 'W9_FASE2_CONFIGURACAO_TRAVADA');
  assert.equal((await painelCoord(env)).impedimento, null);
});

test('P2-F2-04: devolução retirada fica com autoria do revisor na auditoria; confirmação do avaliador é recusada (D3)', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env, ri = tokens['rev-interpretacao'];
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo devolução');
  await enviarTodas(env, m);
  const url = '/api/fase2/revisao/' + m.id;
  const alvo = m.esperado.find(s => s.quesito === 'interpretacao').id;
  // Fotografia da ficha assinada ANTES de qualquer ação: registro imutável da fase 1 + hash verificado + nota.
  const foto = async () => ({
    registro: db.prepare('SELECT payload, hash, assinatura FROM registro_enviado WHERE escala_id=?').get(alvo),
    planilha: db.prepare('SELECT * FROM planilha WHERE escala_id=?').get(alvo),
    verificado: criarVerificador(db, SEGREDO)('demo', alvo).hash,
    painel: (await req(url, 'GET', null, ri)).dados.unidades.flatMap(u => u.fichas).find(f => f.escala_id === alvo),
    total: db.prepare('SELECT count(*) n FROM registro_enviado').get().n,
  });
  const antes = await foto();
  assert.ok(antes.registro && antes.verificado && antes.painel.hash === antes.verificado);
  let p = (await req(url, 'GET', null, ri)).dados;
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'devolver', escala_id: alvo, texto: 'Rever', versao: p.versao }, ri)).status, 201);
  p = (await req(url, 'GET', null, ri)).dados;
  // O avaliador também não consegue "confirmar" por esta rota: só revisor age aqui.
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'confirmar_avaliador', escala_id: alvo, texto: 'ok', versao: p.versao }, tokens.i1)).status, 403);
  const conf = await req(url + '/acoes', 'POST', { acao: 'confirmar_avaliador', escala_id: alvo, texto: 'ok', versao: p.versao }, ri);
  assert.equal(conf.status, 409); assert.equal(conf.dados.codigo, 'W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3');
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'retirar_devolucao', escala_id: alvo, texto: 'Revisor desiste', versao: p.versao }, ri)).status, 201);
  const aud = JSON.parse(db.prepare("SELECT depois FROM auditoria WHERE acao='f2_revisao_retirar_devolucao'").get().depois);
  assert.equal(aud.autoria, 'revisor');
  assert.equal(db.prepare("SELECT usuario_id FROM auditoria WHERE acao='f2_revisao_retirar_devolucao'").get().usuario_id, 'rev-interpretacao');
  // A ficha assinada não mudou: o que foi fotografado ANTES da devolução é idêntico DEPOIS da retirada.
  const depois = await foto();
  assert.deepEqual(depois.registro, antes.registro);
  assert.deepEqual(depois.planilha, antes.planilha);
  assert.equal(depois.verificado, antes.verificado);
  assert.equal(depois.painel.hash, antes.painel.hash);
  assert.equal(depois.painel.nota, antes.painel.nota);
  assert.equal(depois.total, antes.total);
  const acoesReg = db.prepare("SELECT acao FROM f2_revisao_acao WHERE escala_id=? ORDER BY rowid").all(alvo).map(x => x.acao);
  assert.deepEqual(acoesReg, ['devolver', 'retirar_devolucao'], 'só as ações do revisor foram gravadas; nenhuma confirmação do avaliador');
});

test('P2-F2-05/09: ação e liberação com versão desatualizada recebem 409; dois revisores simultâneos não liberam duas vezes', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env;
  db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run('rev-correcao-2', 'demo', 'Revisor correção 2', 'rev-correcao-2', passwordHash(PIN_EXTRA), 'revisor', 'correcao');
  const r2 = await env.login('rev-correcao-2'), r1 = tokens['rev-correcao'];
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo concorrência');
  const url = '/api/fase2/revisao/' + m.id;
  const correcao = m.esperado.filter(s => s.quesito === 'correcao');
  for (const s of correcao.slice(0, -1)) await enviar(env, m, s);
  const antes = (await req(url, 'GET', null, r1)).dados;
  assert.equal(antes.estado, 'avaliando');
  // Chega a última ficha: a versão vista antes deixa de valer.
  await enviar(env, m, correcao.at(-1));
  const stale = await req(url + '/acoes', 'POST', { acao: 'comentar', texto: 'geral', versao: antes.versao }, r1);
  assert.equal(stale.status, 409); assert.equal(stale.dados.codigo, 'W9_FASE2_PAINEL_DESATUALIZADO');
  // Outra sessão comenta: a versão de r1 fica velha; liberar com ela é recusado.
  const v1 = (await req(url, 'GET', null, r1)).dados;
  assert.equal(v1.estado, 'pronto');
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'comentar', texto: 'do segundo revisor', versao: v1.versao }, r2)).status, 201);
  const lib1 = await req(url + '/liberar', 'POST', { manifesto_hash: m.hash, versao: v1.versao }, r1);
  assert.equal(lib1.status, 409); assert.equal(lib1.dados.codigo, 'W9_FASE2_PAINEL_DESATUALIZADO');
  // Dois revisores com a mesma versão atual, ao mesmo tempo: exatamente uma liberação.
  const v2 = (await req(url, 'GET', null, r1)).dados.versao;
  const rs = await Promise.all([r1, r2].map(tk => req(url + '/liberar', 'POST', { manifesto_hash: m.hash, versao: v2 }, tk)));
  assert.deepEqual(rs.map(r => r.status).sort(), [201, 409]);
  assert.equal(db.prepare("SELECT count(*) n FROM f2_liberacao WHERE quesito='correcao'").get().n, 1);
  const payload = JSON.parse(db.prepare("SELECT payload FROM f2_liberacao WHERE quesito='correcao'").get().payload);
  assert.equal(payload.versao_painel, v2); assert.equal(payload.evento_id, 'demo');
  assert.equal(payload.configuracao.versao, 1);
});

test('P2-F2-06: compatibilidadeFicha espelha as conferências de previa() da fase 1', () => {
  const m = { id: 'ap', hash: 'h', grupo_id: 'g', evento_id: 'demo', regulamento_id: 'r', arredondamento: 'truncar' };
  const s = { quesito: 'correcao', danca_id: 'D1', usuario_id: 'a1' };
  const ok = { nota: 2.9, cabecalho: { apresentacao_id: 'ap', manifesto_hash: 'h', grupo_id: 'g', evento_id: 'demo', regulamento_id: 'r', arredondamento: 'truncar', quesito: 'correcao', danca_id: 'D1', usuario_id: 'a1' } };
  assert.deepEqual(compatibilidadeFicha(m, s, ok), []);
  const casos = { apresentacao_id: 'apresentacao', manifesto_hash: 'manifesto_hash', grupo_id: 'grupo', evento_id: 'evento', regulamento_id: 'regulamento', arredondamento: 'arredondamento', quesito: 'quesito', danca_id: 'danca', usuario_id: 'avaliador' };
  for (const [campo, motivo] of Object.entries(casos)) assert.deepEqual(compatibilidadeFicha(m, s, { ...ok, cabecalho: { ...ok.cabecalho, [campo]: 'outro' } }), [motivo], campo);
  assert.deepEqual(compatibilidadeFicha(m, s, { ...ok, nota: 3.5 }), ['nota_fora_do_limite']);
  assert.deepEqual(compatibilidadeFicha(m, s, { ...ok, nota: 2.0001 }), ['nota_fora_do_limite']);
  assert.deepEqual(compatibilidadeFicha(m, { ...s, quesito: 'indumentaria', danca_id: null }, { nota: 9, dados: { descontoIND: 3 }, cabecalho: { ...ok.cabecalho, quesito: 'indumentaria', danca_id: null } }), ['desconto_ind']);
  assert.deepEqual(compatibilidadeFicha(m, s, { nota: 1 }), ['cabecalho ausente']);
});

test('P2-F2-06: ficha autenticada mas incompatível com o manifesto bloqueia a liberação, como a prévia da fase 1 recusa', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo incompatível');
  await enviarTodas(env, m);
  const real = criarVerificador(db, SEGREDO);
  const alvo = m.esperado.find(s => s.quesito === 'correcao');
  const outra = m.esperado.find(s => s.quesito === 'correcao' && s.danca_id !== alvo.danca_id);
  // Verificador que devolve, para o alvo, o snapshot autenticado de outra posição da escala (outra dança).
  const trocado = (ev, id) => id === alvo.id ? real(ev, outra.id) : real(ev, id);
  const coord = db.prepare("SELECT * FROM usuario WHERE id='coord'").get();
  const man = manifestoDoEvento(db, 'demo', m.id), config = configuracaoVigente(db, 'demo').config;
  const e = transaction(db, () => estadoQuesito(db, man, 'correcao', trocado, config), { leitura: true });
  const f = e.unidades.flatMap(u => u.fichas).find(x => x.escala_id === alvo.id);
  assert.equal(f.estado, 'incompativel'); assert.deepEqual(f.motivos, ['danca']);
  assert.equal(e.estado, 'integridade');
  assert.ok(e.pendencias.some(p => p.tipo === 'integridade' && p.escala_id === alvo.id && p.bloqueiaSempre));
  const v = transaction(db, () => previa(db, coord, m.id, { tpo: 0, reg: 0, justificativa: 'contrato' }, id => trocado('demo', id)), { leitura: true });
  assert.equal(v.completa, false);
  assert.deepEqual(v.pendencias.filter(p => p.estado === 'snapshot_incompativel').map(p => p.id), [alvo.id], 'fase 1 recusa exatamente a mesma ficha');
  // A tentativa de liberar, exercitada diretamente com a ficha incompatível: recusada e sem gravação.
  const rev = db.prepare("SELECT * FROM usuario WHERE id='rev-correcao'").get();
  const falhou = fn => { try { fn(); } catch (err) { return err; } return null; };
  const err = falhou(() => transaction(db, () => liberarQuesito(db, rev, trocado, m.id, { manifesto_hash: m.hash, versao: e.versao })));
  assert.equal(err?.status, 409); assert.match(err.message, /Liberação bloqueada: integridade/);
  assert.equal(db.prepare('SELECT count(*) n FROM f2_liberacao').get().n, 0, 'nada foi gravado');
  assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao='f2_liberar_quesito'").get().n, 0);
  // Com o verificador íntegro a mesma liberação passa: o bloqueio vinha mesmo da incompatibilidade.
  const vOk = transaction(db, () => estadoQuesito(db, man, 'correcao', real, config), { leitura: true });
  for (const x of vOk.pendencias.filter(x => !x.resolvida)) transaction(db, () => registrarAcao(db, rev, real, m.id, { acao: 'manter', pendencia_id: x.id, texto: 'ok', versao: transaction(db, () => estadoQuesito(db, man, 'correcao', real, config), { leitura: true }).versao }));
  const vFinal = transaction(db, () => estadoQuesito(db, man, 'correcao', real, config), { leitura: true });
  assert.equal(vFinal.estado, 'pronto');
  assert.ok(transaction(db, () => liberarQuesito(db, rev, real, m.id, { manifesto_hash: m.hash, versao: vFinal.versao })).id);
});

test('P2-F2-07: logout pela rota da fase 1 revoga o token; a fase 2 passa a responder 401', async t => {
  const env = await iniciar(t);
  const { req, tokens } = env, ri = tokens['rev-interpretacao'];
  assert.equal((await req('/api/fase2/revisao', 'GET', null, ri)).status, 200);
  assert.equal((await req('/api/logout', 'POST', null, ri)).status, 200);
  assert.equal((await req('/api/fase2/revisao', 'GET', null, ri)).status, 401);
  assert.equal((await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).status, 200, 'outras sessões seguem válidas');
  assert.equal(env.db.prepare("SELECT count(*) n FROM auditoria WHERE acao='logout' AND usuario_id='rev-interpretacao'").get().n, 1);
});

// Reconstrói um registro de liberação com o payload alterado e o hash RECALCULADO (hash recalculável não é autenticação).
const forjar = (row, mexer, extra = {}) => { const p = JSON.parse(row.payload); const r = mexer(p); const payload = r === undefined ? JSON.stringify(p) : r; return { ...row, payload, hash: digest(payload), ...extra }; };

async function cenarioLiberado(t) {
  const env = await iniciar(t);
  const { req, tokens, db } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo liberação');
  await enviarTodas(env, m, s => s.usuario_id === 'i4' ? { interp: 3.5, semDescritivo: [4] } : {});
  await liberarTudo(env, m);
  const row = db.prepare("SELECT * FROM f2_liberacao WHERE quesito='interpretacao'").get();
  const verificar = criarVerificador(db, SEGREDO), config = configuracaoVigente(db, 'demo').config;
  const man = manifestoDoEvento(db, 'demo', m.id);
  const estado = () => transaction(db, () => estadoQuesito(db, man, 'interpretacao', verificar, config), { leitura: true });
  const pendencias = estado().pendencias;
  const atuais = fichasDoQuesito(man, 'interpretacao', verificar);
  const validar = r => validarLiberacao(r, man, 'interpretacao', atuais, r ? contextoLiberacao(db, man, 'interpretacao', r, pendencias) : undefined);
  return { env, m, man, row, validar, pendencias, estado, verificar };
}

test('P2-F2-10: liberação adulterada com hash recalculado é recusada em cada invariante; nunca lança exceção', async t => {
  const { env, row, validar, pendencias, man } = await cenarioLiberado(t);
  const { db } = env;
  assert.ok(pendencias.length >= 1 && pendencias.every(x => x.resolvida), 'cenário com pendências resolvidas');
  assert.equal(validar(row).valida, true, 'a original passa');
  assert.equal(conferirLiberacao(db, 'demo', criarVerificador(db, SEGREDO), row.id).valida, true);
  const casos = {
    'nota divergente da ficha assinada': forjar(row, p => { p.fichas[0].nota = 99; }),
    'configuração removida': forjar(row, p => { p.configuracao = null; }),
    'configuração com estrutura inválida': forjar(row, p => { delete p.configuracao.hash; }),
    'configuração divergente': forjar(row, p => { p.configuracao.versao = 7; }),
    'configuração divergente ': forjar(row, p => { p.configuracao.hash = 'a'.repeat(64); }),
    'payload com campos inesperados ou ausentes': forjar(row, p => { delete p.versao_painel; }),
    'payload com campos inesperados ou ausentes ': forjar(row, p => { p.extra = 1; }),
    'versão do painel ausente ou inválida': forjar(row, p => { p.versao_painel = 'abc'; }),
    'pendências divergentes': forjar(row, p => { p.pendencias_resolvidas = []; }),
    'pendências divergentes ': forjar(row, p => { p.pendencias_resolvidas = [...p.pendencias_resolvidas, 'f'.repeat(64)].sort(); }),
    'pendências duplicadas ou fora de ordem': forjar(row, p => { p.pendencias_resolvidas = [...p.pendencias_resolvidas, ...p.pendencias_resolvidas]; }),
    'pendências com estrutura inválida': forjar(row, p => { p.pendencias_resolvidas = [1]; }),
    'ficha com estrutura inválida': forjar(row, p => { p.fichas[0].extra = true; }),
    'ficha duplicada': forjar(row, p => { p.fichas.push(p.fichas[0]); }),
    'conjunto de fichas divergente': forjar(row, p => { p.fichas.pop(); }),
    'avaliador divergente': forjar(row, p => { p.fichas[0].usuario_id = 'a2'; }),
    'ficha divergente': forjar(row, p => { p.fichas[0].hash = 'f'.repeat(64); }),
    'evento divergente': forjar(row, p => { p.evento_id = 'outro'; }),
    'apresentação divergente': forjar(row, p => { p.apresentacao_id = 'outra'; }),
    'quesito divergente': forjar(row, p => { p.quesito = 'harmonia'; }),
    'manifesto divergente': forjar(row, p => { p.manifesto_hash = 'x'; }),
    'autor divergente': forjar(row, p => { p.usuario_id = 'rev-harmonia'; }),
    'esquema de liberação não suportado': forjar(row, p => { p.esquema = 1; }),
    'payload com estrutura inválida': forjar(row, () => 'null'),
    'payload com estrutura inválida ': forjar(row, () => '[]'),
    'payload com estrutura inválida  ': forjar(row, () => '"x"'),
    'payload ilegível': forjar(row, () => '{não é json'),
    'payload adulterado': { ...row, payload: row.payload.replace('"interpretacao"', '"interpretacao" ') },
    // Autor consistente entre registro e payload, mas sem autorização ou sem trilha de auditoria.
    'autor sem autorização de revisor do quesito': forjar(row, p => { p.usuario_id = 'rev-harmonia'; }, { usuario_id: 'rev-harmonia' }),
    'autor sem autorização de revisor do quesito ': forjar(row, p => { p.usuario_id = 'coord'; }, { usuario_id: 'coord' }),
    'autor sem autorização de revisor do quesito  ': forjar(row, p => { p.usuario_id = 'i1'; }, { usuario_id: 'i1' }),
    'autor sem autorização de revisor do quesito   ': forjar(row, p => { p.usuario_id = 'fantasma'; }, { usuario_id: 'fantasma' }),
  };
  db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run('rev-int-2', 'demo', 'Revisor interpretação 2', 'rev-int-2', passwordHash(PIN_EXTRA), 'revisor', 'interpretacao');
  casos['liberação sem trilha de auditoria correspondente'] = forjar(row, p => { p.usuario_id = 'rev-int-2'; }, { usuario_id: 'rev-int-2' });
  casos['liberação sem trilha de auditoria correspondente '] = forjar(row, p => { p.versao_painel = '0'.repeat(64); });
  casos['pendência sem resolução registrada antes da liberação'] = { ...row, em: '2000-01-01T00:00:00.000Z' };
  for (const [motivo, r] of Object.entries(casos)) {
    let v; assert.doesNotThrow(() => { v = validar(r); }, motivo);
    assert.equal(v.valida, false, motivo);
    assert.equal(v.motivo, motivo.trim(), motivo);
  }
  assert.equal(validar(undefined).motivo, 'inexistente');
  assert.equal(validarLiberacao(row, man, 'interpretacao', [], undefined).valida, false, 'sem contexto não valida');
});

test('P2-F2-10: liberação forjada inserida direto no banco não conta como liberada (estado, conferirLiberacao e coordenação)', async t => {
  const { env, row } = await cenarioLiberado(t);
  const { req, tokens, db } = env;
  const m2 = await novaApresentacao(env, 'Grupo forjado');
  await enviarTodas(env, m2);
  const url = '/api/fase2/revisao/' + m2.id, tk = tokens['rev-interpretacao'];
  assert.equal((await req(url, 'GET', null, tk)).dados.estado, 'pronto');
  const p = JSON.parse(row.payload);
  const forj = JSON.stringify({ ...p, apresentacao_id: m2.id, manifesto_hash: m2.hash, fichas: m2.esperado.filter(s => s.quesito === 'interpretacao').map(s => ({ escala_id: s.id, usuario_id: s.usuario_id, hash: 'f'.repeat(64), nota: 99 })), pendencias_resolvidas: [] });
  db.prepare('INSERT INTO f2_liberacao VALUES(?,?,?,?,?,?,?,?,?)').run('forjada', 'demo', m2.id, 'interpretacao', 'revisor', forj, digest(forj), 'rev-interpretacao', new Date().toISOString());
  const painel = (await req(url, 'GET', null, tk)).dados;
  assert.equal(painel.estado, 'integridade');
  assert.equal(painel.liberacao.valida, false);
  assert.equal(conferirLiberacao(db, 'demo', criarVerificador(db, SEGREDO), 'forjada').valida, false);
  const linha = (await painelCoord(env)).mapa.find(x => x.apresentacao_id === m2.id);
  assert.equal(linha.quesitos.interpretacao.estado, 'integridade');
  assert.equal(linha.revisaoConcluida, false);
  // E a rota de liberar não permite "sobrescrever" a forjada: já existe registro (UNIQUE) e o estado não é "pronto".
  const r = await req(url + '/liberar', 'POST', { manifesto_hash: m2.hash, versao: painel.versao }, tk);
  assert.equal(r.status, 409);
});

test('Isolamento entre eventos: revisor de outro evento não vê nem age em apresentações do evento demo', async t => {
  const env = await iniciar(t);
  const { req, tokens, db } = env;
  db.prepare("INSERT INTO evento VALUES('outro','org-demo','reg-demo','Outro rodeio','Promotora fictícia','Cidade','RT','RS','truncar')").run();
  db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run('rev-outro', 'outro', 'Revisor outro evento', 'rev-outro', passwordHash(PIN_EXTRA), 'revisor', 'interpretacao');
  const lg = await req('/api/login', 'POST', { evento: 'outro', login: 'rev-outro', pin: PIN_EXTRA });
  assert.equal(lg.status, 200); const to = lg.dados.token;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo isolado');
  await enviarTodas(env, m);
  const lista = (await req('/api/fase2/revisao', 'GET', null, to)).dados;
  assert.deepEqual(lista.apresentacoes, []);
  assert.equal((await req('/api/fase2/revisao/' + m.id, 'GET', null, to)).status, 404);
  assert.equal((await req('/api/fase2/revisao/' + m.id + '/acoes', 'POST', { acao: 'comentar', texto: 'x', versao: 'x' }, to)).status, 404);
  assert.equal((await req('/api/fase2/revisao/' + m.id + '/liberar', 'POST', { manifesto_hash: m.hash, versao: 'x' }, to)).status, 404);
  assert.equal((await req('/api/fase2/configuracao', 'GET', null, to)).dados.versao, 0, 'configuração do outro evento não vaza');
});

// Resposta HTTP simulada para o escritor do fluxo ao vivo.
function respostaFalsa({ aceita = true } = {}) {
  const r = new EventEmitter();
  Object.assign(r, { writableLength: 0, writableEnded: false, destroyed: false, escritos: [], write(x) { r.escritos.push(x); r.writableLength += Buffer.byteLength(x); return aceita; } });
  return r;
}

test('P3-F2-13: fluxo ao vivo respeita backpressure, encerra cliente lento e buffer excedido', () => {
  let motivo = null;
  const lenta = respostaFalsa({ aceita: false });
  const w = escritorDeFluxo(lenta, { limiteBuffer: 10_000, esperaMaxMs: 1000 }, m => { motivo = m; });
  assert.equal(w.escrever('event: painel\ndata: {}\n\n', 0), true);
  assert.equal(w.aguardando, true);
  assert.equal(w.escrever('event: painel\ndata: {}\n\n', 500), false, 'não acumula enquanto não drena');
  assert.equal(lenta.escritos.length, 1); assert.equal(motivo, null);
  lenta.emit('drain');
  assert.equal(w.aguardando, false);
  assert.equal(w.escrever('x', 600), true);
  assert.equal(w.escrever('y', 700), false);
  w.escrever('', 1801);
  assert.equal(motivo, 'cliente lento');

  motivo = null;
  const cheia = respostaFalsa();
  const w2 = escritorDeFluxo(cheia, { limiteBuffer: 50 }, m => { motivo = m; });
  assert.equal(w2.escrever('a'.repeat(40)), true);
  assert.equal(w2.escrever('b'.repeat(40)), false);
  assert.equal(motivo, 'buffer excedido');

  motivo = null;
  const fechada = respostaFalsa(); fechada.writableEnded = true;
  assert.equal(escritorDeFluxo(fechada, {}, m => { motivo = m; }).escrever('x'), false);
  assert.equal(motivo, 'fechado');
});

test('Reconexão do painel ao vivo: nova conexão recebe o mesmo painel consistente', async t => {
  const env = await iniciar(t);
  const { base, tokens, f2 } = env;
  const ler = async () => {
    const c = new AbortController();
    const r = await fetch(base + '/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + tokens.coord }, signal: c.signal });
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    while (!buf.includes('\n\n')) buf += (await rd.read()).value;
    c.abort();
    return JSON.parse(buf.match(/^data: (.+)$/m)[1]);
  };
  const a = await ler();
  for (let i = 0; i < 50 && f2.fluxos.size; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(f2.fluxos.size, 0, 'fluxo encerrado e timer liberado ao desconectar');
  const b = await ler();
  assert.equal(a.versao, b.versao);
  assert.ok(b.servidorEm);
});

test('Banco com esquema da rodada 1 (sem retirar_devolucao) é recusado com código explícito', async t => {
  const { instalarFase2 } = await import('../src/esquema.js');
  const { criarBanco } = await import('./apoio.js');
  const { db } = criarBanco(t);
  db.exec("CREATE TABLE f2_revisao_acao(id TEXT PRIMARY KEY, acao TEXT CHECK(acao IN ('comentar','manter','devolver','encerrar_devolucao')))");
  assert.throws(() => instalarFase2(db), e => e.code === 'W9_FASE2_ESQUEMA_ANTERIOR' || e.codigo === 'W9_FASE2_ESQUEMA_ANTERIOR' || /esquema anterior/.test(e.message));
});

// Cliente HTTP realmente lento: socket TCP real que envia a requisição e nunca lê a resposta.
test('P3-F2-13: cliente TCP que não lê é desconectado pelo escritor do fluxo (backpressure real do kernel)', async t => {
  const http = await import('node:http'), net = await import('node:net');
  const eventos = [];
  let escritas = 0;
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let timer;
    const w = escritorDeFluxo(res, { limiteBuffer: 64 << 20, esperaMaxMs: 400 }, motivo => { eventos.push(motivo); clearInterval(timer); res.destroy(); });
    const bloco = 'data: ' + 'x'.repeat(256 * 1024) + '\n\n';
    timer = setInterval(() => { if (w.escrever(bloco)) escritas++; }, 10);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const lento = net.connect(srv.address().port, '127.0.0.1');
  t.after(() => lento.destroy());
  await new Promise(r => lento.once('connect', r));
  lento.pause(); // nunca consome
  lento.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  for (let i = 0; i < 100 && !eventos.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(eventos, ['cliente lento'], 'o servidor encerrou o fluxo do cliente que não drena');
  const antes = escritas;
  await new Promise(r => setTimeout(r, 200));
  assert.equal(escritas, antes, 'depois de encerrado não há mais escrita nem timer vivo');
  assert.equal(eventos.length, 1, 'encerrado uma única vez');
});

test('P3-F2-13: fluxo ao vivo do app encerra por buffer excedido e libera o fluxo; cliente rápido segue recebendo', async t => {
  const env = await iniciar(t, { limiteBuffer: 50 }); // qualquer painel passa de 50 bytes
  const r = await fetch(env.base + '/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + env.tokens.coord } });
  assert.equal(r.status, 200);
  const rd = r.body.getReader();
  const fim = await Promise.race([rd.read().then(x => x.done ? 'fim' : 'dados'), new Promise(res => setTimeout(() => res('pendente'), 3000))]);
  assert.equal(fim, 'fim', 'a conexão foi encerrada pelo servidor');
  for (let i = 0; i < 50 && env.f2.fluxos.size; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(env.f2.fluxos.size, 0);
  // Controle: com o limite normal o mesmo cliente recebe o painel e a conexão permanece aberta.
  const env2 = await iniciar(t);
  const r2 = await fetch(env2.base + '/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + env2.tokens.coord } });
  const rd2 = r2.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await rd2.read()).value, /^event: painel/);
  assert.equal(env2.f2.fluxos.size, 1); await rd2.cancel();
});

test('P2-F2-05: versao_decisao ignora comentários e muda com devolução e retirada; versao muda sempre', async t => {
  const env = await iniciar(t);
  const { req, tokens } = env, ri = tokens['rev-interpretacao'];
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo versão da decisão');
  await enviarTodas(env, m, s => s.usuario_id === 'i1' ? { interp: 4 } : {});
  const url = '/api/fase2/revisao/' + m.id;
  const ler = async () => (await req(url, 'GET', null, ri)).dados;
  const alvo = m.esperado.find(s => s.quesito === 'interpretacao').id;
  const p0 = await ler();
  assert.match(p0.versao, /^[0-9a-f]{64}$/); assert.match(p0.versao_decisao, /^[0-9a-f]{64}$/);
  assert.notEqual(p0.versao, p0.versao_decisao);
  assert.deepEqual((await ler()).versao_decisao, p0.versao_decisao, 'leitura repetida não muda nada');

  // Comentário: o painel (versao) muda, a decisão não.
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'comentar', escala_id: alvo, texto: 'Anotação', versao: p0.versao }, ri)).status, 201);
  const p1 = await ler();
  assert.notEqual(p1.versao, p0.versao);
  assert.equal(p1.versao_decisao, p0.versao_decisao, 'comentar não altera o contexto da decisão');

  // Devolução: muda a decisão.
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'devolver', escala_id: alvo, texto: 'Rever', versao: p1.versao }, ri)).status, 201);
  const p2 = await ler();
  assert.notEqual(p2.versao_decisao, p1.versao_decisao);
  assert.notEqual(p2.versao, p1.versao);

  // Retirada da devolução: muda de novo em relação ao estado devolvido.
  assert.equal((await req(url + '/acoes', 'POST', { acao: 'retirar_devolucao', escala_id: alvo, texto: 'Retirar', versao: p2.versao }, ri)).status, 201);
  const p3 = await ler();
  assert.notEqual(p3.versao_decisao, p2.versao_decisao);

  // Ação com a versão anterior à devolução é recusada e não grava nada.
  const antes = env.db.prepare('SELECT count(*) n FROM f2_revisao_acao').get().n;
  const velha = await req(url + '/acoes', 'POST', { acao: 'comentar', escala_id: alvo, texto: 'Decisão antiga', versao: p1.versao }, ri);
  assert.equal(velha.status, 409); assert.equal(velha.dados.codigo, 'W9_FASE2_PAINEL_DESATUALIZADO');
  assert.equal(env.db.prepare('SELECT count(*) n FROM f2_revisao_acao').get().n, antes);
});

test('P3-F2-21: o painel real do servidor passa na validação do cliente em todos os estados e a validação continua exigente', async t => {
  const { painelValido } = await import('../public/ligacao.js');
  const env = await iniciar(t);
  const { req, tokens } = env;
  const painel = async () => (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  assert.equal(painelValido(await painel()), true, 'evento vazio e sem configuração');
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  assert.equal(painelValido(await painel()), true, 'com configuração, sem apresentações');
  const m = await novaApresentacao(env, 'Grupo painel real');
  assert.equal(painelValido(await painel()), true, 'com manifesto, sem fichas');
  await enviarTodas(env, m);
  assert.equal((await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'iniciar' }, tokens.coord)).status, 201);
  const p = await painel();
  assert.equal(painelValido(p), true, 'com fichas e cronômetro em curso');
  assert.equal((await req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'encerrar', ...await cronometroVisto(env) }, tokens.coord)).status, 201);
  assert.equal(painelValido(await painel()), true, 'com cronômetro encerrado');
  for (const k of ['revisores', 'proximo', 'homologacao', 'numeros', 'mapa', 'classificacao', 'alertas', 'versao']) {
    const q = structuredClone(p); delete q[k];
    assert.equal(painelValido(q), false, 'sem ' + k);
  }
  const env2 = await iniciar(t, { semGuarda: true });
  await novaApresentacao(env2, 'Grupo impedido');
  const imp = (await env2.req('/api/fase2/coordenacao', 'GET', null, env2.tokens.coord)).dados;
  assert.ok(imp.impedimento);
  assert.equal(painelValido(imp), true, 'evento impedido');
});
