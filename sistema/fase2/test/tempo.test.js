// Achado 01 da auditoria da23173: 25 minutos para as cinco danças do art. 25, parágrafo único, e TPO só como sugestão
// ("o sistema nunca deve retirar pontos, apenas sugerir", Will, 22/12/2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dancasDoAno } from '../../../src/dancas.js';
import { DANCAS_TEMPO_ESPECIAL, limiteDaApresentacao, tempoEspecialMinutos } from '../src/tempo.js';
import { validarConfiguracao, derivados } from '../src/rodeio.js';
import { iniciar, criarBanco, novaApresentacao, enviarTodas, configRodeio, catalogoEnart, dancou } from './apoio.js';

const COMUNS = ['Balaio', 'Chimarrita', 'Rilo'], ESPECIAL = ['Balaio', 'Chimarrita', 'Pau de Fitas'];

test('As danças de tempo maior são as mesmas da demonstração da raiz, em todos os anos do ciclo', () => {
  const raiz = new Set([2025, 2026, 2027, 2028].flatMap(a => dancasDoAno(a)).filter(d => d.limiteMin === 25).map(d => d.nome));
  assert.deepEqual([...DANCAS_TEMPO_ESPECIAL].sort(), [...raiz].sort());
});

test('Limite por apresentação: 25 com qualquer das cinco danças, 20 sem elas, e grafias equivalentes', () => {
  const config = { regras: { tempoMinutos: 20 } }, limite = (...nomes) => limiteDaApresentacao(config, nomes.map(nome => ({ nome })));
  assert.deepEqual(limite(...COMUNS), { minutos: 20, dancasEspeciais: [] });
  for (const d of DANCAS_TEMPO_ESPECIAL) assert.deepEqual(limite('Balaio', d, 'Rilo'), { minutos: 25, dancasEspeciais: [d] }, d);
  for (const d of ['Pau-de-Fitas', 'PAU DE FITAS', ' meia  canha', 'Anú', 'Valsa da mao trocada']) assert.equal(limite(d).minutos, 25, d);
  for (const d of ['Tatu', 'Pau de Fita', 'Anu Velho', 'Chimarrita Balão', '']) assert.equal(limite(d).minutos, 20, d);
  assert.deepEqual(limiteDaApresentacao(null, [{ nome: 'Anu' }]), { minutos: null, dancasEspeciais: [] });
  // Configuração antiga não tem o campo: 25 pelo regulamento, nunca abaixo do tempo comum do evento.
  assert.equal(tempoEspecialMinutos({ tempoMinutos: 15 }), 25);
  assert.equal(tempoEspecialMinutos({ tempoMinutos: 30 }), 30);
  assert.equal(tempoEspecialMinutos({ tempoMinutos: 20, tempoEspecialMinutos: 22 }), 22);
});

test('Tela 16: o tempo maior é opcional, validado, e a configuração antiga continua com a mesma forma canônica', () => {
  const c = configRodeio(), com = v => ({ ...c, regras: { ...c.regras, tempoEspecialMinutos: v } });
  assert.equal('tempoEspecialMinutos' in validarConfiguracao(c).regras, false, 'sem o campo o conteúdo (e o hash) não muda');
  assert.equal(validarConfiguracao(com(25)).regras.tempoEspecialMinutos, 25);
  for (const v of [19, 61, 22.5, '25', null]) assert.throws(() => validarConfiguracao(com(v)), e => e.status === 400, String(v));
  assert.deepEqual(derivados(c).descontoTempo, { porMinutoOuFracao: 1, limiteMinutos: 20, limiteEspecialMinutos: 25, dancasEspeciais: [...DANCAS_TEMPO_ESPECIAL], aplicacao: 'sugestao', fonte: 'calculo.descontoTempo (fase 1)' });
});

async function cenario(t) {
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas: catalogoEnart }), intervaloMs: 20 });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const painel = async () => (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados;
  return { env, painel,
    linha: async m => (await painel()).mapa.find(x => x.apresentacao_id === m.id),
    posicao: async m => (await painel()).classificacao.flatMap(c => c.ranking).find(x => x.apresentacao_id === m.id),
    decidir: (m, b, tk = env.tokens.coord) => env.req(`/api/fase2/tablado/${m.id}/tpo`, 'POST', b, tk),
    previa: async (m, tpo) => (await env.req(`/api/apresentacoes/${m.id}/previa`, 'POST', { tpo, reg: 0, justificativa: 'conferência' }, env.tokens.coord)).dados.resultado };
}

test('22 minutos com Pau de Fitas não geram TPO; sem dança de tempo maior geram a sugestão de 2', async t => {
  const { env, painel, linha } = await cenario(t);
  const A = await novaApresentacao(env, 'Com Pau de Fitas', { dancas: ESPECIAL }), B = await novaApresentacao(env, 'Sem', { dancas: COMUNS });
  dancou(env.db, A, 22 * 60); dancou(env.db, B, 22 * 60);
  const a = await linha(A), b = await linha(B);
  assert.equal(a.tablado.limiteSegundos, 1500); assert.deepEqual(a.tablado.dancasEspeciais, ['Pau de Fitas']);
  assert.equal(a.tablado.tpoSugerido, 0); assert.equal(a.tablado.tpo.estado, 'sem_excesso'); assert.equal(a.etapas.tpo.ok, true);
  assert.equal(b.tablado.limiteSegundos, 1200); assert.equal(b.tablado.tpoSugerido, 2); assert.equal(b.tablado.tpo.estado, 'pendente');
  const p = await painel();
  assert.equal(p.configuracao.tempoEspecialMinutos, 25);
  assert.deepEqual(p.alertas.filter(x => x.tipo === 'tpo').map(x => x.apresentacao_id), [B.id]);
});

test('O TPO sugerido não desconta nada até a coordenação confirmar; afastar e rever exigem motivo e ficam registrados', async t => {
  const { env, linha, posicao, decidir, previa } = await cenario(t);
  const m = await novaApresentacao(env, 'CTG Sugestão', { dancas: COMUNS });
  await enviarTodas(env, m);
  const encerramento = dancou(env.db, m, 1265), cheia = await previa(m, 0), descontada = await previa(m, 2);
  assert.equal(Math.round((cheia.total - descontada.total) * 1000), 2000);

  let r = await posicao(m);
  assert.deepEqual(r.resultado, cheia, 'sem decisão nenhum ponto sai'); assert.equal(r.descontos.tpo, 0);
  assert.equal(r.tpoApurado, false); assert.equal(r.tpoSituacao, 'pendente'); assert.equal(r.tpoSugerido, 2);
  assert.ok((await linha(m)).bloqueios.includes('TPO sugerido aguarda decisão da coordenação'));

  const pedido = { decisao: 'confirmar', encerramento, sugerido: 2 };
  for (const tk of ['a1', 'rev-interpretacao']) assert.equal((await decidir(m, pedido, env.tokens[tk])).status, 403, tk);
  assert.equal((await decidir(m, pedido, null)).status, 401);
  assert.equal((await decidir({ id: 'inexistente' }, pedido)).status, 404);
  for (const b of [{}, { ...pedido, decisao: 'aplicar' }, { ...pedido, justificativa: 3 }, { ...pedido, justificativa: 'x'.repeat(1001) }]) assert.equal((await decidir(m, b)).status, 400, JSON.stringify(b)?.slice(0, 60));
  for (const b of [{ ...pedido, sugerido: 1 }, { ...pedido, sugerido: undefined }, { ...pedido, encerramento: 'outro' }, { ...pedido, anterior: 'x' }]) {
    const x = await decidir(m, b); assert.equal(x.status, 409); assert.equal(x.dados.codigo, 'W9_FASE2_TPO_DESATUALIZADO');
  }
  assert.equal((await decidir(m, { ...pedido, decisao: 'afastar', justificativa: '  ' })).status, 400, 'afastar exige motivo');
  assert.equal(env.db.prepare('SELECT count(*) n FROM f2_tpo_decisao').get().n, 0, 'recusas não gravam');

  const c = await decidir(m, pedido);
  assert.equal(c.status, 201, JSON.stringify(c.dados)); assert.equal(c.dados.aplicado, 2);
  r = await posicao(m);
  assert.deepEqual(r.resultado, descontada); assert.equal(r.descontos.tpo, 2); assert.equal(r.tpoSituacao, 'confirmado'); assert.equal(r.tpoApurado, true);
  const l = await linha(m);
  assert.equal(l.tablado.tpo.id, c.dados.id); assert.equal(typeof l.tablado.tpo.por, 'string'); assert.equal(l.etapas.tpo.ok, true);

  assert.equal((await decidir(m, { ...pedido, anterior: c.dados.id })).status, 409, 'mesma decisão não se repete');
  assert.equal((await decidir(m, { ...pedido, decisao: 'afastar', justificativa: 'sem ver a decisão anterior' })).status, 409, 'outra pessoa já decidiu: precisa ver antes');
  const f = await decidir(m, { ...pedido, decisao: 'afastar', anterior: c.dados.id, justificativa: 'Falha no som parou o grupo por 2 min' });
  assert.equal(f.status, 201, JSON.stringify(f.dados));
  r = await posicao(m);
  assert.deepEqual(r.resultado, cheia); assert.equal(r.tpoSituacao, 'afastado');
  assert.equal((await decidir(m, { ...pedido, anterior: f.dados.id })).status, 400, 'rever exige motivo também ao confirmar');
  assert.equal((await decidir(m, { ...pedido, anterior: f.dados.id, justificativa: 'Vídeo mostra que o som não parou' })).status, 201);
  assert.equal((await posicao(m)).descontos.tpo, 2);

  const trilha = env.db.prepare("SELECT usuario_id, alvo, antes, depois FROM auditoria WHERE acao='f2_tpo_decidir' ORDER BY rowid").all();
  assert.equal(trilha.length, 3); assert.ok(trilha.every(x => x.usuario_id === 'coord' && x.alvo === m.id));
  assert.equal(trilha[0].antes, null); assert.equal(JSON.parse(trilha[1].antes).id, c.dados.id);
  assert.deepEqual(trilha.map(x => JSON.parse(x.depois).decisao), ['confirmar', 'afastar', 'confirmar']);
});

test('Não há TPO a decidir com cronômetro aberto, apresentação no tempo ou evento sem configuração; acima de 100 não se confirma', async t => {
  const { env, decidir } = await cenario(t);
  const A = await novaApresentacao(env, 'No tempo', { dancas: COMUNS }), B = await novaApresentacao(env, 'Esquecido', { dancas: COMUNS }), C = await novaApresentacao(env, 'Aberto', { dancas: COMUNS });
  const ea = dancou(env.db, A, 1200), eb = dancou(env.db, B, 125 * 60);
  assert.match((await decidir(A, { decisao: 'confirmar', encerramento: ea, sugerido: 0 })).dados.erro, /dentro do tempo/);
  const r = await decidir(B, { decisao: 'confirmar', encerramento: eb, sugerido: 105 });
  assert.equal(r.status, 409); assert.match(r.dados.erro, /acima de 100/);
  assert.equal((await decidir(B, { decisao: 'afastar', encerramento: eb, sugerido: 105, justificativa: 'Cronômetro esquecido ligado' })).status, 201);
  assert.match((await decidir(C, { decisao: 'confirmar', encerramento: 'x', sugerido: 1 })).dados.erro, /não encerrado/);
});

test('Banco: a decisão é imutável, só da coordenação, só do encerramento vigente e só com o valor da regra', async t => {
  const { env } = await cenario(t);
  const { db } = env;
  const m = await novaApresentacao(env, 'Regras do banco', { dancas: COMUNS }), outra = await novaApresentacao(env, 'Outra', { dancas: COMUNS });
  const enc = dancou(db, m, 1265), encOutra = dancou(db, outra, 1265);
  const ins = (o = {}) => { const v = { id: 'd' + Math.random(), ap: m.id, enc, decisao: 'confirmar', segundos: 1265, limite: 20, sugerido: 2, just: null, usuario: 'coord', ...o };
    db.prepare('INSERT INTO f2_tpo_decisao(id,evento_id,apresentacao_id,encerramento_id,decisao,segundos,limite_minutos,sugerido,justificativa,usuario_id,em) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(v.id, 'demo', v.ap, v.enc, v.decisao, v.segundos, v.limite, v.sugerido, v.just, v.usuario, 'x'); };
  assert.throws(() => ins({ usuario: 'a1' }), /exige coordenação/);
  assert.throws(() => ins({ enc: encOutra }), /encerramento vigente/);
  assert.throws(() => ins({ enc: db.prepare("SELECT id FROM f2_tablado WHERE apresentacao_id=? AND acao='iniciar'").get(m.id).id }), /encerramento vigente/);
  for (const o of [{ sugerido: 3 }, { sugerido: 1 }, { segundos: 1200, sugerido: 1 }, { decisao: 'afastar' }, { decisao: 'aplicar' }, { limite: 4 }]) assert.throws(() => ins(o), /CHECK/, JSON.stringify(o));
  for (const [segundos, limite, sugerido] of [[1201, 20, 1], [1260, 20, 1], [1261, 20, 2], [1501, 25, 1]]) assert.doesNotThrow(() => ins({ segundos, limite, sugerido }), String(segundos));
  assert.throws(() => db.prepare("UPDATE f2_tpo_decisao SET decisao='afastar'").run(), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM f2_tpo_decisao').run(), /imutável/);
  db.prepare("INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,justificativa,usuario_id,em) VALUES('c1','demo',?,1,'cancelar','m','coord','x')").run(m.id);
  assert.throws(() => ins(), /encerramento vigente/, 'ciclo cancelado não recebe decisão');
});
