// D3 — reabertura de ficha devolvida: só a coordenação reabre, com motivo e fundamento; a versão anterior fica preservada e
// invalidada; o avaliador reassina; a nota só entra no cálculo depois da reassinatura; tudo é append-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import http from 'node:http';
import { vincularChave } from '../../fase1/src/vincular-chave.js';
import { hashChave } from '../../fase1/src/assinatura-individual.js';
import { TIPOS_FASE2 } from '../../fase1/src/sync-outbox.js';
import { criarVerificadorEfetivo } from '../src/reabertura.js';
import { chaveRegistro, sha256 } from '../../fase1/src/seguranca-registros.js';
import { iniciar, novaApresentacao, enviarTodas, dados, SEGREDO, configRodeio, criarBanco, catalogo } from './apoio.js';

const intervalo = () => new Promise(r => setTimeout(r, 15));
const rid = () => randomBytes(16).toString('hex');
const chaves = () => { const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }); const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64'); return { spki, fingerprint: hashChave(spki), privateKey }; };

async function cenario(t) {
  const env = await iniciar(t);
  const { req, tokens } = env;
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo D3');
  await enviarTodas(env, m);
  const alvo = m.esperado.find(s => s.quesito === 'interpretacao' && s.usuario_id === 'i1' && s.danca_id === m.dancas[0].id);
  const painel = async () => (await req(`/api/fase2/revisao/${m.id}?quesito=interpretacao`, 'GET', null, tokens['rev-interpretacao'])).dados;
  const devolver = async (texto = 'Item 4 sem descritivo: rever no vídeo') => req(`/api/fase2/revisao/${m.id}/acoes`, 'POST', { quesito: 'interpretacao', acao: 'devolver', escala_id: alvo.id, texto, versao: (await painel()).versao }, tokens['rev-interpretacao']);
  const reabrir = (corpo, token = tokens.coord) => req(`/api/fase2/apresentacoes/${m.id}/reabrir`, 'POST', corpo, token);
  const previa = async () => (await req(`/api/apresentacoes/${m.id}/previa`, 'POST', { tpo: 0, reg: 0, justificativa: 'teste D3' }, tokens.coord));
  const enviarNova = (reabertura, corpo, token = tokens.i1) => req(`/api/fase2/reaberturas/${reabertura}/enviar`, 'POST', corpo, token);
  const corpoNovo = (o = {}) => ({ versao: 1, dados: dados('interpretacao', { interp: 3.4 }), manifesto_hash: m.hash, requisicao: rid(), ...o });
  return { env, m, alvo, painel, devolver, reabrir, previa, enviarNova, corpoNovo };
}
const corpoClassificacao = m => ({ etapa: 'Final', categoria: 'adulta', apresentacoes: [{ id: m.id, manifesto_hash: m.hash, tpo: 0, reg: 0, justificativa: 'teste D3' }] });
const valido = { fundamento: 'equivoco_verificado_em_video', motivo: 'Vídeo oficial mostra que o item 4 foi lançado no quesito errado' };

test('D3: fluxo completo — devolver, reabrir (coordenação), reassinar (avaliador) e só então a nota entra no cálculo', async t => {
  const { env, m, alvo, painel, devolver, reabrir, previa, enviarNova, corpoNovo } = await cenario(t);
  const { req, tokens, db } = env;
  const antes = (await previa()).dados;
  assert.equal(antes.completa, true);
  const planilhaAntes = db.prepare('SELECT * FROM planilha WHERE escala_id=?').get(alvo.id);
  const registroAntes = db.prepare('SELECT * FROM registro_enviado WHERE escala_id=?').get(alvo.id);

  // Sem devolução registrada pelo revisor não há o que reabrir.
  assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 409);
  assert.equal((await devolver()).status, 201);
  assert.equal((await painel()).estado, 'devolvido');

  const r = await reabrir({ escala_id: alvo.id, ...valido });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.ciclo, 1); assert.equal(r.dados.versao_anterior, 1);
  const reab = r.dados.id;

  // Enquanto não houver reassinatura: a nota anterior NÃO entra em prévia, painel nem liberação.
  const pendente = (await previa()).dados;
  assert.equal(pendente.completa, false); assert.equal(pendente.resultado, null);
  assert.deepEqual(pendente.pendencias.map(p => [p.id, p.estado]), [[alvo.id, 'reaberta']]);
  const ppendente = await painel();
  assert.equal(ppendente.estado, 'avaliando');
  assert.equal(ppendente.unidades.flatMap(u => u.fichas).find(f => f.escala_id === alvo.id).estado, 'reaberta');
  assert.equal((await req(`/api/fase2/revisao/${m.id}/liberar`, 'POST', { quesito: 'interpretacao', manifesto_hash: m.hash, versao: ppendente.versao }, tokens['rev-interpretacao'])).status, 409);
  assert.equal((await req(`/api/planilhas/${alvo.id}/comprovante`, 'GET', null, tokens.i1)).status, 409, 'comprovante da versão anterior invalidado');
  // Classificação com corpo válido (etapa, categoria e a lista de apresentações): incompleta, sem ranking, com a ficha reaberta como pendência.
  const classifPendente = await req('/api/classificacoes-demo', 'POST', corpoClassificacao(m), tokens.coord);
  assert.equal(classifPendente.status, 200, JSON.stringify(classifPendente.dados));
  assert.equal(classifPendente.dados.estado, 'incompleta'); assert.equal(classifPendente.dados.ranking, null);
  assert.deepEqual(classifPendente.dados.pendencias.flatMap(p => p.pendencias.map(x => [x.id, x.estado])), [[alvo.id, 'reaberta']]);
  // O revisor não pode retirar a devolução de uma ficha já reaberta.
  assert.equal((await req(`/api/fase2/revisao/${m.id}/acoes`, 'POST', { quesito: 'interpretacao', acao: 'retirar_devolucao', escala_id: alvo.id, texto: 'x', versao: ppendente.versao }, tokens['rev-interpretacao'])).status, 409);

  // Reassinatura: somente o avaliador designado, na versão certa, com o manifesto conferido.
  assert.equal((await enviarNova(reab, corpoNovo(), tokens.i2)).status, 404, 'outro avaliador');
  assert.equal((await enviarNova(reab, corpoNovo(), tokens.coord)).status, 403, 'coordenação não reassina');
  assert.equal((await enviarNova(reab, corpoNovo({ versao: 0 }))).status, 409, 'versão desatualizada');
  assert.equal((await enviarNova(reab, corpoNovo({ manifesto_hash: 'x'.repeat(64) }))).status, 409, 'manifesto alterado');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 0, 'recusas não gravam');
  const corpo = corpoNovo();
  const nova = await enviarNova(reab, corpo);
  assert.equal(nova.status, 200, JSON.stringify(nova.dados));
  assert.equal(nova.dados.versao, 2); assert.equal(nova.dados.repeticao, false);
  // Repetição idempotente (mesma requisição e mesmos dados) e conflito (mesma requisição, outros dados).
  const rep = await enviarNova(reab, corpo);
  assert.equal(rep.status, 200); assert.equal(rep.dados.repeticao, true); assert.equal(rep.dados.hash, nova.dados.hash);
  assert.equal((await enviarNova(reab, { ...corpo, dados: dados('interpretacao', { interp: 3.0 }) })).status, 409);
  assert.equal((await enviarNova(reab, corpoNovo())).status, 409, 'já reassinada');

  // Agora a nova versão é a vigente: cálculo completo, com a nota nova, e a devolução está encerrada.
  const depois = (await previa()).dados;
  assert.equal(depois.completa, true);
  // (Com cinco avaliadores a regra descarta maior e menor: a nota nova de um avaliador pode não mexer no total, mas a ficha vigente muda.)
  const fichaAntes = antes.detalhes[0].quesitos.interpretacao.find(f => f.id === alvo.id);
  const fichaNova = depois.detalhes[0].quesitos.interpretacao.find(f => f.id === alvo.id);
  assert.equal(fichaAntes.hash, registroAntes.hash); assert.notEqual(fichaNova.nota, fichaAntes.nota);
  assert.equal(fichaNova.nota, nova.dados.nota); assert.equal(fichaNova.hash, nova.dados.hash); assert.notEqual(fichaNova.hash, fichaAntes.hash);
  const pdepois = await painel();
  // A nova versão passa pela triagem normal do revisor (desvio da média > limite configurado) e não há mais devolução aberta.
  assert.equal(pdepois.devolvidas.length, 0); assert.equal(pdepois.estado, 'pendencias');
  assert.deepEqual(pdepois.pendencias.map(x => [x.tipo, x.escala_id]), [['desvio', alvo.id]]);
  assert.equal(pdepois.unidades.flatMap(u => u.fichas).find(f => f.escala_id === alvo.id).estado, 'verificado');
  const comp = await req(`/api/planilhas/${alvo.id}/comprovante`, 'GET', null, tokens.i1);
  assert.equal(comp.status, 200); assert.match(JSON.stringify(comp.dados), new RegExp(nova.dados.hash));
  // A classificação, agora completa, usa a nova versão vigente da ficha (e não a original).
  const classif = await req('/api/classificacoes-demo', 'POST', corpoClassificacao(m), tokens.coord);
  assert.equal(classif.status, 201, JSON.stringify(classif.dados));
  assert.equal(classif.dados.ranking.length, 1); assert.equal(classif.dados.ranking[0].id ?? classif.dados.ranking[0].apresentacao_id, m.id);
  assert.ok(JSON.stringify(classif.dados.ranking).includes(nova.dados.hash), 'a classificação referencia o hash da nova versão');
  assert.ok(!JSON.stringify(classif.dados.ranking).includes(registroAntes.hash), 'e não o da versão anterior');
  // O código da versão ANTERIOR deixa de ser aceito como registro autenticado.
  assert.equal((await req('/api/comprovantes/verificar', 'POST', { codigo: `W9-FICHA-V1:${alvo.id}:${registroAntes.hash}` }, tokens.coord)).status, 409);
  assert.equal((await req('/api/comprovantes/verificar', 'POST', { codigo: `W9-FICHA-V1:${alvo.id}:${nova.dados.hash}` }, tokens.coord)).status, 200);

  // A versão anterior foi PRESERVADA, intacta e ainda íntegra por si.
  assert.deepEqual(db.prepare('SELECT * FROM planilha WHERE escala_id=?').get(alvo.id), planilhaAntes);
  assert.deepEqual(db.prepare('SELECT * FROM registro_enviado WHERE escala_id=?').get(alvo.id), registroAntes);
  const reg = db.prepare('SELECT * FROM f2_reabertura WHERE id=?').get(reab);
  assert.equal(reg.hash_anterior, registroAntes.hash); assert.equal(reg.assinatura_anterior, registroAntes.assinatura);
  assert.equal(reg.motivo, valido.motivo); assert.equal(reg.fundamento, valido.fundamento); assert.equal(reg.usuario_id, 'coord');

  // Trilha: a reabertura e a reassinatura estão na auditoria (append-only) e nos tipos sincronizáveis.
  const aud = db.prepare("SELECT acao, usuario_id FROM auditoria WHERE acao IN ('f2_reabrir_ficha','f2_reassinar_ficha') ORDER BY id").all();
  assert.deepEqual(aud.map(a => [a.acao, a.usuario_id]), [['f2_reabrir_ficha', 'coord'], ['f2_reassinar_ficha', 'i1']]);
  assert.ok(TIPOS_FASE2.includes('f2_reabrir_ficha') && TIPOS_FASE2.includes('f2_reassinar_ficha'));

  // Consulta: coordenação, avaliador e revisor veem o que lhes cabe; sem payload nem assinatura.
  const lista = (await req('/api/fase2/reaberturas', 'GET', null, tokens.coord)).dados;
  assert.equal(lista.reaberturas.length, 1); assert.equal(lista.reaberturas[0].situacao, 'reassinada'); assert.equal(lista.reaberturas[0].nova_versao.versao, 2);
  assert.doesNotMatch(JSON.stringify(lista), /payload|assinatura/);
  assert.equal((await req('/api/fase2/reaberturas', 'GET', null, tokens.i1)).dados.reaberturas.length, 1);
  assert.equal((await req('/api/fase2/reaberturas', 'GET', null, tokens.i2)).dados.reaberturas.length, 0);
  assert.equal((await req('/api/fase2/reaberturas', 'GET', null, tokens['rev-correcao'])).dados.reaberturas.length, 0);
});

test('D3: autorização e validação — só a coordenação reabre; motivo, fundamento e devolução são obrigatórios', async t => {
  const { env, m, alvo, devolver, reabrir } = await cenario(t);
  const { tokens, db } = env;
  assert.equal((await devolver()).status, 201);
  for (const token of [tokens['rev-interpretacao'], tokens.i1, tokens.i2]) assert.equal((await reabrir({ escala_id: alvo.id, ...valido }, token)).status, 403);
  assert.equal((await reabrir({ escala_id: alvo.id, fundamento: valido.fundamento })).status, 400, 'sem motivo');
  assert.equal((await reabrir({ escala_id: alvo.id, fundamento: valido.fundamento, motivo: '   ' })).status, 400, 'motivo em branco');
  assert.equal((await reabrir({ escala_id: alvo.id, fundamento: valido.fundamento, motivo: 'x'.repeat(1001) })).status, 400, 'motivo longo');
  assert.equal((await reabrir({ escala_id: alvo.id, motivo: valido.motivo })).status, 400, 'sem fundamento');
  assert.equal((await reabrir({ escala_id: alvo.id, motivo: valido.motivo, fundamento: 'porque sim' })).status, 400, 'fundamento fora da lista');
  assert.equal((await reabrir({ motivo: valido.motivo, fundamento: valido.fundamento })).status, 400, 'sem ficha');
  const outra = m.esperado.find(s => s.quesito === 'correcao');
  assert.equal((await reabrir({ escala_id: outra.id, ...valido })).status, 409, 'ficha não devolvida');
  assert.equal((await reabrir({ escala_id: 'inexistente', ...valido })).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_reabertura').get().n, 0, 'nada gravado nas recusas');
  assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 201);
  assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 409, 'já reaberta');
  // Reabertura e versões são imutáveis: nem UPDATE nem DELETE.
  assert.throws(() => db.prepare("UPDATE f2_reabertura SET motivo='outro'").run(), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM f2_reabertura').run(), /imutável/);
});

test('D3: quesito já liberado não reabre; ficha adulterada depois da reabertura vira inválida', async t => {
  const { env, m, alvo, painel, devolver, reabrir, enviarNova, corpoNovo } = await cenario(t);
  const { req, tokens, db } = env;
  // Quesito liberado (outra ficha do mesmo quesito não devolvida): sem devolução aberta o revisor libera, e então não se reabre.
  const rev = tokens['rev-interpretacao'];
  let p = await painel();
  for (const pend of p.pendencias.filter(x => !x.resolvida && !x.bloqueiaSempre)) { p = await painel(); await req(`/api/fase2/revisao/${m.id}/acoes`, 'POST', { quesito: 'interpretacao', acao: 'manter', pendencia_id: pend.id, texto: 'ok', versao: p.versao }, rev); }
  p = await painel();
  assert.equal((await req(`/api/fase2/revisao/${m.id}/liberar`, 'POST', { quesito: 'interpretacao', manifesto_hash: m.hash, versao: p.versao }, rev)).status, 201);
  assert.equal((await devolver()).status, 409, 'liberado não aceita devolução');
  db.prepare("INSERT INTO f2_revisao_acao(id,evento_id,apresentacao_id,quesito,escala_id,pendencia_id,acao,texto,ficha_hash,usuario_id,em) VALUES('dev-forcada','demo',?,?,?,NULL,'devolver','forçada',NULL,'rev-interpretacao',?)").run(m.id, 'interpretacao', alvo.id, new Date().toISOString());
  const r = await reabrir({ escala_id: alvo.id, ...valido });
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE2_REABERTURA_QUESITO_LIBERADO');

  // Em outra apresentação: reabre, reassina e então adultera a versão nova direto no banco.
  const env2 = await cenario(t);
  assert.equal((await env2.devolver()).status, 201);
  const r2 = await env2.reabrir({ escala_id: env2.alvo.id, ...valido });
  assert.equal(r2.status, 201);
  const ok = await env2.enviarNova(r2.dados.id, env2.corpoNovo());
  assert.equal(ok.status, 200);
  const verificar = criarVerificadorEfetivo(env2.env.db, SEGREDO);
  assert.equal(verificar('demo', env2.alvo.id).estado, 'verificado');
  env2.env.db.exec('DROP TRIGGER f2_ficha_versao_sem_update');
  env2.env.db.prepare("UPDATE f2_ficha_versao SET payload=replace(payload,'\"nota\"','\"nota_\"')").run();
  assert.equal(verificar('demo', env2.alvo.id).estado, 'invalido', 'versão adulterada não vale');
  void corpoNovo; void enviarNova;
});

test('D3: com assinatura individual vinculada, a reassinatura exige prova válida da chave do avaliador', async t => {
  const { env, m, alvo, devolver, reabrir, enviarNova, corpoNovo, previa } = await cenario(t);
  const { db, tokens } = env;
  const a = chaves(), outra = chaves();
  await intervalo();
  vincularChave(db, 'demo', 'i1', a.spki, a.fingerprint); // vínculo posterior: a ficha histórica interna continua válida
  await intervalo();
  assert.equal((await devolver()).status, 201);
  const r = await reabrir({ escala_id: alvo.id, ...valido });
  assert.equal(r.status, 201);
  const corpo = corpoNovo();
  assert.equal((await enviarNova(r.dados.id, corpo)).status, 409, 'sem prova');
  assert.equal((await enviarNova(r.dados.id, { ...corpo, requisicao: undefined, preparar_assinatura: true })).status, 400, 'prova exige identificador de envio');
  const prep = await enviarNova(r.dados.id, { ...corpo, preparar_assinatura: true });
  assert.equal(prep.status, 200); assert.equal(prep.dados.modo, 'individual'); assert.equal(prep.dados.fingerprint, a.fingerprint);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 0, 'preparar não grava');
  const assinar = (k, p) => ({ em: p.em, desafio: p.desafio, assinatura: sign('sha256', Buffer.from(p.payload), { key: k.privateKey, dsaEncoding: 'ieee-p1363' }).toString('hex') });
  assert.equal((await enviarNova(r.dados.id, { ...corpo, prova: assinar(outra, prep.dados) })).status, 409, 'chave de outro avaliador');
  assert.equal((await enviarNova(r.dados.id, { ...corpo, dados: dados('interpretacao', { interp: 3.0 }), prova: assinar(a, prep.dados) })).status, 409, 'dados alterados após preparo');
  const ok = await enviarNova(r.dados.id, { ...corpo, prova: assinar(a, prep.dados) });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados));
  const p = (await previa()).dados;
  assert.equal(p.completa, true);
  const snap = JSON.parse(db.prepare('SELECT payload FROM f2_ficha_versao').get().payload);
  assert.equal(snap.assinatura_individual.fingerprint, a.fingerprint);
  assert.equal(snap.reabertura.hash_anterior, r.dados.hash_anterior ?? db.prepare('SELECT hash_anterior FROM f2_reabertura').get().hash_anterior);
  void tokens; void m;
});

test('D3: reconfirmação pela tela do avaliador — os dados da ficha lida na fase 1 são reenviados como estão e a nota não muda', async t => {
  const { env, m, alvo, devolver, reabrir, previa } = await cenario(t);
  const { req, tokens } = env;
  const original = (await req('/api/planilhas/' + alvo.id, 'GET', null, tokens.i1)).dados;
  assert.equal((await devolver()).status, 201);
  const r = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  // Só o avaliador designado vê a ficha reaberta como pendente na lista da fase 2.
  const lista = (await req('/api/fase2/reaberturas', 'GET', null, tokens.i1)).dados.reaberturas;
  assert.deepEqual(lista.map(x => [x.id, x.situacao]), [[r.id, 'aguarda_reassinatura']]);
  assert.equal((await req('/api/fase2/reaberturas', 'GET', null, tokens.i2)).dados.reaberturas.length, 0);

  const ficha = (await req('/api/planilhas/' + alvo.id, 'GET', null, tokens.i1)).dados;
  assert.equal(ficha.planilha.nota, original.planilha.nota);
  const corpo = { versao: r.versao_anterior, manifesto_hash: ficha.cabecalho.manifesto_hash, dados: ficha.planilha.dados, requisicao: rid() };
  const prep = await req(`/api/fase2/reaberturas/${r.id}/enviar`, 'POST', { ...corpo, preparar_assinatura: true }, tokens.i1);
  assert.equal(prep.status, 200); assert.equal(prep.dados.modo, 'interno'); assert.equal(prep.dados.nota, original.planilha.nota);
  const fim = await req(`/api/fase2/reaberturas/${r.id}/enviar`, 'POST', corpo, tokens.i1);
  assert.equal(fim.status, 200, JSON.stringify(fim.dados));
  assert.equal(fim.dados.versao, r.versao_anterior + 1); assert.equal(fim.dados.nota, original.planilha.nota);
  const depois = (await previa()).dados;
  assert.equal(depois.completa, true);
});

// P1-009-01 (rodada 2 do #9): em reabertura posterior, a ficha a reconfirmar é a versão IMEDIATAMENTE anterior (reassinada),
// nunca a original da fase 1. Falha no SHA 4d8e7d0 (a rota de leitura não existia e a tela reenviava a original).
test('D3 (P1-009-01): segunda reabertura da mesma ficha entrega a versão 2 (corrigida), não a original; o envio da original é recusado', async t => {
  const { env, m, alvo, devolver, reabrir, enviarNova, corpoNovo } = await cenario(t);
  const { req, tokens, db } = env;
  const original = (await req('/api/planilhas/' + alvo.id, 'GET', null, tokens.i1)).dados;
  // Ciclo 1: a coordenação reabre e o avaliador CORRIGE para 3,400 (versão 2).
  assert.equal((await devolver()).status, 201);
  const r1 = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  const f1 = (await req(`/api/fase2/reaberturas/${r1.id}/ficha`, 'GET', null, tokens.i1)).dados;
  assert.equal(f1.versao, 1); assert.equal(f1.nota, original.planilha.nota); assert.deepEqual(f1.snapshot.dados, original.planilha.dados);
  const v2 = await enviarNova(r1.id, corpoNovo());
  assert.equal(v2.status, 200, JSON.stringify(v2.dados)); assert.equal(v2.dados.versao, 2);
  const nota2 = v2.dados.nota;
  assert.notEqual(nota2, original.planilha.nota, 'a correção precisa mudar a nota para o teste ser conclusivo');
  // Ciclo 2: nova devolução e nova reabertura da MESMA ficha.
  assert.equal((await devolver('Conferir de novo')).status, 201);
  const r2 = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  assert.equal(r2.ciclo, 2); assert.equal(r2.versao_anterior, 2);
  // A fase 1 ainda mostra a original; a leitura da fase 2 entrega a versão 2 vinculada ao hash da reabertura.
  assert.equal((await req('/api/planilhas/' + alvo.id, 'GET', null, tokens.i1)).dados.planilha.nota, original.planilha.nota);
  const f2 = await req(`/api/fase2/reaberturas/${r2.id}/ficha`, 'GET', null, tokens.i1);
  assert.equal(f2.status, 200, JSON.stringify(f2.dados));
  assert.equal(f2.dados.versao, 2); assert.equal(f2.dados.nota, nota2); assert.equal(f2.dados.hash, db.prepare('SELECT hash_anterior FROM f2_reabertura WHERE id=?').get(r2.id).hash_anterior);
  assert.equal('assinatura' in f2.dados || 'payload' in f2.dados, false, 'nunca devolve assinatura nem payload');
  // Reenviar a ficha original com versao_anterior=2 (o defeito do SHA anterior) agora é recusado pelo vínculo ao hash.
  const f1h = db.prepare('SELECT hash_anterior FROM f2_reabertura WHERE id=?').get(r1.id).hash_anterior;
  const velho = await enviarNova(r2.id, { ...corpoNovo({ versao: 2, dados: original.planilha.dados }), hash_anterior: f1h });
  assert.equal(velho.status, 409, JSON.stringify(velho.dados));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao WHERE escala_id=?').get(alvo.id).n, 1, 'nada foi gravado');
  // Reconfirmar o que a tela mostrou (versão 2, hash dela) preserva 3,400 na versão 3.
  const v3 = await enviarNova(r2.id, { ...corpoNovo({ versao: f2.dados.versao, dados: f2.dados.snapshot.dados }), hash_anterior: f2.dados.hash, manifesto_hash: f2.dados.manifesto_hash });
  assert.equal(v3.status, 200, JSON.stringify(v3.dados)); assert.equal(v3.dados.versao, 3); assert.equal(v3.dados.nota, nota2);
  // Já reassinada, a leitura deixa de existir; outro avaliador e a coordenação não leem.
  assert.equal((await req(`/api/fase2/reaberturas/${r2.id}/ficha`, 'GET', null, tokens.i1)).status, 409);
  assert.equal((await req(`/api/fase2/reaberturas/${r1.id}/ficha`, 'GET', null, tokens.i1)).status, 409);
  assert.equal((await req(`/api/fase2/reaberturas/${r2.id}/ficha`, 'GET', null, tokens.i2)).status, 404);
  assert.equal((await req(`/api/fase2/reaberturas/${r2.id}/ficha`, 'GET', null, tokens.coord)).status, 403);
  assert.equal((await req(`/api/fase2/reaberturas/${r2.id}/ficha`, 'GET', null, null)).status, 401);
});

test('D3 (P1-009-01): versão anterior adulterada não é entregue para reconfirmação', async t => {
  const { env, alvo, devolver, reabrir } = await cenario(t);
  const { req, tokens, db } = env;
  assert.equal((await devolver()).status, 201);
  const r = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  assert.equal((await req(`/api/fase2/reaberturas/${r.id}/ficha`, 'GET', null, tokens.i1)).status, 200);
  db.exec('DROP TRIGGER IF EXISTS registro_imutavel');
  db.prepare("UPDATE registro_enviado SET payload=replace(payload,'\"status\":\"enviada\"','\"status\":\"enviada \"') WHERE escala_id=?").run(alvo.id);
  const f = await req(`/api/fase2/reaberturas/${r.id}/ficha`, 'GET', null, tokens.i1);
  assert.equal(f.status, 409, JSON.stringify(f.dados));
});

// Ressalva do P1-009-01 (rodada 3): o modo `reconfirmacao` exige o vínculo com versão e hash e dados idênticos aos da versão anterior,
// sem impedir a correção legítima de valores (envio sem `modo`).
test('D3 (P1-009-01 rodada 3): modo reconfirmacao exige hash e dados da versão anterior; a correção de valores segue permitida', async t => {
  const { env, alvo, devolver, reabrir, enviarNova, corpoNovo, m } = await cenario(t);
  const { req, tokens, db } = env;
  assert.equal((await devolver()).status, 201);
  const r = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  const f = (await req(`/api/fase2/reaberturas/${r.id}/ficha`, 'GET', null, tokens.i1)).dados;
  const base = { modo: 'reconfirmacao', versao: f.versao, manifesto_hash: m.hash, dados: f.snapshot.dados };
  const preparar = c => enviarNova(r.id, { ...c, preparar_assinatura: true });
  // Sem hash anterior: recusado. Hash errado: recusado. Dados diferentes da versão anterior: recusado. Modo desconhecido: recusado.
  assert.equal((await preparar({ ...base, requisicao: rid() })).status, 400);
  assert.equal((await preparar({ ...base, hash_anterior: 'f'.repeat(64), requisicao: rid() })).status, 409);
  assert.equal((await preparar({ ...base, hash_anterior: f.hash, dados: dados('interpretacao', { interp: 3.4 }), requisicao: rid() })).status, 409);
  assert.equal((await preparar({ ...base, modo: 'outro', hash_anterior: f.hash, requisicao: rid() })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 0);
  // Reconfirmação correta passa; a correção de valores (sem `modo`) com os dados diferentes continua aceita em outra ficha/ciclo.
  const ok = await enviarNova(r.id, { ...base, hash_anterior: f.hash, requisicao: rid() });
  assert.equal(ok.status, 200, JSON.stringify(ok.dados)); assert.equal(ok.dados.versao, 2);
  assert.equal((await devolver('Corrigir valores')).status, 201);
  const r2 = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  const corr = await enviarNova(r2.id, corpoNovo({ versao: 2, dados: dados('interpretacao', { interp: 3.2 }) }));
  assert.equal(corr.status, 200, JSON.stringify(corr.dados)); assert.equal(corr.dados.versao, 3);
});

// Achado 12 da auditoria da23173: com desconto de má disposição a valorização passou a ir só até 0,015. O limite vale para o que é lançado
// agora: a ficha assinada antes dele não muda e, se for reaberta, pode ser reconfirmada como está. Valor novo segue o limite.
test('D3 (auditoria da23173, 12): ficha assinada antes do limite da valorização pode ser reconfirmada; valor novo segue o limite', async t => {
  const dancas = Object.fromEntries(Object.entries(catalogo).map(([n, f]) => [n, { ...f, harmonia: [{ item: 'Má disposição do grupo de dança na sala', pesos: [.02] }] }]));
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas }) });
  const { req, tokens, db } = env, revisor = tokens['rev-harmonia'];
  assert.equal((await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo D3');
  const alvo = m.esperado.find(s => s.quesito === 'harmonia');
  const ficha = valorizacao => ({ itens: [{ estado: 'desconto', ocorrencias: [{ valor: .02, quem: 'grupo' }], descritivo: 'Espaço vazio à direita' }], parecer: 'Parecer sintético', valorizacao, justificativaValorizacao: 'Evolução clara' });
  assert.equal((await req(`/api/planilhas/${alvo.id}/enviar`, 'POST', { versao: 0, dados: ficha(.015), manifesto_hash: m.hash, requisicao: rid() }, tokens.h1)).status, 200);
  // Como a versão anterior do sistema gravou: mesmo desconto com 0,030, nota 2,000 e assinatura interna válida.
  const antiga = JSON.parse(db.prepare('SELECT payload FROM registro_enviado WHERE escala_id=?').get(alvo.id).payload);
  antiga.dados.valorizacao = .03; antiga.nota = 2;
  const payload = JSON.stringify(antiga), assinatura = chaveRegistro(SEGREDO)(payload);
  db.exec('DROP TRIGGER registro_imutavel; DROP TRIGGER bloquear_enviada');
  db.prepare('UPDATE registro_enviado SET payload=?,hash=?,assinatura=? WHERE escala_id=?').run(payload, sha256(payload), assinatura, alvo.id);
  db.prepare('UPDATE planilha SET dados=?,nota=?,assinatura=? WHERE escala_id=?').run(JSON.stringify(antiga.dados), 2, assinatura, alvo.id);

  const painel = async () => (await req('/api/fase2/revisao/' + m.id, 'GET', null, revisor)).dados;
  const pendencia = (await painel()).pendencias.find(p => p.tipo === 'valorizacao');
  assert.equal(pendencia.titulo, 'Valorização de +0,030');
  assert.match(pendencia.detalhe, /^Evolução clara · Com desconto em “Má disposição.*até 0,015/, 'o revisor vê a justificativa e o limite');
  const reaberta = async () => {
    assert.equal((await req(`/api/fase2/revisao/${m.id}/acoes`, 'POST', { acao: 'devolver', escala_id: alvo.id, texto: 'Rever a valorização', versao: (await painel()).versao }, revisor)).status, 201);
    const r = await req(`/api/fase2/apresentacoes/${m.id}/reabrir`, 'POST', { escala_id: alvo.id, ...valido }, tokens.coord);
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    return `/api/fase2/reaberturas/${r.dados.id}`;
  };
  const primeira = await reaberta(), f = (await req(primeira + '/ficha', 'GET', null, tokens.h1)).dados;
  const confirmada = await req(primeira + '/enviar', 'POST', { modo: 'reconfirmacao', versao: 1, hash_anterior: f.hash, manifesto_hash: m.hash, dados: f.snapshot.dados, requisicao: rid() }, tokens.h1);
  assert.equal(confirmada.status, 200, JSON.stringify(confirmada.dados)); assert.equal(confirmada.dados.nota, 2);

  const segunda = await reaberta(), corrigir = v => req(segunda + '/enviar', 'POST', { versao: 2, manifesto_hash: m.hash, dados: ficha(v), requisicao: rid() }, tokens.h1);
  const recusada = await corrigir(.03);
  assert.equal(recusada.status, 400); assert.match(recusada.dados.erro, /até 0,015/);
  const corrigida = await corrigir(.015);
  assert.equal(corrigida.status, 200, JSON.stringify(corrigida.dados)); assert.equal(corrigida.dados.nota, 1.995);
});

// P3-009-06 (rodada 4): o contrato do envio (modo e hash anterior) vale também para a repetição idempotente. A repetição legítima
// (mesmo corpo, mesma requisição) segue devolvendo a versão gravada; repetição com contrato violado é recusada e nada é gravado.
test('D3 (P3-009-06 rodada 4): a repetição idempotente também valida modo e hash_anterior; a repetição legítima segue funcionando', async t => {
  const { env, alvo, devolver, reabrir, enviarNova, m } = await cenario(t);
  const { req, tokens, db } = env;
  assert.equal((await devolver()).status, 201);
  const r = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  const f = (await req(`/api/fase2/reaberturas/${r.id}/ficha`, 'GET', null, tokens.i1)).dados;
  const rq = rid();
  const corpo = { modo: 'reconfirmacao', versao: f.versao, manifesto_hash: m.hash, dados: f.snapshot.dados, hash_anterior: f.hash, requisicao: rq };
  const ok = await enviarNova(r.id, corpo);
  assert.equal(ok.status, 200, JSON.stringify(ok.dados)); assert.equal(ok.dados.repeticao, false);
  const { hash_anterior, ...semHash } = corpo;
  assert.equal((await enviarNova(r.id, semHash)).status, 400, 'sem hash_anterior');
  assert.equal((await enviarNova(r.id, { ...corpo, hash_anterior: 'f'.repeat(64) })).status, 409, 'hash anterior incorreto');
  assert.equal((await enviarNova(r.id, { ...corpo, modo: 'outro' })).status, 400, 'modo desconhecido');
  assert.equal((await enviarNova(r.id, { ...corpo, hash_anterior: 1 })).status, 400, 'hash anterior de tipo inválido');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 1, 'nenhuma versão a mais');
  const rep = await enviarNova(r.id, corpo);
  assert.equal(rep.status, 200, JSON.stringify(rep.dados)); assert.equal(rep.dados.repeticao, true); assert.equal(rep.dados.hash, ok.dados.hash);
  const rep2 = await enviarNova(r.id, { ...corpo, preparar_assinatura: true });
  assert.equal(rep2.status, 200); assert.equal(rep2.dados.repeticao, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 1);
});

// P3-009-06 (rodada 5): uma correção de valores gravada SEM `modo` não pode ser reapresentada como reconfirmação pela repetição
// idempotente. A repetição legítima da própria correção (sem `modo`) e a repetição de uma reconfirmação verdadeira seguem 200.
test('D3 (P3-009-06 rodada 5): a repetição como reconfirmação valida a identidade dos dados com a versão anterior', async t => {
  const { env, alvo, devolver, reabrir, enviarNova, m } = await cenario(t);
  const { req, tokens, db } = env;
  assert.equal((await devolver()).status, 201);
  const r = (await reabrir({ escala_id: alvo.id, ...valido })).dados;
  const f = (await req(`/api/fase2/reaberturas/${r.id}/ficha`, 'GET', null, tokens.i1)).dados;
  const rq = rid();
  const correcao = { versao: f.versao, manifesto_hash: m.hash, dados: dados('interpretacao', { interp: 3.4 }), requisicao: rq };
  const ok = await enviarNova(r.id, correcao);
  assert.equal(ok.status, 200, JSON.stringify(ok.dados)); assert.notEqual(ok.dados.nota, f.nota);
  const comoReconf = { ...correcao, modo: 'reconfirmacao', hash_anterior: f.hash };
  const a = await enviarNova(r.id, comoReconf);
  assert.equal(a.status, 409, JSON.stringify(a.dados));
  const b = await enviarNova(r.id, { ...comoReconf, preparar_assinatura: true });
  assert.equal(b.status, 409, JSON.stringify(b.dados));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM f2_ficha_versao').get().n, 1);
  const legit = await enviarNova(r.id, correcao);
  assert.equal(legit.status, 200); assert.equal(legit.dados.repeticao, true); assert.equal(legit.dados.hash, ok.dados.hash);
});

// P2-007-01: a escolha da versão vigente acontece na mesma transação da apuração, depois de lido o corpo HTTP.
// Cada requisição é enviada em duas partes; a reabertura ocorre enquanto o servidor ainda espera o resto do corpo.
function enviarFragmentado(env, caminho, token, corpo, aoMeio) {
  const texto = JSON.stringify(corpo), meio = Math.floor(texto.length / 2), u = new URL(env.base + caminho);
  const servidor = new Set(); const registrar = s => servidor.add(s); env.app.on('connection', registrar);
  return new Promise((resolve, reject) => {
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(texto), Authorization: 'Bearer ' + token } }, res => {
      const partes = []; res.on('data', x => partes.push(x));
      res.on('end', () => { env.app.off('connection', registrar); resolve({ status: res.statusCode, dados: JSON.parse(Buffer.concat(partes).toString()) }); });
    });
    r.on('error', e => { env.app.off('connection', registrar); reject(e); });
    // Barreira determinística: só segue quando o SERVIDOR já leu do socket tudo o que o cliente escreveu (cabeçalhos + 1ª metade
    // do corpo), ou seja, a rota já está aguardando o resto do corpo. Sem espera de tempo fixo.
    r.on('socket', sc => {
      r.write(texto.slice(0, meio), async () => {
        try {
          const limite = Date.now() + 5000;
          for (;;) {
            const ss = [...servidor].find(x => x.remotePort === sc.localPort);
            if (ss && ss.bytesRead >= sc.bytesWritten) break;
            if (Date.now() > limite) throw new Error('barreira: o servidor não recebeu a primeira parte do corpo');
            await new Promise(setImmediate);
          }
          await aoMeio(); r.end(texto.slice(meio));
        } catch (e) { reject(e); r.destroy(); }
      });
    });
  });
}

// P2-007-01 (rodada 2): falha transitória SÓ na primeira leitura da sessão da rota assumida. A requisição não pode voltar
// ao manipulador da fase 1 (que usaria a nota anterior); depois da recuperação do banco nenhuma classificação indevida existe.
function falharPrimeiraLeituraDeSessao(db) {
  const original = db.prepare.bind(db); let falhas = 0;
  db.prepare = sql => { if (falhas === 0 && /FROM sessao/.test(sql)) { falhas++; throw new Error('falha transitória injetada na leitura da sessão'); } return original(sql); };
  return { restaurar: () => { db.prepare = original; }, falhas: () => falhas };
}

test('D3 (P2-007-01 rodada 2): falha transitória na primeira leitura da sessão não devolve a rota à fase 1', async t => {
  const silencio = console.error; console.error = () => {}; t.after(() => { console.error = silencio; });
  const { env, m, alvo, devolver, reabrir } = await cenario(t);
  const comp = (await env.req(`/api/planilhas/${alvo.id}/comprovante`, 'GET', null, env.tokens.i1)).dados;
  assert.equal((await devolver()).status, 201);
  assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 201);
  const casos = [
    ['classificação', '/api/classificacoes-demo', 'POST', corpoClassificacao(m), env.tokens.coord],
    ['prévia', `/api/apresentacoes/${m.id}/previa`, 'POST', { tpo: 0, reg: 0, justificativa: 'teste D3' }, env.tokens.coord],
    ['verificação de código', '/api/comprovantes/verificar', 'POST', { codigo: comp.codigo }, env.tokens.coord],
    ['comprovante', `/api/planilhas/${alvo.id}/comprovante`, 'GET', null, env.tokens.i1],
  ];
  for (const [nome, caminho, metodo, corpo, token] of casos) {
    const falha = falharPrimeiraLeituraDeSessao(env.db);
    let r; try { r = await env.req(caminho, metodo, corpo, token); } finally { falha.restaurar(); }
    assert.equal(falha.falhas(), 1, nome + ': a falha foi injetada');
    // Se a fase 1 assumisse, responderia 200/201 com a nota anterior.
    assert.equal(r.status, 500, `${nome}: ${JSON.stringify(r.dados)}`);
    assert.equal(r.dados.erro, 'Erro interno');
    assert.equal(env.db.prepare('SELECT COUNT(*) n FROM classificacao_demo').get().n, 0, nome + ': nenhuma classificação gravada');
  }
  // Banco recuperado: as mesmas rotas respondem com a versão vigente (ficha reaberta), nunca com a nota anterior.
  const depois = await env.req('/api/classificacoes-demo', 'POST', corpoClassificacao(m), env.tokens.coord);
  assert.equal(depois.status, 200); assert.equal(depois.dados.estado, 'incompleta'); assert.equal(depois.dados.ranking, null);
});

test('D3 (P2-007-01 rodada 2): sessão ausente ou inválida nas rotas assumidas responde 401 pela fase 2', async t => {
  const { env, m } = await cenario(t);
  for (const token of [undefined, 'a'.repeat(64)]) {
    for (const [caminho, metodo, corpo] of [['/api/classificacoes-demo', 'POST', corpoClassificacao(m)], [`/api/apresentacoes/${m.id}/previa`, 'POST', { tpo: 0, reg: 0, justificativa: 'x' }], ['/api/comprovantes/verificar', 'POST', { codigo: 'x' }], ['/api/planilhas/inexistente/comprovante', 'GET', null]]) {
      const r = await env.req(caminho, metodo, corpo, token);
      assert.equal(r.status, 401, `${caminho} ${token ? 'inválida' : 'ausente'}: ${JSON.stringify(r.dados)}`);
    }
  }
});

test('D3 (P2-007-01): reabertura que chega com o corpo da classificação ou da prévia ainda em trânsito exclui a nota anterior', async t => {
  for (const rota of ['classificacao', 'previa']) {
    const { env, m, alvo, devolver, reabrir, painel } = await cenario(t);
    assert.equal((await devolver()).status, 201);
    const corpo = rota === 'previa' ? { tpo: 0, reg: 0, justificativa: 'teste D3' } : corpoClassificacao(m);
    const caminho = rota === 'previa' ? `/api/apresentacoes/${m.id}/previa` : '/api/classificacoes-demo';
    // Neste instante ainda NÃO existe reabertura: a requisição parte do estado em que a fase 1 trataria sozinha.
    const resp = await enviarFragmentado(env, caminho, env.tokens.coord, corpo, async () => {
      assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 201);
    });
    assert.equal(resp.status, 200, rota + ' ' + JSON.stringify(resp.dados));
    if (rota === 'previa') { assert.equal(resp.dados.completa, false); assert.equal(resp.dados.resultado, null); assert.deepEqual(resp.dados.pendencias.map(p => [p.id, p.estado]), [[alvo.id, 'reaberta']]); }
    else { assert.equal(resp.dados.estado, 'incompleta'); assert.equal(resp.dados.ranking, null); assert.deepEqual(resp.dados.pendencias.flatMap(p => p.pendencias.map(x => [x.id, x.estado])), [[alvo.id, 'reaberta']]); }
    assert.equal(env.db.prepare('SELECT COUNT(*) n FROM classificacao_demo').get().n, 0, 'nenhuma classificação gravada com a nota invalidada');
    void painel;
  }
});

test('D3 (P2-007-01): comprovante e verificação de código também respeitam a reabertura que chega durante o corpo', async t => {
  const { env, m, alvo, devolver, reabrir } = await cenario(t);
  const comp = (await env.req(`/api/planilhas/${alvo.id}/comprovante`, 'GET', null, env.tokens.i1)).dados;
  assert.equal((await devolver()).status, 201);
  const resp = await enviarFragmentado(env, '/api/comprovantes/verificar', env.tokens.coord, { codigo: comp.codigo }, async () => {
    assert.equal((await reabrir({ escala_id: alvo.id, ...valido })).status, 201);
  });
  assert.equal(resp.status, 409, JSON.stringify(resp.dados));
  assert.equal(resp.dados.codigo, 'W9_FASE2_FICHA_REABERTA');
  void m;
});
