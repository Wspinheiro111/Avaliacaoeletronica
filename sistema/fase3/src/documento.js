// Etapa 3C: documentos do grupo (tela 23). A entidade envia; a organização (coordenação) aprova ou devolve com parecer.
// Cada envio é uma versão imutável guardada com sha256; nada é apagado. Toda ação grava no histórico f3_historico.
// Por decisão do Will (12/12/2026), o único documento por enquanto é o cartão tradicionalista; a pesquisa de indumentária
// é só do ENART e não entra no sistema agora. A coordenação aprova. O catálogo fica numa tabela para crescer sem mudar o fluxo.
import { digest, id, now } from '../../fase1/src/fase1-db.js';
import { fail, ensure } from './erros.js';
import { decodificarArquivo, linha, historico, exigirConfig, coordenacao, CODIGO_CONFLITO } from './inscricao.js';

export const TIPOS = {
  cartao_tradicionalista: { nome: 'Cartão tradicionalista dos integrantes', aprova: 'Coordenação' },
};
// Por modalidade: [tipo, obrigatório].
export const CATALOGO = {
  dancas_tradicionais: [['cartao_tradicionalista', true]],
  entrada_saida: [['cartao_tradicionalista', true]],
  dancas_salao: [['cartao_tradicionalista', true]],
};
export const CODIGO_DOC_SITUACAO = 'W9_FASE3_DOCUMENTO_SITUACAO';

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const texto = (v, max, min = 1) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

const catalogoDe = r => (CATALOGO[r.modalidade] ?? []).map(([tipo, obrigatorio]) => ({ tipo, obrigatorio, ...TIPOS[tipo] }));
const itemDe = (r, tipo) => catalogoDe(r).find(i => i.tipo === tipo) ?? fail(404, 'Documento não previsto para esta modalidade');
const situacaoDe = (db, inscricaoId, tipo) => get(db, 'SELECT * FROM f3_documento_situacao WHERE inscricao_id=? AND tipo=?', inscricaoId, tipo);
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
const gravarSituacao = (db, u, r, tipo, s, campos) => {
  const agora = now();
  if (!s) {
    db.prepare('INSERT INTO f3_documento_situacao(inscricao_id,tipo,evento_id,situacao,documento_id,versao,parecer,decidido_por,decidido_em,atualizado_em) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(r.id, tipo, u.evento_id, campos.situacao, campos.documento_id ?? null, 1, campos.parecer ?? null, campos.decidido_por ?? null, campos.decidido_em ?? null, agora);
  } else {
    db.prepare('UPDATE f3_documento_situacao SET situacao=?, documento_id=?, versao=versao+1, parecer=?, decidido_por=?, decidido_em=?, atualizado_em=? WHERE inscricao_id=? AND tipo=?')
      .run(campos.situacao, campos.documento_id === undefined ? s.documento_id : campos.documento_id, campos.parecer ?? null, campos.decidido_por ?? null, campos.decidido_em ?? null, agora, r.id, tipo);
  }
};

const envios = (db, inscricaoId, tipo) => all(db, 'SELECT id,numero,nome,mime,tamanho,sha256,criado_em FROM f3_documento WHERE inscricao_id=? AND tipo=? ORDER BY numero DESC', inscricaoId, tipo);

function apresentar(db, u, r) {
  const entidade = get(db, 'SELECT nome,cidade,regiao FROM f3_entidade WHERE id=?', r.entidade_id);
  const itens = catalogoDe(r).map(i => {
    const s = situacaoDe(db, r.id, i.tipo);
    const decididoPor = s?.decidido_por ? get(db, 'SELECT nome FROM usuario WHERE id=?', s.decidido_por)?.nome ?? null : null;
    return { tipo: i.tipo, nome: i.nome, aprova: i.aprova, obrigatorio: i.obrigatorio, situacao: s?.situacao ?? 'faltando', versao: s?.versao ?? 0,
      documento_id: s?.documento_id ?? null, parecer: s?.parecer ?? null, decidido_em: s?.decidido_em ?? null, decidido_por: decididoPor, envios: envios(db, r.id, i.tipo) };
  });
  const faltam = itens.filter(i => i.obrigatorio && i.situacao !== 'aprovado').length;
  return { inscricao: { id: r.id, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao, entidade: entidade?.nome ?? null, cidade: entidade?.cidade ?? null, regiao: entidade?.regiao ?? null },
    itens, completo: faltam === 0, faltam_obrigatorios: faltam };
}

export function documentosDaInscricao(db, u, inscricaoId) {
  const r = linha(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  return apresentar(db, u, r);
}

// Entidade envia (ou reenvia) um documento. Novo envio volta a "em análise".
export function enviarDocumento(db, u, inscricaoId, tipo, b) {
  if (u.perfil !== 'entidade') fail(403, 'Somente a entidade');
  ensure(chavesExatas(b, ['nome', 'mime', 'conteudo', 'versao']), 400, 'Informe nome, mime, conteudo e versao');
  ensure(texto(b.nome, 120) && !/[\\/\u0000-\u001f]/.test(b.nome), 400, 'Nome de arquivo inválido');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao === 'aprovado') fail(409, 'Documento aprovado não pode ser trocado', { code: CODIGO_DOC_SITUACAO });
  const buf = decodificarArquivo(b.mime, b.conteudo), novo = id(), hash = digest(buf);
  const numero = (get(db, 'SELECT MAX(numero) n FROM f3_documento WHERE inscricao_id=? AND tipo=?', r.id, tipo).n ?? 0) + 1;
  db.prepare('INSERT INTO f3_documento(id,evento_id,inscricao_id,tipo,numero,nome,mime,tamanho,sha256,conteudo,usuario_id,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, r.id, tipo, numero, b.nome.trim(), b.mime, buf.length, hash, buf, u.id, now());
  gravarSituacao(db, u, r, tipo, s, { situacao: 'em_analise', documento_id: novo });
  historico(db, u, r.id, 'documento_enviado', { tipo, documento_id: novo, numero, sha256: hash, tamanho: buf.length });
  return apresentar(db, u, r);
}

// Organização devolve com parecer (o que corrigir).
export function devolverDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'parecer']), 400, 'Informe versao e parecer');
  ensure(texto(b.parecer, 2000, 5), 400, 'Escreva o que a entidade precisa corrigir (5 a 2000 caracteres)');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao !== 'em_analise') fail(409, 'Só se devolve documento em análise', { code: CODIGO_DOC_SITUACAO });
  gravarSituacao(db, u, r, tipo, s, { situacao: 'devolvido', parecer: b.parecer.trim(), decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_devolvido', { tipo, documento_id: s.documento_id, parecer: b.parecer.trim() });
  return apresentar(db, u, r);
}

// Organização aprova a versão em análise (a que está na tela). Parecer opcional fica registrado.
export function aprovarDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'documento_id', 'parecer']), 400, 'Informe versao, documento_id e parecer (ou vazio)');
  ensure(b.parecer === null || texto(b.parecer, 2000), 400, 'Parecer com até 2000 caracteres');
  const r = inscricaoComDocumentos(db, u, inscricaoId); exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao !== 'em_analise') fail(409, 'Só se aprova documento em análise', { code: CODIGO_DOC_SITUACAO });
  if (s.documento_id !== b.documento_id) fail(409, 'A entidade enviou outra versão; recarregue', { code: CODIGO_CONFLITO, versao: s.versao });
  const doc = get(db, 'SELECT sha256 FROM f3_documento WHERE id=?', s.documento_id);
  gravarSituacao(db, u, r, tipo, s, { situacao: 'aprovado', parecer: b.parecer?.trim() || null, decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_aprovado', { tipo, documento_id: s.documento_id, sha256: doc.sha256, parecer: b.parecer?.trim() || null });
  return apresentar(db, u, r);
}

// Painel da organização (tela 23): situação dos documentos de todas as inscrições enviadas do evento.
export function painelDocumentos(db, u) {
  coordenacao(u);
  exigirConfig(db, u.evento_id);
  const linhas = all(db, `SELECT i.*, e.nome entidade, e.cidade, e.regiao FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE i.evento_id=? AND i.situacao<>'rascunho' ORDER BY e.nome, i.modalidade, i.categoria`, u.evento_id);
  const contagem = { faltando: 0, em_analise: 0, devolvido: 0, aprovado: 0 };
  const inscricoes = linhas.map(r => {
    const itens = catalogoDe(r).map(i => ({ tipo: i.tipo, obrigatorio: i.obrigatorio, situacao: situacaoDe(db, r.id, i.tipo)?.situacao ?? 'faltando' }));
    itens.forEach(i => { contagem[i.situacao]++; });
    return { id: r.id, entidade: r.entidade, cidade: r.cidade, regiao: r.regiao, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao,
      itens, em_analise: itens.filter(i => i.situacao === 'em_analise').length, faltam_obrigatorios: itens.filter(i => i.obrigatorio && i.situacao !== 'aprovado').length };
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
