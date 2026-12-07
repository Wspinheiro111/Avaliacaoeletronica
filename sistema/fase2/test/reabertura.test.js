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
import { iniciar, novaApresentacao, enviarTodas, dados, SEGREDO, configRodeio } from './apoio.js';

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
