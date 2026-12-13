// Reauditoria P2-GERAL-09, rodada 3 (decisão do Will em 13/12: "1 sim"): desfazer, trocar e reiniciar exigem um segundo
// responsável (outro coordenador do mesmo evento, login e PIN conferidos no servidor) e justificativa; sem limite fixo de
// reinícios; sortear e publicar seguem com o coordenador; ordem publicada travada. O retrato publicado traz a sequência
// completa da cerimônia, inclusive os sorteios descartados, e a cerimônia pode ser refeita a partir das sementes reveladas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../../fase1/src/fase1-db.js';
import { indiceSorteado } from '../src/sorteio.js';
import { iniciar, SEGUNDO, PIN_COORD } from './apoio.js';

const CODIGO = 'W9_FASE3_SEGUNDO_RESPONSAVEL';

async function preparar(t) {
  const env = await iniciar(t); await env.abrir();
  const ents = [];
  for (const n of ['A', 'B', 'C']) ents.push(await env.aprovada('CTG fictício dupla ' + n, n === 'A' ? '1ª RT' : '2ª RT'));
  const post = (o, sub, corpo = {}, token = env.coord) => env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, ...corpo }, token);
  const ok = async (o, sub, corpo) => { const r = await post(o, sub, corpo); assert.equal(r.status, 200, sub + ': ' + JSON.stringify(r.dados)); return r.dados; };
  const o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  return { env, post, ok, o, ents };
}

test('P2-GERAL-09: desfazer, trocar e reiniciar sem segundo responsável, consigo mesmo ou com PIN errado são recusados e nada muda', async t => {
  const { env, post, ok, o: o0, ents } = await preparar(t);
  let o = await ok(o0, 'sortear'); o = await ok(o, 'sortear');
  const antes = o.versao;
  for (const [sub, extra] of [['desfazer', {}], ['trocar', { a: 1, b: 2 }], ['reiniciar', {}]]) {
    const motivo = { motivo: 'Justificativa fictícia de teste', ...extra };
    let r = await post(o, sub, motivo); assert.equal(r.status, 400, sub + ' sem segundo'); assert.equal(r.dados.codigo, CODIGO);
    r = await post(o, sub, { ...motivo, segundo: { login: 'coord', pin: PIN_COORD } }); assert.equal(r.status, 400, sub + ' consigo mesmo'); assert.equal(r.dados.codigo, CODIGO);
    r = await post(o, sub, { ...motivo, segundo: { login: SEGUNDO.login, pin: '000000' } }); assert.equal(r.status, 422, sub + ' PIN errado'); assert.equal(r.dados.codigo, CODIGO);
    r = await post(o, sub, { ...motivo, segundo: { login: ents[0].conta, pin: '000000' } }); assert.equal(r.status, 422, sub + ' conta que não é coordenador');
    r = await post(o, sub, { ...motivo, segundo: { login: 'nao-existe', pin: '000000' } }); assert.equal(r.status, 422, sub + ' login inexistente');
  }
  const d = (await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord)).dados;
  assert.equal(d.versao, antes, 'nenhuma recusa mexeu na ordem');
  assert.equal(d.posicoes.length, 2);
  assert.ok(!d.registro.some(x => ['desfazer', 'trocar', 'reiniciar'].includes(x.acao)), 'nada registrado como desfeito, trocado ou reiniciado');
  // A justificativa continua obrigatória mesmo com o segundo responsável correto.
  assert.equal((await post(o, 'desfazer', { motivo: '', segundo: SEGUNDO })).status, 400);
});

test('P2-GERAL-09: o PIN do segundo responsável tem limite de 5 tentativas em 10 minutos, contado mesmo quando a ação é recusada', async t => {
  const { env, post, ok, o: o0 } = await preparar(t);
  let o = await ok(o0, 'sortear');
  const errado = { motivo: 'Justificativa fictícia', segundo: { login: SEGUNDO.login, pin: '999990' } };
  for (let i = 0; i < 5; i++) assert.equal((await post(o, 'desfazer', errado)).status, 422, 'tentativa ' + (i + 1));
  const bloqueado = await post(o, 'desfazer', { motivo: 'Justificativa fictícia', segundo: SEGUNDO });
  assert.equal(bloqueado.status, 429, 'a sexta tentativa, mesmo com o PIN certo, espera 10 minutos');
  assert.equal(bloqueado.dados.codigo, CODIGO);
  env.relogio.agora += 600001;
  o = await ok(o, 'desfazer', { motivo: 'Justificativa depois da espera', segundo: SEGUNDO });
  assert.equal(o.posicoes.length, 0);
});

test('P2-GERAL-09: com segundo responsável a ação vale e a ata registra quem autorizou; sortear, publicar e importar não exigem segundo', async t => {
  const { env, ok, o: o0 } = await preparar(t);
  let o = await ok(o0, 'sortear'); o = await ok(o, 'sortear');
  o = await ok(o, 'desfazer', { motivo: 'Clique duplo (teste)', segundo: SEGUNDO });
  o = await ok(o, 'sortear'); o = await ok(o, 'sortear');
  o = await ok(o, 'trocar', { a: 1, b: 2, motivo: 'Combinado antes (teste)', segundo: SEGUNDO });
  o = await ok(o, 'reiniciar', { motivo: 'Telão apagou (teste)', segundo: SEGUNDO });
  o = await ok(o, 'reiniciar', { motivo: 'Sem limite fixo de reinícios (teste)', segundo: SEGUNDO });
  for (let i = 0; i < 3; i++) o = await ok(o, 'sortear');
  for (const x of o.registro.filter(x => ['desfazer', 'trocar', 'reiniciar'].includes(x.acao))) {
    assert.equal(x.detalhe.segundo?.nome, 'Segunda coordenadora fictícia', x.acao + ': segundo responsável na ata');
    assert.notEqual(x.detalhe.segundo.usuario_id, x.usuario_id ?? null);
    assert.ok(!JSON.stringify(x.detalhe).includes(SEGUNDO.pin), 'o PIN nunca vai para a ata');
  }
  o = await ok(o, 'publicar');
  assert.equal(o.situacao, 'publicada');
  // A importação do MTG (ENART) continua sem segundo responsável.
  const imp = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'juvenil', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord));
  if (imp.status === 201) assert.notEqual((await env.req('/api/fase3/ordens/' + imp.dados.id + '/importar', 'POST', { versao: imp.dados.versao, texto: '' }, env.coord)).dados?.codigo, CODIGO);
});

test('P2-GERAL-09: o retrato publicado traz a sequência completa (sorteios descartados incluídos) e a cerimônia é refeita a partir das sementes', async t => {
  const { env, ok, o: o0 } = await preparar(t);
  let o = await ok(o0, 'sortear'); o = await ok(o, 'sortear');
  o = await ok(o, 'reiniciar', { motivo: 'Reinício 1 (teste)', segundo: SEGUNDO });
  o = await ok(o, 'sortear');
  o = await ok(o, 'desfazer', { motivo: 'Desfazer (teste)', segundo: SEGUNDO });
  for (let i = 0; i < 3; i++) o = await ok(o, 'sortear');
  o = await ok(o, 'publicar');
  const pub = env.db.prepare('SELECT publicado, hash_publicado, semente FROM f3_ordem WHERE id=?').all(o.id)[0];
  assert.equal(digest(pub.publicado), pub.hash_publicado, 'a sequência está dentro do resumo SHA-256');
  const retrato = JSON.parse(pub.publicado);
  const sorteios = retrato.cerimonia.filter(x => x.acao === 'sortear');
  assert.deepEqual(retrato.cerimonia.map(x => x.acao), ['abrir', 'sortear', 'sortear', 'reiniciar', 'sortear', 'desfazer', 'sortear', 'sortear', 'sortear']);
  assert.deepEqual(sorteios.map(x => x.vigente), [false, false, false, true, true, true], 'descartados marcados (antes do reinício e o desfeito)');
  assert.ok(retrato.cerimonia.filter(x => ['desfazer', 'trocar', 'reiniciar'].includes(x.acao)).every(x => x.segundo?.usuario_id && x.motivo), 'segundo responsável e motivo de cada desfazer/reinício');
  assert.ok(retrato.rodadas.every(x => x.segundo_usuario_id), 'rodadas com o segundo responsável');
  // Refazer: cada sorteio usa a semente da sua rodada (a anterior foi revelada no reinício; a última, na publicação).
  let rodada = 0; const sementes = [...retrato.cerimonia.filter(x => x.acao === 'reiniciar').map(x => x.sementeAnterior), pub.semente];
  for (const x of retrato.cerimonia) {
    if (x.acao === 'reiniciar') { rodada++; continue; }
    if (x.acao !== 'sortear') continue;
    const tam = Array.isArray(x.candidatos) ? x.candidatos.length : x.candidatos;
    assert.equal(indiceSorteado(sementes[rodada], o.id, x.n, tam), x.indice, 'sorteio n ' + x.n + ' refeito');
    if (Array.isArray(x.candidatos)) assert.equal(x.candidatos[x.indice], x.inscricao_id);
  }
  // Publicada: travada, inclusive para quem traz o segundo responsável.
  for (const sub of ['desfazer', 'trocar', 'reiniciar']) {
    const r = await env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, motivo: 'depois de publicar', a: 1, b: 2, segundo: SEGUNDO }, env.coord);
    assert.equal(r.status, 409, sub);
  }
});
