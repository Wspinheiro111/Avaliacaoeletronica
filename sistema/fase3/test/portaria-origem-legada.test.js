// Reauditoria 3 da auditoria geral, P3-GERAL-15: leitura de portaria gravada ANTES do registro da origem (histórico sem
// `origem`, como na 3D original) não pode aparecer como "QR autenticado". Vira 'legado_nao_identificado'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar } from './apoio.js';
import { now } from '../../fase1/src/fase1-db.js';

test('P3-GERAL-15: leitura antiga sem origem registrada aparece como legado_nao_identificado, nunca como QR', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício leitura legada'), P = '/api/fase3/portaria/' + a.inscricao.id;
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const [c0, c1, c2] = (await env.req(P + '/crachas', 'GET', undefined, env.coord)).dados.crachas;
  // Leitura legada: gravada como a versão anterior gravava (leitura + histórico só com código e nome).
  const u = env.db.prepare("SELECT id FROM usuario WHERE perfil='coordenador' LIMIT 1").get().id;
  const em = now();
  env.db.prepare('INSERT INTO f3_portaria_leitura(evento_id,inscricao_id,cracha_numero,usuario_id,em) VALUES(?,?,?,?,?)').run('demo', a.inscricao.id, c0.numero, u, em);
  env.db.prepare('INSERT INTO f3_historico(evento_id,inscricao_id,usuario_id,perfil,acao,detalhe,em) VALUES(?,?,?,?,?,?,?)')
    .run('demo', a.inscricao.id, u, 'coordenador', 'portaria_conferido', JSON.stringify({ codigo: c0.codigo, nome: c0.nome }), em);
  // Uma leitura atual por QR e outra digitada, para comparação.
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: c1.conteudo, identidade: 'confere' }, env.coord)).dados.resultado, 'conferido');
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: String(c2.numero), identidade: 'confere' }, env.coord)).dados.resultado, 'conferido');
  const g = (await env.req(P, 'GET', undefined, env.coord)).dados;
  const origem = n => g.crachas.find(c => c.numero === n).origem;
  assert.equal(origem(c0.numero), 'legado_nao_identificado');
  assert.equal(origem(c1.numero), 'qr');
  assert.equal(origem(c2.numero), 'digitado');
  assert.equal(g.conferidos, 3); assert.equal(g.digitados, 1); assert.equal(g.origem_nao_identificada, 1);
});
