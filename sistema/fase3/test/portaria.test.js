import test from 'node:test';
import assert from 'node:assert/strict';
import { iniciar } from './apoio.js';
import { lerCodigoCracha, codigoCracha } from '../src/portaria.js';

test('Código do crachá: QR "W9-CRACHA:0412.<etiqueta>", QR antigo ou número digitado', () => {
  assert.equal(codigoCracha(7), 'W9-CRACHA:0007');
  const et = 'ab'.repeat(16);
  assert.deepEqual(lerCodigoCracha('W9-CRACHA:0412.' + et), { numero: 412, etiqueta: et });
  assert.deepEqual(lerCodigoCracha('w9-cracha:0412.' + et.toUpperCase()), { numero: 412, etiqueta: et }, 'leitor com maiúsculas trocadas');
  assert.deepEqual(lerCodigoCracha('W9-CRACHA:0412'), { numero: 412, etiqueta: null }); assert.deepEqual(lerCodigoCracha(' 0412 '), { numero: 412, etiqueta: null });
  for (const x of ['', '0', 'W9-CRACHA:', 'abc', '12a', null, 5, 'W9-CRACHA:0412.abc', 'W9-CRACHA:0412.' + 'g'.repeat(32)]) assert.equal(lerCodigoCracha(x), null, String(x));
});

// Reauditoria P3-GERAL-11: ler identifica; confirmar grava. Com o conteúdo do QR impresso (etiqueta) a origem é 'qr'.
const conferir = async (env, P, codigo) => {
  const l = await env.req(P + '/ler', 'POST', { codigo }, env.coord);
  if (l.dados.resultado !== 'identificar') return l;
  return env.req(P + '/confirmar', 'POST', { codigo, identidade: 'confere' }, env.coord);
};

test('Portaria: crachás da lista vigente, leitura, crachá de quem saiu vira divergência, decisão e liberação do grupo', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício A'), b = await env.aprovada('CTG fictício B');
  const ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;

  // Só a organização opera a portaria.
  assert.equal((await env.req('/api/fase3/portaria', 'GET', undefined, a.token)).status, 403);
  assert.equal((await env.req(P, 'GET', undefined, a.token)).status, 403);
  let r = await env.req('/api/fase3/portaria', 'GET', undefined, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.grupos.length, 2); assert.equal(r.dados.semCrachas, 2);
  r = await env.req(P + '/liberar', 'POST', { observacao: null }, env.coord);
  assert.equal(r.status, 409); assert.match(r.dados.erro, /Emita os crachás/);

  // Emissão: patrão, instrutor, 4 dançarinos e 1 músico em cada grupo. Repetir não duplica.
  r = await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, env.coord);
  assert.deepEqual(r.dados, { grupos: 2, emitidos: 14, inativados: 0 });
  r = await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: ia }, env.coord);
  assert.deepEqual(r.dados, { grupos: 1, emitidos: 0, inativados: 0 });
  assert.equal((await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: ia }, a.token)).status, 403);

  // Impressão: a entidade dona e a organização; cada crachá com a matriz do QR do seu código.
  r = await env.req(P + '/crachas', 'GET', undefined, a.token);
  assert.equal(r.status, 200); assert.equal(r.dados.crachas.length, 7);
  assert.deepEqual(r.dados.crachas.map(c => c.funcao), ['patrao', 'instrutor', 'prenda', 'peao', 'prenda', 'peao', 'musico']);
  assert.ok(r.dados.crachas.every(c => Array.isArray(c.qr) && c.qr.length >= 21 && c.qr.length === c.qr[0].length));
  assert.ok(r.dados.crachas.every(c => new RegExp('^' + c.codigo + '\\.[0-9a-f]{32}$').test(c.conteudo)), 'QR leva a etiqueta autenticada');
  const qrDe = new Map(r.dados.crachas.map(c => [c.numero, c.conteudo]));
  assert.equal((await env.req(P + '/crachas', 'GET', undefined, b.token)).status, 404);

  r = await env.req(P, 'GET', undefined, env.coord);
  const g = r.dados, saiCracha = g.crachas.find(c => c.funcao === 'prenda');
  assert.equal(g.total, 7); assert.equal(g.conferidos, 0);

  // Leitura: QR, repetida, código inválido, crachá de outro grupo, crachá inexistente.
  r = await env.req(P + '/ler', 'POST', { codigo: qrDe.get(g.crachas[0].numero) }, env.coord);
  assert.equal(r.dados.resultado, 'identificar'); assert.equal(r.dados.cracha.origem, 'qr'); assert.equal(r.dados.grupo.conferidos, 0, 'ler não confere sozinho');
  r = await env.req(P + '/confirmar', 'POST', { codigo: qrDe.get(g.crachas[0].numero), identidade: 'confere' }, env.coord);
  assert.equal(r.dados.resultado, 'conferido'); assert.equal(r.dados.grupo.conferidos, 1); assert.equal(r.dados.grupo.crachas[0].origem, 'qr');
  r = await env.req(P + '/ler', 'POST', { codigo: String(g.crachas[0].numero) }, env.coord);
  assert.equal(r.dados.resultado, 'ja_conferido'); assert.equal(r.dados.grupo.conferidos, 1);
  assert.equal((await env.req(P + '/ler', 'POST', { codigo: 'xyz' }, env.coord)).status, 400);
  r = await env.req('/api/fase3/portaria/' + b.inscricao.id, 'GET', undefined, env.coord);
  r = await env.req(P + '/ler', 'POST', { codigo: r.dados.crachas[0].codigo }, env.coord);
  assert.equal(r.status, 409); assert.match(r.dados.erro, /outro grupo \(CTG fictício B\)/);
  assert.equal((await env.req(P + '/ler', 'POST', { codigo: '9999' }, env.coord)).status, 404);

  // Substituição aprovada depois da emissão: crachá de quem saiu fica inativo, quem entrou ganha outro.
  const sai = a.inscricao.dados.dancarinos[0].documento;
  r = await env.req('/api/fase3/inscricoes/' + ia + '/substituicoes', 'POST',
    { sai, entra: { nome: 'Substituta fictícia', par: 'prenda', nascimento: '1999-01-01', documento: 'SUB-777' }, motivo: 'Lesão (fictício)', anexos: [] }, a.token);
  r = await env.req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, env.coord);
  assert.equal(r.status, 200);
  r = await env.req(P, 'GET', undefined, env.coord);
  assert.equal(r.dados.total, 7); assert.equal(r.dados.substituicoes, 1);
  assert.ok(r.dados.crachas.some(c => c.nome === 'Substituta fictícia'));
  assert.deepEqual(r.dados.inativos.map(c => c.numero), [saiCracha.numero]);
  assert.match(r.dados.inativos[0].motivo_inativacao, /substituição 1/);

  // Quem saiu tenta entrar: divergência aberta (uma só, mesmo lendo de novo).
  r = await env.req(P + '/ler', 'POST', { codigo: qrDe.get(saiCracha.numero) }, env.coord);
  assert.equal(r.dados.resultado, 'divergencia'); assert.match(r.dados.grupo.divergencias[0].detalhe, /Não consta na lista/);
  r = await env.req(P + '/ler', 'POST', { codigo: saiCracha.codigo }, env.coord);
  assert.equal(r.dados.grupo.divergencias.length, 1); assert.equal(r.dados.grupo.abertas, 1);
  const d1 = r.dados.grupo.divergencias[0];

  // Divergência aberta impede liberar o grupo. Liberar com justificativa exige texto; impedir é imutável.
  assert.equal((await env.req(P + '/liberar', 'POST', { observacao: 'tudo certo' }, env.coord)).status, 409);
  assert.equal((await env.req(P + '/divergencias/' + d1.id + '/decidir', 'POST', { acao: 'liberar', justificativa: null }, env.coord)).status, 400);
  r = await env.req(P + '/divergencias/' + d1.id + '/decidir', 'POST', { acao: 'impedir', justificativa: null }, env.coord);
  assert.equal(r.status, 200); assert.equal(r.dados.divergencias[0].situacao, 'impedida');
  assert.equal((await env.req(P + '/divergencias/' + d1.id + '/decidir', 'POST', { acao: 'liberar', justificativa: 'mudou de ideia' }, env.coord)).status, 409);
  assert.throws(() => env.db.prepare("UPDATE f3_portaria_divergencia SET situacao='liberada', justificativa='x' WHERE id=?").run(d1.id), /imutável/);

  // Divergência registrada à mão (pessoa sem crachá) e liberada com justificativa.
  r = await env.req(P + '/divergencia', 'POST', { nome: 'Gaiteiro reserva fictício', detalhe: 'Sem crachá: músico reserva indicado pelo instrutor' }, env.coord);
  assert.equal(r.status, 201);
  const d2 = r.dados.divergencias.find(d => d.situacao === 'aberta');
  r = await env.req(P + '/divergencias/' + d2.id + '/decidir', 'POST', { acao: 'liberar', justificativa: 'Confirmado com a coordenação' }, env.coord);
  assert.equal(r.dados.abertas, 0);

  // Ainda faltam crachás conferidos: liberar exige observação. Com observação, libera uma vez e fecha a portaria do grupo.
  r = await env.req(P + '/liberar', 'POST', { observacao: null }, env.coord);
  assert.equal(r.status, 422); assert.match(r.dados.erro, /sem conferência/);
  const restantes = (await env.req(P, 'GET', undefined, env.coord)).dados.crachas.slice(1, 6);
  for (const c of restantes) assert.equal((await conferir(env, P, c.funcao === 'instrutor' ? String(c.numero) : (qrDe.get(c.numero) ?? String(c.numero)))).dados.resultado, 'conferido');
  r = await env.req(P + '/liberar', 'POST', { observacao: 'Músico chega direto ao tablado' }, env.coord);
  assert.equal(r.status, 200);
  assert.equal(r.dados.liberacao.resumo.conferidos, 6); assert.equal(r.dados.liberacao.resumo.ausentes.length, 1);
  assert.deepEqual(r.dados.liberacao.resumo.digitados, ['Instrutor fictício'], 'conferência por número digitado fica no resumo');
  assert.deepEqual(r.dados.liberacao.resumo.impedidas, [saiCracha.nome]);
  assert.equal((await env.req(P + '/liberar', 'POST', { observacao: 'de novo' }, env.coord)).status, 409);
  assert.equal((await env.req(P + '/ler', 'POST', { codigo: r.dados.crachas[6].codigo }, env.coord)).status, 409);
  assert.throws(() => env.db.prepare('DELETE FROM f3_portaria_liberacao').run(), /imutável/);
  assert.throws(() => env.db.prepare('DELETE FROM f3_portaria_leitura').run(), /inclusão/);

  r = await env.req('/api/fase3/portaria', 'GET', undefined, env.coord);
  assert.equal(r.dados.liberados, 1);
  r = await env.req('/api/fase3/inscricoes/' + ia + '/historico', 'GET', undefined, env.coord);
  for (const acao of ['crachas_atualizados', 'portaria_conferido', 'portaria_divergencia', 'portaria_divergencia_impedida', 'portaria_divergencia_liberada', 'portaria_grupo_liberado'])
    assert.ok(r.dados.some(h => h.acao === acao), acao);
});

test('P3-GERAL-11: QR com etiqueta adulterada é recusado; confirmação exige "confere"; digitado fica registrado; sem segredo não sobe', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício QR'), P = '/api/fase3/portaria/' + a.inscricao.id;
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  const imp = (await env.req(P + '/crachas', 'GET', undefined, env.coord)).dados.crachas;
  const [c0, c1] = imp, adulterado = c0.conteudo.slice(0, -1) + (c0.conteudo.endsWith('0') ? '1' : '0');
  let r = await env.req(P + '/ler', 'POST', { codigo: adulterado }, env.coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CRACHA_QR');
  // Etiqueta de OUTRO crachá colada no número deste: recusada.
  r = await env.req(P + '/ler', 'POST', { codigo: c0.codigo + '.' + c1.conteudo.split('.')[1] }, env.coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CRACHA_QR');
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: c0.conteudo }, env.coord)).status, 400);
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: c0.conteudo, identidade: 'sim' }, env.coord)).status, 400);
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: adulterado, identidade: 'confere' }, env.coord)).status, 409);
  assert.equal((await env.req(P, 'GET', undefined, env.coord)).dados.conferidos, 0, 'nada gravado');
  r = await env.req(P + '/ler', 'POST', { codigo: String(c1.numero) }, env.coord);
  assert.equal(r.dados.resultado, 'identificar'); assert.equal(r.dados.cracha.origem, 'digitado');
  r = await env.req(P + '/confirmar', 'POST', { codigo: String(c1.numero), identidade: 'confere' }, env.coord);
  assert.equal(r.dados.resultado, 'conferido'); assert.equal(r.dados.grupo.digitados, 1);
  const h = (await env.req('/api/fase3/inscricoes/' + a.inscricao.id + '/historico', 'GET', undefined, env.coord)).dados.filter(x => x.acao === 'portaria_conferido');
  assert.deepEqual(h.map(x => [x.detalhe.origem, x.detalhe.identidade]), [['digitado', 'confere']]);
  const { criarManipuladorFase3 } = await import('../src/rotas.js');
  assert.throws(() => criarManipuladorFase3({ db: env.db, segredo: undefined }), e => e.code === 'W9_FASE3_SEGREDO');
});
