// Auditoria da23173, achado 06: com outra gravação em curso, a fase 2 respondia 500 "Erro interno" em vez de esperar a vez como as
// fases 1 e 3. Aqui a recusa do PostgreSQL (W9_PG_ESCRITOR_OCUPADO, dada ANTES de executar a função) é simulada sobre SQLite;
// a disputa de verdade e o aviso 503 estão em postgres.e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar, novaApresentacao, configRodeio, cronometroVisto } from './apoio.js';

// Recusa as próximas `vezes` tentativas de gravação, como o runtime faz enquanto outra conexão segura o escritor único.
function ocuparEscritor(db) {
  const original = db.exec.bind(db); let restantes = 0, primeira = null;
  db.exec = sql => {
    if (sql === 'BEGIN IMMEDIATE' && restantes > 0) { restantes--; primeira ??= Date.now(); throw Object.assign(new Error('ocupado'), { code: 'W9_PG_ESCRITOR_OCUPADO' }); }
    return original(sql);
  };
  return { ocupar(vezes) { restantes = vezes; primeira = null; }, get primeiraRecusa() { return primeira; }, get restantes() { return restantes; } };
}

test('Achado 06: toda rota de gravação da fase 2 espera a vez do escritor em vez de responder erro interno', async t => {
  const env = await iniciar(t), { req, tokens } = env, escritor = ocuparEscritor(env.db);
  // Corpo recusado pela regra de cada rota: a resposta da regra (4xx) só existe se a função chegou a ser executada depois da espera.
  const rotas = [
    ['PUT', 'configuracao', { versao: 0, config: {} }, 'coord'], ['POST', 'configuracao/duplicar', { versao: 0 }, 'coord'],
    ['POST', 'revisao/inexistente/acoes', {}, 'rev-interpretacao'], ['POST', 'revisao/inexistente/liberar', {}, 'rev-interpretacao'],
    ['POST', 'apresentacoes/inexistente/reabrir', {}, 'coord'], ['POST', 'reaberturas/inexistente/enviar', {}, 'i1'],
    ['POST', 'tablado/inexistente', { acao: 'iniciar' }, 'coord'], ['POST', 'tablado/inexistente/tpo', {}, 'coord'],
  ];
  for (const [metodo, caminho, corpo, quem] of rotas) {
    const livre = await req('/api/fase2/' + caminho, metodo, corpo, tokens[quem]);
    assert.ok(livre.status >= 400 && livre.status < 500, caminho + ': ' + JSON.stringify(livre.dados));
    escritor.ocupar(3);
    const disputado = await req('/api/fase2/' + caminho, metodo, corpo, tokens[quem]);
    assert.equal(escritor.restantes, 0, caminho + ': tentou de novo até conseguir');
    assert.deepEqual([disputado.status, disputado.dados], [livre.status, livre.dados], caminho + ': a mesma resposta de sempre, só um pouco depois');
  }
});

test('Achado 06: a espera do banco não entra no cronômetro (vale a hora em que o pedido chegou) e a gravação sai uma vez só', async t => {
  const env = await iniciar(t), { req, tokens, db } = env, escritor = ocuparEscritor(db);
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo da espera'), tab = b => req('/api/fase2/tablado/' + m.id, 'POST', b, tokens.coord);
  escritor.ocupar(8); // sete intervalos de 25 ms: 175 ms ou mais esperando
  const antes = Date.now(), inicio = await tab({ acao: 'iniciar' });
  assert.equal(inicio.status, 201, JSON.stringify(inicio.dados));
  const em = Date.parse(inicio.dados.em);
  assert.ok(em >= antes && em <= escritor.primeiraRecusa, `início gravado ${em - escritor.primeiraRecusa} ms depois da chegada do pedido`);
  assert.equal(db.prepare('SELECT count(*) n FROM f2_tablado').get().n, 1);
  // Encerrar: a demora do servidor também não conta como demora da pessoa (toqueAposMs e recebidoAposMs na auditoria).
  const visto = await cronometroVisto(env);
  assert.equal((await tab({ acao: 'tocar', ...visto })).status, 202);
  escritor.ocupar(8);
  const fim = await tab({ acao: 'encerrar', ...visto });
  assert.equal(fim.status, 201, JSON.stringify(fim.dados));
  assert.equal(Date.parse(fim.dados.em) - em, visto.tempoMs, 'tempo do toque');
  const aud = JSON.parse(db.prepare("SELECT depois FROM auditoria WHERE acao='f2_tablado_encerrar'").get().depois);
  assert.ok(em + visto.tempoMs + aud.recebidoAposMs <= escritor.primeiraRecusa, 'a demora registrada termina na chegada do pedido');
  assert.equal(db.prepare('SELECT count(*) n FROM f2_tablado').get().n, 2);
});

test('Achado 06: o painel ao vivo lido durante a espera não é reaproveitado depois da gravação', async t => {
  // O painel calculado vale por quase um intervalo para todas as conexões ao vivo; com 60 s, um painel velho apareceria aqui sem dúvida.
  const env = await iniciar(t, { intervaloMs: 60000 }), { req, tokens } = env, escritor = ocuparEscritor(env.db);
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo da espera');
  const painelAoAbrir = async () => {
    const r = await fetch(env.base + '/api/fase2/coordenacao/ao-vivo', { headers: { Authorization: 'Bearer ' + tokens.coord } });
    const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader(); let texto = '';
    while (!texto.includes('\n\n')) texto += (await leitor.read()).value;
    await leitor.cancel();
    return JSON.parse(texto.match(/^event: painel\ndata: (.*)\n\n/)[1]);
  };
  escritor.ocupar(Infinity);
  const gravacao = req('/api/fase2/tablado/' + m.id, 'POST', { acao: 'iniciar' }, tokens.coord);
  while (escritor.primeiraRecusa === null) await new Promise(r => setTimeout(r, 5));
  assert.equal((await painelAoAbrir()).tablado, null, 'durante a espera nada foi gravado');
  escritor.ocupar(0); // a outra gravação terminou
  assert.equal((await gravacao).status, 201);
  assert.equal((await painelAoAbrir()).tablado?.apresentacao_id, m.id, 'depois da gravação, o painel é o novo');
});
