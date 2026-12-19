// Etapa 3D: substituição de dançarino (tela 22). Só em inscrição APROVADA: antes disso a entidade corrige a própria lista.
// A entidade pede (quem sai, quem entra, motivo e anexos); a organização (coordenação) aprova ou pede ajuste.
// O pedido é imutável depois de criado; decidido (aprovado ou cancelado) não muda mais. Pedido em ajuste é corrigido com um
// pedido novo para o mesmo dançarino, que cancela o anterior. A aprovação troca o dançarino na lista vigente do grupo
// (vigente.js): os cartões da 3C passam a pedir o cartão de quem entrou e os crachás da portaria são atualizados.
// Decisão do Will (04/12/2026): a categoria NÃO é validada pela idade; a idade só exige a autorização do responsável (menor de 18).
// Prazo: até prazos.substituicao (configuração da 3A). Depois dele o pedido continua possível, marcado "fora do prazo", e só é
// aprovado com a justificativa aceita registrada pela coordenação no parecer.
import { digest, id, now } from '../../fase1/src/fase1-db.js';
import { fail, ensure } from './erros.js';
import { normalizarDocumento, dataValida, idadeEm, nascimentoPosterior, PARES } from './conferencia.js';
import { decodificarArquivo, linha, historico, exigirConfig, coordenacao, somenteEntidade, mapaConflitos, CODIGO_CONFLITO } from './inscricao.js';
import { dancarinosVigentes } from './vigente.js';
import { sincronizarCrachas } from './portaria.js';

export const CODIGO_SUBST = 'W9_FASE3_SUBSTITUICAO';
const ROTULO_SITUACAO = { em_analise: 'em análise', ajuste: 'aguardando entidade', aprovada: 'aprovada', cancelada: 'cancelada' };

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const texto = (v, max, min = 1) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const nomeArquivo = v => texto(v, 120) && !/[\\/\u0000-\u001f]/.test(v);

// ---------------------------------------------------------------- configuração (limite de substituições por grupo)

export function configSubstituicao(db, eventoId) {
  return get(db, 'SELECT limite, versao FROM f3_substituicao_config WHERE evento_id=?', eventoId) ?? { limite: null, versao: 0 };
}
export function salvarConfigSubstituicao(db, u, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['limite', 'versao']), 400, 'Informe limite (ou vazio para sem limite) e versao');
  ensure(b.limite === null || (Number.isInteger(b.limite) && b.limite >= 0 && b.limite <= 80), 400, 'Limite: número inteiro de 0 a 80, ou vazio');
  const atual = configSubstituicao(db, u.evento_id);
  if (atual.versao !== b.versao) fail(409, 'Outra pessoa alterou o limite; recarregue', { code: CODIGO_CONFLITO, versao: atual.versao });
  if (atual.versao === 0) db.prepare('INSERT INTO f3_substituicao_config VALUES(?,?,?,?,?)').run(u.evento_id, b.limite, 1, u.id, now());
  else db.prepare('UPDATE f3_substituicao_config SET limite=?, versao=versao+1, atualizado_por=?, atualizado_em=? WHERE evento_id=?').run(b.limite, u.id, now(), u.evento_id);
  historico(db, u, null, 'substituicao_limite', { antes: atual.limite, depois: b.limite });
  return configSubstituicao(db, u.evento_id);
}

// ---------------------------------------------------------------- conferências automáticas do pedido

const prazoDe = config => config.prazos.substituicao ? Date.parse(config.prazos.substituicao) : null;
const aprovadasDe = (db, inscricaoId) => get(db, "SELECT COUNT(*) n FROM f3_substituicao WHERE inscricao_id=? AND situacao='aprovada'", inscricaoId).n;
const anexosDe = (db, substId) => all(db, 'SELECT id,tipo,nome,mime,tamanho,sha256,criado_em FROM f3_substituicao_anexo WHERE substituicao_id=? ORDER BY tipo', substId);

// Itens no formato da conferência da 3A: ok · atencao (não impede) · bloqueio (impede aprovar).
function conferirPedido(db, r, s, config, revelar) {
  const entra = JSON.parse(s.entra), vigentes = dancarinosVigentes(db, r), regra = config.modalidades.find(m => m.id === r.modalidade);
  const anexos = anexosDe(db, s.id), itens = [];
  const add = (idItem, rotulo, estado, detalhe = null) => itens.push({ id: idItem, rotulo, estado, detalhe });
  const sai = vigentes.find(d => normalizarDocumento(d.documento) === s.sai_ref);
  add('sai_no_grupo', 'Quem sai está na lista atual do grupo', sai ? 'ok' : 'bloqueio', sai ? null : 'Já não consta na lista (outra substituição aprovada)');
  // Auditoria geral P2-E19-02: nascimento depois da data de referência (idade negativa) é dado errado e bloqueia.
  const posterior = dataValida(entra.nascimento) && dataValida(config.dataReferenciaIdade) && nascimentoPosterior(entra.nascimento, config.dataReferenciaIdade);
  const docOk = texto(entra.nome, 120) && PARES.includes(entra.par) && dataValida(entra.nascimento) && !posterior && s.entra_ref.length >= 3;
  add('documento', 'Dados e documento de quem entra', docOk ? 'ok' : 'bloqueio', docOk ? entra.documento
    : posterior ? 'Nascimento depois da data de referência da idade (' + config.dataReferenciaIdade + ')' : 'Nome, par, nascimento e documento');
  const jaNoGrupo = vigentes.some(d => normalizarDocumento(d.documento) === s.entra_ref);
  add('ja_no_grupo', 'Quem entra ainda não está neste grupo', jaNoGrupo ? 'bloqueio' : 'ok');
  const mesma = !sai || sai.par === entra.par;
  add('mesma_funcao', 'Mesma função (peão por peão, prenda por prenda)', mesma ? 'ok' : (regra?.paresIguais ? 'bloqueio' : 'atencao'),
    mesma ? null : `sai ${sai.par}, entra ${entra.par}` + (regra?.paresIguais ? ' · a modalidade exige pares iguais' : ''));
  const outros = mapaConflitos(db, r).get(s.entra_ref) ?? [];
  add('outro_grupo', 'Não está inscrito em outro grupo da mesma categoria', outros.length ? 'bloqueio' : 'ok',
    outros.length ? (revelar ? 'também em ' + outros.map(x => x.entidade).join(', ') : 'consta em outro grupo') : null);
  // Auditoria geral P1-GERAL-02: sem data de referência válida a idade de quem entra não é determinável: bloqueia.
  const idade = dataValida(config.dataReferenciaIdade) ? idadeEm(entra.nascimento, config.dataReferenciaIdade) : null;
  const menor = idade != null && idade < 18, autorizado = anexos.some(a => a.tipo === 'autorizacao_menor');
  add('autorizacao_menor', 'Autorização do responsável (menor de 18)', idade === null || (menor && !autorizado) ? 'bloqueio' : 'ok',
    idade === null ? 'idade indeterminável: a organização precisa definir a data de referência da idade' : menor ? (autorizado ? 'anexada' : 'falta anexar') : null);
  add('prazo', 'Dentro do prazo de substituição', s.fora_do_prazo ? 'atencao' : 'ok',
    s.fora_do_prazo ? 'fora do prazo: só aprova com a justificativa aceita no parecer' : (config.prazos.substituicao ? null : 'sem prazo definido'));
  const { limite } = configSubstituicao(db, r.evento_id), feitas = aprovadasDe(db, r.id);
  const estouro = limite !== null && s.situacao !== 'aprovada' && feitas >= limite;
  add('limite', 'Substituições do grupo' + (limite === null ? ' (sem limite)' : ` (limite ${limite})`), estouro ? 'bloqueio' : 'ok', `${feitas} aprovada(s)`);
  // Auditoria geral P1-GERAL-01: depois da liberação definitiva na portaria a composição do grupo não muda (reabertura
  // formal da liberação não existe; depende de decisão do Will). O pedido pode ser registrado, mas não aprovado.
  const liberado = grupoLiberado(db, r);
  if (liberado || s.situacao === 'em_analise') add('grupo_liberado', 'Grupo ainda não liberado para o tablado na portaria', liberado ? 'bloqueio' : 'ok',
    liberado ? 'liberado em ' + liberado.em + ': a lista do grupo não muda mais' : null);
  const bloqueios = itens.filter(i => i.estado === 'bloqueio').length;
  return { itens, bloqueios, podeAprovar: bloqueios === 0 };
}

function apresentarPedido(db, r, s, config, perfil) {
  const nomeDe = uid => uid ? get(db, 'SELECT nome FROM usuario WHERE id=?', uid)?.nome ?? null : null;
  const aberto = ['em_analise', 'ajuste'].includes(s.situacao);
  return { id: s.id, inscricao_id: s.inscricao_id, sai: { referencia: s.sai_ref, nome: s.sai }, entra: JSON.parse(s.entra), motivo: s.motivo,
    situacao: s.situacao, situacaoNome: ROTULO_SITUACAO[s.situacao], fora_do_prazo: !!s.fora_do_prazo, mensagem: s.mensagem, versao: s.versao,
    sequencia: s.sequencia, criado_em: s.criado_em, criado_por: nomeDe(s.criado_por), decidido_em: s.decidido_em, decidido_por: nomeDe(s.decidido_por),
    anexos: anexosDe(db, s.id), conferencia: aberto || perfil === 'coordenador' ? conferirPedido(db, r, s, config, perfil === 'coordenador') : null };
}

const grupoLiberado = (db, r) => get(db, 'SELECT em FROM f3_portaria_liberacao WHERE inscricao_id=?', r.id);
export const CODIGO_GRUPO_LIBERADO = 'W9_FASE3_GRUPO_LIBERADO';
const exigirAprovada = r => { if (r.situacao !== 'aprovada') fail(409, 'Substituição só em inscrição aprovada; antes disso corrija a própria lista', { code: CODIGO_SUBST }); };
const pedido = (db, u, substId) => {
  const s = get(db, 'SELECT * FROM f3_substituicao WHERE id=? AND evento_id=?', substId, u.evento_id) ?? fail(404, 'Pedido não encontrado');
  return { s, r: linha(db, u, s.inscricao_id) };
};
const exigirVersao = (s, versao) => { if (s.versao !== versao) fail(409, 'O pedido mudou desde a sua leitura; recarregue', { code: CODIGO_CONFLITO, versao: s.versao }); };

// ---------------------------------------------------------------- leitura

export function substituicoesDaInscricao(db, u, inscricaoId, agora = Date.now()) {
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id), prazo = prazoDe(config);
  const pedidos = all(db, 'SELECT * FROM f3_substituicao WHERE inscricao_id=? ORDER BY criado_em DESC, rowid DESC', r.id).map(s => apresentarPedido(db, r, s, config, u.perfil));
  const { limite } = configSubstituicao(db, u.evento_id);
  return { inscricao: { id: r.id, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao },
    vigentes: dancarinosVigentes(db, r).map(d => ({ ...d, referencia: normalizarDocumento(d.documento) })),
    prazo: config.prazos.substituicao, dentroDoPrazo: prazo === null || agora <= prazo, limite, aprovadas: aprovadasDe(db, r.id), pedidos };
}

// Painel da organização (tela 22): todos os pedidos do evento, abertos primeiro.
export function painelSubstituicoes(db, u) {
  coordenacao(u);
  const { config } = exigirConfig(db, u.evento_id);
  const linhas = all(db, `SELECT s.*, e.nome entidade FROM f3_substituicao s JOIN f3_inscricao i ON i.id=s.inscricao_id JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE s.evento_id=? ORDER BY CASE s.situacao WHEN 'em_analise' THEN 0 WHEN 'ajuste' THEN 1 ELSE 2 END, s.criado_em DESC, s.rowid DESC`, u.evento_id);
  const cache = new Map(), insc = idI => cache.get(idI) ?? (cache.set(idI, get(db, 'SELECT * FROM f3_inscricao WHERE id=?', idI)), cache.get(idI));
  const pedidos = linhas.map(s => { const r = insc(s.inscricao_id); return { ...apresentarPedido(db, r, s, config, u.perfil), entidade: s.entidade, modalidade: r.modalidade, categoria: r.categoria }; });
  const contagem = { em_analise: 0, ajuste: 0, aprovada: 0, cancelada: 0 };
  pedidos.forEach(p => { contagem[p.situacao]++; });
  return { contagem, config: configSubstituicao(db, u.evento_id), prazo: config.prazos.substituicao, pedidos };
}

// ---------------------------------------------------------------- entidade: pedir e cancelar

// b = { sai, entra: {nome, par, nascimento, documento}, motivo, anexos: [{tipo, nome, mime, conteudo}] }
export function pedirSubstituicao(db, u, inscricaoId, b, agora = Date.now()) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['sai', 'entra', 'motivo', 'anexos']), 400, 'Informe sai, entra, motivo e anexos');
  ensure(chavesExatas(b.entra, ['nome', 'par', 'nascimento', 'documento']), 400, 'Quem entra: nome, par, nascimento e documento');
  const entra = { nome: String(b.entra.nome ?? '').trim(), par: b.entra.par, nascimento: String(b.entra.nascimento ?? '').trim(), documento: String(b.entra.documento ?? '').trim() };
  ensure(texto(entra.nome, 120) && PARES.includes(entra.par) && dataValida(entra.nascimento) && entra.documento.length <= 30 && normalizarDocumento(entra.documento).length >= 3,
    400, 'Quem entra: nome, par (peão ou prenda), nascimento (AAAA-MM-DD) e documento são obrigatórios');
  ensure(texto(b.motivo, 500, 5), 400, 'Escreva o motivo da substituição (5 a 500 caracteres)');
  ensure(Array.isArray(b.anexos) && b.anexos.length <= 2, 400, 'No máximo dois anexos: comprovante do motivo e autorização do responsável');
  const tipos = new Set();
  const arquivos = b.anexos.map(a => {
    ensure(chavesExatas(a, ['tipo', 'nome', 'mime', 'conteudo']) && ['comprovante', 'autorizacao_menor'].includes(a.tipo) && !tipos.has(a.tipo) && nomeArquivo(a.nome), 400, 'Anexo inválido ou repetido');
    tipos.add(a.tipo);
    return { tipo: a.tipo, nome: a.nome.trim(), mime: a.mime, buf: decodificarArquivo(a.mime, a.conteudo) };
  });
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  exigirAprovada(r);
  ensure(!(dataValida(config.dataReferenciaIdade) && nascimentoPosterior(entra.nascimento, config.dataReferenciaIdade)), 400,
    'Quem entra: nascimento depois da data de referência da idade (' + config.dataReferenciaIdade + ')');
  const saiRef = normalizarDocumento(b.sai), entraRef = normalizarDocumento(entra.documento);
  const sai = dancarinosVigentes(db, r).find(d => normalizarDocumento(d.documento) === saiRef) ?? fail(400, 'Quem sai precisa estar na lista atual do grupo');
  ensure(saiRef !== entraRef, 400, 'Quem entra precisa ser outra pessoa');
  const abertos = all(db, "SELECT * FROM f3_substituicao WHERE inscricao_id=? AND sai_ref=? AND situacao IN ('em_analise','ajuste')", r.id, saiRef);
  if (abertos.some(x => x.situacao === 'em_analise')) fail(409, 'Já há um pedido em análise para este dançarino', { code: CODIGO_SUBST });
  const t = now();
  for (const x of abertos) { // pedido em ajuste é substituído pelo novo
    db.prepare("UPDATE f3_substituicao SET situacao='cancelada', mensagem=?, versao=versao+1, decidido_por=?, decidido_em=? WHERE id=?")
      .run((x.mensagem ? x.mensagem + ' · ' : '') + 'substituído por novo pedido', u.id, t, x.id);
    historico(db, u, r.id, 'substituicao_cancelada', { substituicao_id: x.id, motivo: 'novo pedido' });
  }
  const prazo = prazoDe(config), fora = prazo !== null && agora > prazo ? 1 : 0, novo = id();
  db.prepare(`INSERT INTO f3_substituicao(id,evento_id,inscricao_id,sai_ref,sai,entra,entra_ref,motivo,situacao,fora_do_prazo,mensagem,versao,sequencia,criado_por,criado_em)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(novo, u.evento_id, r.id, saiRef, sai.nome, JSON.stringify(entra), entraRef, b.motivo.trim(), 'em_analise', fora, null, 1, null, u.id, t);
  for (const a of arquivos) db.prepare('INSERT INTO f3_substituicao_anexo VALUES(?,?,?,?,?,?,?,?,?)').run(id(), novo, a.tipo, a.nome, a.mime, a.buf.length, digest(a.buf), a.buf, t);
  historico(db, u, r.id, 'substituicao_pedida', { substituicao_id: novo, sai: saiRef, entra: entraRef, fora_do_prazo: !!fora, anexos: arquivos.map(a => ({ tipo: a.tipo, sha256: digest(a.buf) })) });
  return apresentarPedido(db, r, get(db, 'SELECT * FROM f3_substituicao WHERE id=?', novo), config, u.perfil);
}

export function cancelarSubstituicao(db, u, substId, b) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['versao']), 400, 'Informe a versao');
  const { s, r } = pedido(db, u, substId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(s, b.versao);
  if (!['em_analise', 'ajuste'].includes(s.situacao)) fail(409, 'Pedido já decidido', { code: CODIGO_SUBST });
  db.prepare("UPDATE f3_substituicao SET situacao='cancelada', versao=versao+1, decidido_por=?, decidido_em=? WHERE id=?").run(u.id, now(), s.id);
  historico(db, u, r.id, 'substituicao_cancelada', { substituicao_id: s.id, motivo: 'entidade' });
  return apresentarPedido(db, r, get(db, 'SELECT * FROM f3_substituicao WHERE id=?', s.id), config, u.perfil);
}

// ---------------------------------------------------------------- organização: pedir ajuste e aprovar

export function pedirAjuste(db, u, substId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'mensagem']), 400, 'Informe versao e mensagem');
  ensure(texto(b.mensagem, 2000, 5), 400, 'Escreva o que a entidade precisa ajustar (5 a 2000 caracteres)');
  const { s, r } = pedido(db, u, substId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(s, b.versao);
  if (s.situacao !== 'em_analise') fail(409, 'Só se pede ajuste de pedido em análise', { code: CODIGO_SUBST });
  db.prepare("UPDATE f3_substituicao SET situacao='ajuste', mensagem=?, versao=versao+1, decidido_por=?, decidido_em=? WHERE id=?").run(b.mensagem.trim(), u.id, now(), s.id);
  historico(db, u, r.id, 'substituicao_ajuste', { substituicao_id: s.id, mensagem: b.mensagem.trim() });
  return apresentarPedido(db, r, get(db, 'SELECT * FROM f3_substituicao WHERE id=?', s.id), config, u.perfil);
}

// Aprova: troca o dançarino na lista vigente (sequencia), registra quem saiu e quem entrou, atualiza os crachás emitidos.
export function aprovarSubstituicao(db, u, substId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'mensagem']), 400, 'Informe versao e mensagem (ou vazio)');
  ensure(b.mensagem === null || texto(b.mensagem, 2000), 400, 'Parecer com até 2000 caracteres');
  const { s, r } = pedido(db, u, substId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(s, b.versao); exigirAprovada(r);
  if (s.situacao !== 'em_analise') fail(409, 'Só se aprova pedido em análise', { code: CODIGO_SUBST });
  if (grupoLiberado(db, r)) fail(409, 'Grupo já liberado para o tablado na portaria: a substituição não pode mais ser aprovada (peça ajuste ou a entidade cancela)', { code: CODIGO_GRUPO_LIBERADO });
  const c = conferirPedido(db, r, s, config, true);
  if (!c.podeAprovar) fail(422, 'Há itens bloqueantes na conferência do pedido: peça ajuste à entidade', { code: CODIGO_SUBST, detalhes: c.itens.filter(i => i.estado === 'bloqueio') });
  const mensagem = b.mensagem?.trim() || null;
  if (s.fora_do_prazo && !(mensagem && mensagem.length >= 5)) fail(422, 'Pedido fora do prazo: registre no parecer a justificativa aceita (mínimo 5 caracteres)', { code: CODIGO_SUBST });
  const sequencia = aprovadasDe(db, r.id) + 1, t = now();
  db.prepare("UPDATE f3_substituicao SET situacao='aprovada', mensagem=?, versao=versao+1, sequencia=?, decidido_por=?, decidido_em=? WHERE id=?").run(mensagem, sequencia, u.id, t, s.id);
  const crachas = sincronizarCrachas(db, u, r, 'substituição ' + sequencia);
  historico(db, u, r.id, 'substituicao_aprovada', { substituicao_id: s.id, sequencia, sai: { referencia: s.sai_ref, nome: s.sai }, entra: { referencia: s.entra_ref, nome: JSON.parse(s.entra).nome },
    fora_do_prazo: !!s.fora_do_prazo, parecer: mensagem, crachas });
  return apresentarPedido(db, r, get(db, 'SELECT * FROM f3_substituicao WHERE id=?', s.id), config, u.perfil);
}

// Download de anexo do pedido: entidade dona ou organização.
export function baixarAnexoSubstituicao(db, u, anexoId) {
  const a = get(db, `SELECT a.*, s.inscricao_id FROM f3_substituicao_anexo a JOIN f3_substituicao s ON s.id=a.substituicao_id WHERE a.id=? AND s.evento_id=?`, anexoId, u.evento_id) ?? fail(404, 'Anexo não encontrado');
  linha(db, u, a.inscricao_id);
  if (digest(Buffer.from(a.conteudo)) !== a.sha256) fail(409, 'Anexo adulterado', { code: 'W9_FASE3_ANEXO_INVALIDO' });
  return { nome: a.nome, mime: a.mime, conteudo: Buffer.from(a.conteudo) };
}
