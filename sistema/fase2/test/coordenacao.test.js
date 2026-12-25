// Tela 09 — coordenação geral em tempo real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { descontoTempo } from '../../fase1/src/calculo.js';
import { situacaoTablado } from '../src/coordenacao.js';
import { iniciar, novaApresentacao, enviarTodas, enviar, configRodeio, dancou, cronometroVisto } from './apoio.js';

test('Cronômetro: estados e TPO sugerido exclusivamente por descontoTempo() da fase 1', () => {
  const t0 = Date.parse('2026-12-05T20:00:00.000Z');
  assert.deepEqual(situacaoTablado(undefined, 20, t0), { estado: 'aguardando', ciclo: 0 });
  const curso = situacaoTablado({ ciclo: 1, inicio: new Date(t0).toISOString() }, 20, t0 + 65_000);
  assert.equal(curso.estado, 'em_curso'); assert.equal(curso.segundos, 65); assert.equal(curso.limiteSegundos, 1200);
  for (const s of [1199, 1200, 1201, 1260, 1261, 1500]) {
    const r = situacaoTablado({ ciclo: 1, inicio: new Date(t0).toISOString(), fim: new Date(t0 + s * 1000).toISOString() }, 20, t0);
    assert.equal(r.estado, 'encerrado'); assert.equal(r.tpoSugerido, descontoTempo(s, 20), String(s));
  }
  assert.equal(situacaoTablado({ ciclo: 1, inicio: new Date(t0).toISOString(), fim: new Date(t0 + 1300e3).toISOString() }, null, t0).tpoSugerido, null);
  assert.equal(situacaoTablado({ ciclo: 2, inicio: 'x', cancelado: { em: 'y' } }, 20, t0).estado, 'cancelado');
});

async function cenario(t) {
  const env = await iniciar(t, { intervaloMs: 30 });
  const c = configRodeio();
  for (const q of Object.keys(c.quesitos)) c.quesitos[q].revisor = q === 'interpretacao';
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: c }, env.tokens.coord)).status, 200);
  const A = await novaApresentacao(env, 'CTG Alfa'), B = await novaApresentacao(env, 'CTG Beta'), C = await novaApresentacao(env, 'CTG Gama', { categoria: 'juvenil' });
  return { env, A, B, C };
}

test('HTTP: tablado com uma apresentação por vez, cancelamento justificado e permissões', async t => {
  const { env, A, B } = await cenario(t);
  const { req, tokens, db } = env;
  const tab = (m, b, tk = tokens.coord) => req('/api/fase2/tablado/' + m.id, 'POST', b, tk);
  assert.equal((await tab(A, { acao: 'iniciar' }, tokens['rev-interpretacao'])).status, 403);
  assert.equal((await tab(A, { acao: 'iniciar' }, tokens.a1)).status, 403);
  assert.equal((await tab(A, { acao: 'pausar' })).status, 400);
  assert.equal((await tab(A, { acao: 'encerrar' })).status, 409);
  assert.equal((await tab(A, { acao: 'iniciar' })).status, 201);
  assert.equal((await tab(A, { acao: 'iniciar' })).status, 409);
  assert.equal((await tab(B, { acao: 'iniciar' })).status, 409);
  assert.equal((await tab(B, { acao: 'encerrar' })).status, 409);
  assert.equal((await tab(A, { acao: 'cancelar', ciclo: 1 })).status, 400);
  assert.equal((await tab(A, { acao: 'cancelar', ciclo: 1, justificativa: 'Cronômetro iniciado no grupo errado' })).status, 201);
  let p = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  assert.equal(p.tablado, null);
  assert.equal(p.mapa.find(x => x.apresentacao_id === A.id).tablado.estado, 'cancelado');
  const r2 = await tab(A, { acao: 'iniciar' });
  assert.equal(r2.status, 201); assert.equal(r2.dados.ciclo, 2);
  p = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  assert.equal(p.tablado.apresentacao_id, A.id); assert.equal(p.tablado.estado, 'em_curso'); assert.equal(p.tablado.limiteSegundos, 1200);
  assert.equal((await tab(A, { acao: 'encerrar', ...await cronometroVisto(env) })).status, 201);
  assert.equal((await tab(A, { acao: 'iniciar' })).status, 409);
  assert.equal((await tab({ id: 'inexistente' }, { acao: 'iniciar' })).status, 404);
  assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao LIKE 'f2_tablado_%'").get().n, 4);
  assert.throws(() => db.prepare('DELETE FROM f2_tablado').run(), /imutável/);
});

test('HTTP: mapa, números, alertas e classificação ao vivo idêntica à prévia/classificação da fase 1', async t => {
  const { env, A, B, C } = await cenario(t);
  const { req, tokens, db } = env;
  // B dançou 21:05 (registro direto do cronômetro, para simular a duração): TPO sugerido = 2.
  const encerramento = dancou(db, B, 1265);

  let p = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  assert.equal(p.numeros.apresentacoes, 3); assert.equal(p.numeros.dancaram, 1);
  assert.equal(p.numeros.avaliadores, 12); assert.equal(p.numeros.avaliadoresComSessao, 12); assert.equal(p.numeros.gruposPrevistos, 20);
  assert.equal(p.mapa.find(x => x.apresentacao_id === B.id).tablado.tpoSugerido, 2);
  assert.ok(p.mapa.every(x => Object.values(x.quesitos).every(q => q.estado === 'avaliando')));
  assert.ok(p.alertas.some(a => a.tipo === 'tpo' && a.gravidade === 'aberto' && a.apresentacao_id === B.id && /nada foi descontado/.test(a.texto)));
  assert.equal(p.homologacao.disponivel, false);

  const dancas = A.dancas.map(d => d.id);
  await enviarTodas(env, A, s => s.quesito === 'interpretacao' && s.usuario_id === 'i2' ? { interp: 3.7 } : {});
  await enviarTodas(env, B, s => s.quesito === 'correcao' && s.danca_id === dancas[1] ? { descontoCorrecao: true } : {});
  await enviar(env, C, C.esperado[0]);

  // O cronômetro só sugere: o TPO entra na classificação porque a coordenação confirma.
  assert.equal((await req(`/api/fase2/tablado/${B.id}/tpo`, 'POST', { decisao: 'confirmar', encerramento, sugerido: 2 }, tokens.coord)).status, 201);
  p = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  const adulta = p.classificacao.find(c => c.categoria === 'adulta'), juvenil = p.classificacao.find(c => c.categoria === 'juvenil');
  assert.equal(adulta.ranking.length, 2); assert.equal(juvenil.ranking.length, 0);
  assert.match(juvenil.aguardando[0].motivo, /1\/30 fichas/);
  assert.ok(adulta.ranking.every(r => r.situacao === 'em_revisao' && r.carater === 'demonstrativo' && r.regRegistrado === false));
  assert.equal(adulta.carater, 'demonstrativo'); assert.match(adulta.aviso, /não oficial/);
  const rb = adulta.ranking.find(r => r.apresentacao_id === B.id), ra = adulta.ranking.find(r => r.apresentacao_id === A.id);
  assert.equal(rb.descontos.tpo, 2); assert.equal(rb.tpoApurado, true); assert.equal(ra.tpoApurado, false);
  // Mesmo resultado que a fase 1 produz pelas próprias rotas (prévia e classificação demonstrativa).
  for (const [m, tpo, r] of [[A, 0, ra], [B, 2, rb]]) {
    const v = (await req('/api/apresentacoes/' + m.id + '/previa', 'POST', { tpo, reg: 0, justificativa: 'conferência' }, tokens.coord)).dados;
    assert.deepEqual(r.resultado, v.resultado);
  }
  const oficial = await req('/api/classificacoes-demo', 'POST', { etapa: 'Final', categoria: 'adulta', apresentacoes: [{ id: A.id, manifesto_hash: A.hash, tpo: 0, reg: 0, justificativa: 'x' }, { id: B.id, manifesto_hash: B.hash, tpo: 2, reg: 0, justificativa: 'x' }] }, tokens.coord);
  assert.equal(oficial.status, 201, JSON.stringify(oficial.dados));
  assert.deepEqual(adulta.ranking.map(r => [r.apresentacao_id, r.posicao, r.resultado.total]), oficial.dados.ranking.map(r => [r.apresentacao_id, r.posicao, r.resultado.total]));

  // Interpretação de A liberada pelo revisor: A tem revisão concluída, mas NÃO fica pronta (P2-F2-01):
  // o cronômetro de A não foi encerrado (TPO pendente) e REG não tem registro na fase 1.
  const rev = tokens['rev-interpretacao'];
  const urlA = '/api/fase2/revisao/' + A.id;
  for (const x of (await req(urlA, 'GET', null, rev)).dados.pendencias) {
    const v = (await req(urlA, 'GET', null, rev)).dados.versao;
    assert.equal((await req(urlA + '/acoes', 'POST', { acao: 'manter', pendencia_id: x.id, texto: 'Conferido', versao: v }, rev)).status, 201);
  }
  assert.equal((await req(urlA + '/liberar', 'POST', { manifesto_hash: A.hash, versao: (await req(urlA, 'GET', null, rev)).dados.versao }, rev)).status, 201);
  p = (await req('/api/fase2/coordenacao', 'GET', null, tokens.coord)).dados;
  const linhaA = p.mapa.find(x => x.apresentacao_id === A.id), linhaB = p.mapa.find(x => x.apresentacao_id === B.id);
  assert.ok(Object.values(linhaA.quesitos).every(q => ['liberado', 'dispensado'].includes(q.estado)));
  assert.equal(linhaA.revisaoConcluida, true);
  assert.equal(linhaA.etapas.tpo.ok, false); assert.equal(linhaA.etapas.reg.ok, false);
  assert.equal(linhaA.apuracaoConcluida, false);
  assert.equal(linhaA.prontaParaHomologar, false, 'TPO pendente e REG sem registro nunca indicam prontidão');
  assert.deepEqual(linhaA.bloqueios, ['cronômetro não encerrado', 'REG sem registro na fase 1 (dependência)']);
  assert.equal(linhaB.etapas.tpo.ok, true); assert.equal(linhaB.revisaoConcluida, false); assert.equal(linhaB.prontaParaHomologar, false);
  assert.equal(p.numeros.revisaoConcluida, 1); assert.equal(p.numeros.prontasParaHomologar, 0);
  assert.equal(p.homologacao.disponivel, false);
  const ad = p.classificacao.find(c => c.categoria === 'adulta').ranking;
  assert.equal(ad.find(r => r.apresentacao_id === A.id).situacao, 'revisada');
  assert.equal(ad.find(r => r.apresentacao_id === B.id).situacao, 'em_revisao');
  assert.ok(ad.every(r => r.situacao !== 'final' && r.carater === 'demonstrativo'));
  assert.ok(p.alertas.some(a => a.tipo === 'aguarda_revisor' && a.apresentacao_id === B.id && a.quesito === 'interpretacao'));
  const ri = p.revisores.find(r => r.quesito === 'interpretacao');
  assert.deepEqual(ri.revisores, ['Revisor interpretacao']); assert.equal(ri.aguardandoLiberacao, 1);
  assert.equal(p.revisores.find(r => r.quesito === 'musica').revisorLigado, false);
  // Coordenação lê a revisão de qualquer quesito; avaliador e revisor não leem o painel geral.
  assert.equal((await req('/api/fase2/coordenacao', 'GET', null, rev)).status, 403);
  assert.equal((await req('/api/fase2/coordenacao', 'GET', null, tokens.i1)).status, 403);
  assert.equal((await req('/api/fase2/coordenacao', 'GET')).status, 401);
});

// Lê eventos text/event-stream de um fetch, com prazo.
function leitor(resposta) {
  const r = resposta.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  return async (prazo = 4000) => {
    const limite = Date.now() + prazo;
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) { const bloco = buf.slice(0, i); buf = buf.slice(i + 2); if (bloco.startsWith(':')) continue; return { evento: bloco.match(/^event: (.+)$/m)?.[1], dados: JSON.parse(bloco.match(/^data: (.+)$/m)[1]) }; }
      const { value, done } = await Promise.race([r.read(), new Promise((_, rej) => setTimeout(() => rej(Error('prazo')), Math.max(1, limite - Date.now())))]);
      if (done) return { fim: true };
      buf += value;
    }
  };
}

test('HTTP ao vivo: envia painel inicial, envia só quando muda, encerra com sessão revogada e limita conexões', async t => {
  const { env, A } = await cenario(t);
  const { req, tokens, db, base } = env;
  const abrir = tk => fetch(base + '/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + tk } });
  assert.equal((await abrir(tokens['rev-interpretacao'])).status, 403);
  const r = await abrir(tokens.coord);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const proximo = leitor(r);
  const e1 = await proximo();
  assert.equal(e1.evento, 'painel'); assert.equal(e1.dados.tablado, null);
  await assert.rejects(proximo(300), /prazo/, 'sem mudança, sem novo evento');
  assert.equal((await req('/api/fase2/tablado/' + A.id, 'POST', { acao: 'iniciar' }, tokens.coord)).status, 201);
  const e2 = await proximo();
  assert.equal(e2.dados.tablado.apresentacao_id, A.id);
  assert.notEqual(e2.dados.versao, e1.dados.versao);

  const extras = [];
  for (let i = 0; i < 3; i++) extras.push(await abrir(tokens.coord));
  assert.ok(extras.every(x => x.status === 200));
  const excedente = await abrir(tokens.coord);
  assert.equal(excedente.status, 429);
  for (const x of extras) await x.body.cancel();

  db.prepare("DELETE FROM sessao WHERE usuario_id='coord'").run();
  let ev;
  do { ev = await proximo(); } while (ev.evento === 'painel');
  assert.equal(ev.evento, 'erro'); assert.equal(ev.dados.status, 401);
  assert.equal((await proximo()).fim, true);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(env.f2.fluxos.size, 0);
});
