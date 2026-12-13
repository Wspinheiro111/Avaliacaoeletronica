// Etapa 3C: documentos do grupo (tela 23). A entidade envia; a organização (coordenação) aprova ou devolve com parecer.
// Por decisão do Will (12/12/2026), o único documento por enquanto é o cartão tradicionalista, UM POR DANÇARINO, com os
// dados dele e o número dele junto ao MTG. A pesquisa de indumentária é só do ENART e não entra no sistema agora.
// Cada envio é uma versão imutável guardada com sha256; nada é apagado. Toda ação grava no histórico f3_historico.
// O dançarino é identificado pelo documento informado na inscrição (normalizado), como na autorização de menor da 3A.
// Reauditoria P2-GERAL-08: o cartão (envios e situação) é guardado pela CHAVE DE IDENTIDADE (documento + nome + nascimento,
// chaveIdentidade). Se a lista vigente mudar o nome ou o nascimento de quem tem aquele documento, a tela procura a chave
// nova: o cartão volta a "faltando" e a aprovação anterior continua guardada, sem valer para a pessoa nova. Na API,
// `referencia` continua sendo o documento normalizado; `reconferir` avisa que há cartão de dados anteriores.
// Reauditoria 3, P2-GERAL-08: cada item traz `identidade` (a chave que a tela mostrou). Envio e devolução exigem essa
// identidade e a conferem na mesma transação: se os dados do dançarino mudaram depois da leitura, a ação dá 409
// (W9_FASE3_IDENTIDADE_MUDOU) em vez de cair na pessoa nova. Situações antigas guardadas só pelo documento (antes da
// chave de identidade) não são associadas a ninguém: aparecem como "faltando" com `reconferir`, para novo envio e análise.
import { digest, id, now } from '../../fase1/src/fase1-db.js';
import { fail, ensure } from './erros.js';
import { normalizarDocumento, chaveIdentidade } from './conferencia.js';
import { dancarinosVigentes } from './vigente.js';
import { decodificarArquivo, linha, historico, exigirConfig, coordenacao, CODIGO_CONFLITO } from './inscricao.js';

export const TIPOS = {
  cartao_tradicionalista: { nome: 'Cartão tradicionalista', aprova: 'Coordenação', porDancarino: true },
};
export const CODIGO_DOC_SITUACAO = 'W9_FASE3_DOCUMENTO_SITUACAO';
export const CODIGO_IDENTIDADE = 'W9_FASE3_IDENTIDADE_MUDOU';
const NUMERO_MTG = /^[0-9A-Za-z][0-9A-Za-z./-]{0,29}$/;

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const texto = (v, max, min = 1) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

const exigirTipo = tipo => TIPOS[tipo] ?? fail(404, 'Documento não previsto');
// Dançarinos atuais da inscrição: a lista pode mudar numa inscrição devolvida ou numa substituição aprovada (3D).
const dancarinosDe = (db, r) => dancarinosVigentes(db, r).map(d => ({ referencia: normalizarDocumento(d.documento), chave: chaveIdentidade(d), nome: d.nome, documento: d.documento })).filter(d => d.referencia);
const exigirDancarino = (db, r, referencia) => {
  const ref = normalizarDocumento(referencia);
  return dancarinosDe(db, r).find(d => d.referencia === ref) ?? fail(404, 'Dançarino não encontrado nesta inscrição');
};
// A ação vale só para a identidade que a tela mostrou (P2-GERAL-08, rodada 3).
const exigirIdentidade = (d, identidade) => {
  ensure(typeof identidade === 'string' && identidade.length > 0 && identidade.length <= 200, 400, 'Informe a identidade do dançarino mostrada na tela');
  if (identidade !== d.chave) fail(409, 'Os dados deste dançarino mudaram desde a sua leitura; recarregue e confira', { code: CODIGO_IDENTIDADE, identidade: d.chave });
};
const situacaoDe = (db, inscricaoId, tipo, referencia) => get(db, 'SELECT * FROM f3_documento_situacao WHERE inscricao_id=? AND tipo=? AND referencia=?', inscricaoId, tipo, referencia);
const exigirVersao = (s, versao) => {
  const atual = s?.versao ?? 0;
  if (versao !== atual) fail(409, 'O documento mudou desde a sua leitura; recarregue', { code: CODIGO_CONFLITO, versao: atual });
};
// Documentos só depois que a inscrição foi enviada (não em rascunho).
const inscricaoComDocumentos = (db, u, inscricaoId) => {
  const r = linha(db, u, inscricaoId);
  if (r.situacao === 'rascunho') fail(409, 'Envie a inscrição antes de mandar os documentos', { code: CODIGO_DOC_SITUACAO });
  return r;
};
const gravarSituacao = (db, u, r, tipo, ref, s, campos) => {
  const agora = now();
  if (!s) {
    db.prepare('INSERT INTO f3_documento_situacao(inscricao_id,tipo,referencia,evento_id,situacao,documento_id,versao,parecer,decidido_por,decidido_em,atualizado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(r.id, tipo, ref, u.evento_id, campos.situacao, campos.documento_id, 1, campos.parecer ?? null, campos.decidido_por ?? null, campos.decidido_em ?? null, agora);
  } else {
    db.prepare('UPDATE f3_documento_situacao SET situacao=?, documento_id=?, versao=versao+1, parecer=?, decidido_por=?, decidido_em=?, atualizado_em=? WHERE inscricao_id=? AND tipo=? AND referencia=?')
      .run(campos.situacao, campos.documento_id ?? s.documento_id, campos.parecer ?? null, campos.decidido_por ?? null, campos.decidido_em ?? null, agora, r.id, tipo, ref);
  }
};
const envios = (db, inscricaoId, tipo, ref) => all(db, 'SELECT id,numero,numero_mtg,nome,mime,tamanho,sha256,criado_em FROM f3_documento WHERE inscricao_id=? AND tipo=? AND referencia=? ORDER BY numero DESC', inscricaoId, tipo, ref);

// Há cartão deste documento guardado com OUTRA identidade (dados anteriores do dançarino)?
// Também conta a situação legada guardada só pelo documento (sem chave de identidade): exige reconferência.
const anteriores = (db, inscricaoId, tipo, d) => !!get(db, "SELECT 1 FROM f3_documento_situacao WHERE inscricao_id=? AND tipo=? AND (referencia LIKE ? OR referencia=?) AND referencia<>? LIMIT 1", inscricaoId, tipo, d.referencia + '~%', d.referencia, d.chave);
function itensDe(db, r) {
  return Object.entries(TIPOS).flatMap(([tipo, t]) => dancarinosDe(db, r).map(d => {
    const s = situacaoDe(db, r.id, tipo, d.chave), lista = envios(db, r.id, tipo, d.chave);
    const atual = s ? lista.find(v => v.id === s.documento_id) : null;
    return { tipo, nome: t.nome, aprova: t.aprova, referencia: d.referencia, identidade: d.chave, dancarino: d.nome, documento: d.documento,
      numero_mtg: atual?.numero_mtg ?? null, situacao: s?.situacao ?? 'faltando', versao: s?.versao ?? 0, documento_id: s?.documento_id ?? null,
      parecer: s?.parecer ?? null, decidido_em: s?.decidido_em ?? null, reconferir: anteriores(db, r.id, tipo, d),
      decidido_por: s?.decidido_por ? get(db, 'SELECT nome FROM usuario WHERE id=?', s.decidido_por)?.nome ?? null : null, envios: lista };
  }));
}
function apresentar(db, r) {
  const entidade = get(db, 'SELECT nome,cidade,regiao FROM f3_entidade WHERE id=?', r.entidade_id);
  const itens = itensDe(db, r), faltam = itens.filter(i => i.situacao !== 'aprovado').length;
  return { inscricao: { id: r.id, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao, entidade: entidade?.nome ?? null, cidade: entidade?.cidade ?? null, regiao: entidade?.regiao ?? null },
    itens, completo: itens.length > 0 && faltam === 0, faltam_aprovar: faltam };
}

export function documentosDaInscricao(db, u, inscricaoId) {
  const r = linha(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  return apresentar(db, r);
}

// Entidade envia (ou reenvia) o cartão de um dançarino, com o número dele no MTG. Novo envio volta a "em análise".
export function enviarDocumento(db, u, inscricaoId, tipo, b) {
  if (u.perfil !== 'entidade') fail(403, 'Somente a entidade');
  exigirTipo(tipo);
  ensure(chavesExatas(b, ['referencia', 'identidade', 'numero_mtg', 'nome', 'mime', 'conteudo', 'versao']), 400, 'Informe referencia, identidade, numero_mtg, nome, mime, conteudo e versao');
  ensure(typeof b.numero_mtg === 'string' && NUMERO_MTG.test(b.numero_mtg.trim()), 400, 'Número no MTG: 1 a 30 caracteres (letras, números, ponto, barra ou hífen)');
  ensure(texto(b.nome, 120) && !/[\\/\u0000-\u001f]/.test(b.nome), 400, 'Nome de arquivo inválido');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  const d = exigirDancarino(db, r, b.referencia);
  exigirIdentidade(d, b.identidade);
  const s = situacaoDe(db, r.id, tipo, d.chave);
  exigirVersao(s, b.versao);
  if (s?.situacao === 'aprovado') fail(409, 'Cartão aprovado não pode ser trocado', { code: CODIGO_DOC_SITUACAO });
  const buf = decodificarArquivo(b.mime, b.conteudo), novo = id(), hash = digest(buf), mtg = b.numero_mtg.trim();
  const numero = (get(db, 'SELECT MAX(numero) n FROM f3_documento WHERE inscricao_id=? AND tipo=? AND referencia=?', r.id, tipo, d.chave).n ?? 0) + 1;
  db.prepare('INSERT INTO f3_documento(id,evento_id,inscricao_id,tipo,referencia,numero,numero_mtg,nome,mime,tamanho,sha256,conteudo,usuario_id,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, r.id, tipo, d.chave, numero, mtg, b.nome.trim(), b.mime, buf.length, hash, buf, u.id, now());
  gravarSituacao(db, u, r, tipo, d.chave, s, { situacao: 'em_analise', documento_id: novo });
  historico(db, u, r.id, 'documento_enviado', { tipo, referencia: d.referencia, chave: d.chave, numero_mtg: mtg, documento_id: novo, numero, sha256: hash, tamanho: buf.length });
  return apresentar(db, r);
}

// Organização devolve com parecer (o que corrigir).
export function devolverDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u); exigirTipo(tipo);
  ensure(chavesExatas(b, ['referencia', 'identidade', 'versao', 'parecer']), 400, 'Informe referencia, identidade, versao e parecer');
  ensure(texto(b.parecer, 2000, 5), 400, 'Escreva o que a entidade precisa corrigir (5 a 2000 caracteres)');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  const d = exigirDancarino(db, r, b.referencia);
  exigirIdentidade(d, b.identidade);
  const s = situacaoDe(db, r.id, tipo, d.chave);
  exigirVersao(s, b.versao);
  if (s?.situacao !== 'em_analise') fail(409, 'Só se devolve documento em análise', { code: CODIGO_DOC_SITUACAO });
  gravarSituacao(db, u, r, tipo, d.chave, s, { situacao: 'devolvido', parecer: b.parecer.trim(), decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_devolvido', { tipo, referencia: d.referencia, chave: d.chave, documento_id: s.documento_id, parecer: b.parecer.trim() });
  return apresentar(db, r);
}

// Organização aprova a versão em análise (a que está na tela). Parecer opcional fica registrado.
export function aprovarDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u); exigirTipo(tipo);
  ensure(chavesExatas(b, ['referencia', 'versao', 'documento_id', 'parecer']), 400, 'Informe referencia, versao, documento_id e parecer (ou vazio)');
  ensure(b.parecer === null || texto(b.parecer, 2000), 400, 'Parecer com até 2000 caracteres');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  const d = exigirDancarino(db, r, b.referencia), s = situacaoDe(db, r.id, tipo, d.chave);
  exigirVersao(s, b.versao);
  if (s?.situacao !== 'em_analise') fail(409, 'Só se aprova documento em análise', { code: CODIGO_DOC_SITUACAO });
  if (s.documento_id !== b.documento_id) fail(409, 'A entidade enviou outra versão; recarregue', { code: CODIGO_CONFLITO, versao: s.versao });
  const doc = get(db, 'SELECT sha256, numero_mtg FROM f3_documento WHERE id=?', s.documento_id);
  gravarSituacao(db, u, r, tipo, d.chave, s, { situacao: 'aprovado', parecer: b.parecer?.trim() || null, decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_aprovado', { tipo, referencia: d.referencia, chave: d.chave, numero_mtg: doc.numero_mtg, documento_id: s.documento_id, sha256: doc.sha256, parecer: b.parecer?.trim() || null });
  return apresentar(db, r);
}

// Painel da organização (tela 23): situação dos cartões de todas as inscrições enviadas do evento.
export function painelDocumentos(db, u) {
  coordenacao(u);
  exigirConfig(db, u.evento_id);
  const linhas = all(db, `SELECT i.*, e.nome entidade, e.cidade, e.regiao FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE i.evento_id=? AND i.situacao<>'rascunho' ORDER BY e.nome, i.modalidade, i.categoria`, u.evento_id);
  const contagem = { faltando: 0, em_analise: 0, devolvido: 0, aprovado: 0 };
  const inscricoes = linhas.map(r => {
    const itens = itensDe(db, r);
    itens.forEach(i => { contagem[i.situacao]++; });
    return { id: r.id, entidade: r.entidade, cidade: r.cidade, regiao: r.regiao, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao,
      total: itens.length, em_analise: itens.filter(i => i.situacao === 'em_analise').length, faltam_aprovar: itens.filter(i => i.situacao !== 'aprovado').length };
  });
  return { contagem, tipos: TIPOS, inscricoes };
}

// Download de uma versão: entidade dona ou organização.
export function baixarDocumento(db, u, documentoId) {
  const d = get(db, 'SELECT * FROM f3_documento WHERE id=? AND evento_id=?', documentoId, u.evento_id) ?? fail(404, 'Documento não encontrado');
  linha(db, u, d.inscricao_id);
  if (digest(Buffer.from(d.conteudo)) !== d.sha256) fail(409, 'Documento adulterado', { code: 'W9_FASE3_DOCUMENTO_INVALIDO' });
  return { nome: d.nome, mime: d.mime, conteudo: Buffer.from(d.conteudo) };
}
