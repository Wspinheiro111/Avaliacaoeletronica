// Reauditoria P2-GERAL-14 (parte técnica): inventário de dados pessoais por evento, somente leitura e só contagens.
// Retenção, descarte e anonimização dependem de decisão do Will (lista em docs/W9-FASE3-AUDITORIA-GERAL-CORRECOES.md);
// os gatilhos de imutabilidade continuam: nada é apagado por aqui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inventarioDadosPessoais, CATEGORIAS } from '../scripts/inventario-dados-pessoais.mjs';
import { iniciar, PDF, comIdentidade } from './apoio.js';

test('P2-GERAL-14: inventário de dados pessoais conta o que existe por evento e nunca expõe nome, documento ou arquivo', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício inventário');
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const d0 = a.inscricao.dados.dancarinos[0];
  assert.equal((await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/documentos/cartao_tradicionalista', 'POST', await comIdentidade(env, a.inscricao.id, { referencia: d0.documento, numero_mtg: 'MTG-77', nome: 'c.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, a.token), a.token)).status, 201);
  const inv = inventarioDadosPessoais(env.db);
  const ev = inv.find(x => x.evento_id === 'demo');
  assert.ok(ev, 'evento demo no inventário');
  assert.deepEqual(ev.inscricoes, { aprovada: 1 });
  assert.equal(ev.pessoas_nas_listas.dancarinos, 4); assert.equal(ev.pessoas_nas_listas.musicos, 1);
  const tab = Object.fromEntries(ev.tabelas.map(x => [x.tabela, x]));
  assert.deepEqual(Object.keys(tab), Object.keys(CATEGORIAS));
  assert.equal(tab.f3_documento.linhas, 1); assert.ok(tab.f3_documento.bytes > 0);
  assert.equal(tab.f3_cracha.linhas, 7); assert.ok(tab.f3_historico.linhas >= 4);
  assert.ok(tab.f3_inscricao.desde && tab.f3_inscricao.ate);
  const txt = JSON.stringify(inv);
  for (const proibido of [d0.nome, d0.documento, d0.nascimento, 'MTG-77', PDF.slice(0, 40)]) assert.ok(!txt.includes(proibido), 'não expõe ' + proibido);
  // Só leitura: depois do inventário, nada mudou.
  assert.deepEqual(inventarioDadosPessoais(env.db), inv);
});
