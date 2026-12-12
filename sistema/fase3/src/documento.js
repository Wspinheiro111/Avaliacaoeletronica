// Etapa 3C: documentos do grupo (tela 23). A entidade envia; a organização (coordenação) aprova ou devolve com parecer.
// Cada envio é uma versão imutável guardada com sha256; nada é apagado. Toda ação grava no histórico f3_historico.
// O catálogo abaixo (quais documentos cada modalidade pede e quais são opcionais) é a leitura provisória da especificação
// e do protótipo: está marcado "a confirmar com a comissão" na documentação da etapa.
// Os descontos ligados a documentos (letras, ritmo fora da lista) NÃO são aplicados aqui: continuam no motor da fase 1.
import { digest, id, now } from '../../fase1/src/fase1-db.js';
import { fail, ensure } from './erros.js';
import { decodificarArquivo, linha, historico, exigirConfig, coordenacao, CODIGO_CONFLITO, CODIGO_PRAZO } from './inscricao.js';

// quesito: perfil de avaliador que pode ler o documento já aprovado (null: só organização e entidade).
export const TIPOS = {
  pesquisa_indumentaria: { nome: 'Pesquisa de indumentária', aprova: 'Comissão de indumentária', quesito: 'indumentaria' },
  proposta_entrada: { nome: 'Proposta coreográfica da entrada', aprova: 'Comissão de entrada e saída', quesito: 'entrada' },
  proposta_saida: { nome: 'Proposta coreográfica da saída', aprova: 'Comissão de entrada e saída', quesito: 'saida' },
  letras_musicas: { nome: 'Cópia das letras das músicas', aprova: 'Comissão musical', quesito: 'musica' },
  pedido_ritmo: { nome: 'Pedido de ritmo ou instrumento fora da lista', aprova: 'Comissão musical', quesito: 'musica' },
  termo_objetos: { nome: 'Termo de responsabilidade de objetos e alegorias', aprova: 'Coordenação', quesito: null },
};
// Por modalidade: [tipo, obrigatório]. Opcional aceita "não se aplica".
export const CATALOGO = {
  dancas_tradicionais: [['pesquisa_indumentaria', true], ['letras_musicas', true], ['pedido_ritmo', false], ['termo_objetos', false]],
  entrada_saida: [['proposta_entrada', true], ['proposta_saida', true], ['termo_objetos', false]],
  dancas_salao: [['termo_objetos', false]],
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
// Prazo: o de "entrega da pesquisa de indumentária" da configuração vale para todos os documentos (a confirmar).
// Documento devolvido pode ser reenviado depois do prazo, porque a devolução foi da organização.
const exigirPrazo = (config, s, agora) => {
  const prazo = config.prazos.pesquisaIndumentaria;
  if (prazo && agora > Date.parse(prazo) && s?.situacao !== 'devolvido') fail(409, 'Prazo de entrega dos documentos encerrado', { code: CODIGO_PRAZO });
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

function apresentar(db, u, r, config) {
  const entidade = get(db, 'SELECT nome,cidade,regiao FROM f3_entidade WHERE id=?', r.entidade_id);
  const itens = catalogoDe(r).map(i => {
    const s = situacaoDe(db, r.id, i.tipo);
    const decididoPor = s?.decidido_por ? get(db, 'SELECT nome FROM usuario WHERE id=?', s.decidido_por)?.nome ?? null : null;
    return { tipo: i.tipo, nome: i.nome, aprova: i.aprova, obrigatorio: i.obrigatorio, situacao: s?.situacao ?? 'faltando', versao: s?.versao ?? 0,
      documento_id: s?.documento_id ?? null, parecer: s?.parecer ?? null, decidido_em: s?.decidido_em ?? null, decidido_por: decididoPor, envios: envios(db, r.id, i.tipo) };
  });
  const faltam = itens.filter(i => i.obrigatorio && i.situacao !== 'aprovado').length;
  return { inscricao: { id: r.id, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao, entidade: entidade?.nome ?? null, cidade: entidade?.cidade ?? null, regiao: entidade?.regiao ?? null },
    prazo: config.prazos.pesquisaIndumentaria, itens, completo: faltam === 0, faltam_obrigatorios: faltam };
}

export function documentosDaInscricao(db, u, inscricaoId) {
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  return apresentar(db, u, r, config);
}

// Entidade envia (ou reenvia) um documento. Novo envio volta a "em análise".
export function enviarDocumento(db, u, inscricaoId, tipo, b, agora = Date.now()) {
  if (u.perfil !== 'entidade') fail(403, 'Somente a entidade');
  ensure(chavesExatas(b, ['nome', 'mime', 'conteudo', 'versao']), 400, 'Informe nome, mime, conteudo e versao');
  ensure(texto(b.nome, 120) && !/[\\/\u0000-\u001f]/.test(b.nome), 400, 'Nome de arquivo inválido');
  const r = inscricaoComDocumentos(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao === 'aprovado') fail(409, 'Documento aprovado não pode ser trocado', { code: CODIGO_DOC_SITUACAO });
  exigirPrazo(config, s, agora);
  const buf = decodificarArquivo(b.mime, b.conteudo), novo = id(), hash = digest(buf);
  const numero = (get(db, 'SELECT MAX(numero) n FROM f3_documento WHERE inscricao_id=? AND tipo=?', r.id, tipo).n ?? 0) + 1;
  db.prepare('INSERT INTO f3_documento(id,evento_id,inscricao_id,tipo,numero,nome,mime,tamanho,sha256,conteudo,usuario_id,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, r.id, tipo, numero, b.nome.trim(), b.mime, buf.length, hash, buf, u.id, now());
  gravarSituacao(db, u, r, tipo, s, { situacao: 'em_analise', documento_id: novo });
  historico(db, u, r.id, 'documento_enviado', { tipo, documento_id: novo, numero, sha256: hash, tamanho: buf.length });
  return apresentar(db, u, r, config);
}

// Entidade declara que um documento opcional não se aplica ao grupo.
export function declararNaoSeAplica(db, u, inscricaoId, tipo, b, agora = Date.now()) {
  if (u.perfil !== 'entidade') fail(403, 'Somente a entidade');
  ensure(chavesExatas(b, ['versao']), 400, 'Informe a versao');
  const r = inscricaoComDocumentos(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  const item = itemDe(r, tipo);
  if (item.obrigatorio) fail(409, 'Este documento é obrigatório para a modalidade', { code: CODIGO_DOC_SITUACAO });
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao === 'aprovado') fail(409, 'Documento aprovado não pode ser trocado', { code: CODIGO_DOC_SITUACAO });
  if (s?.situacao === 'nao_se_aplica') fail(409, 'Já marcado como "não se aplica"', { code: CODIGO_DOC_SITUACAO });
  exigirPrazo(config, s, agora);
  gravarSituacao(db, u, r, tipo, s, { situacao: 'nao_se_aplica', documento_id: s?.documento_id ?? null });
  historico(db, u, r.id, 'documento_nao_se_aplica', { tipo });
  return apresentar(db, u, r, config);
}

// Organização devolve com parecer (o que corrigir). Vale para documento em análise ou para "não se aplica" contestado.
export function devolverDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'parecer']), 400, 'Informe versao e parecer');
  ensure(texto(b.parecer, 2000, 5), 400, 'Escreva o que a entidade precisa corrigir (5 a 2000 caracteres)');
  const r = inscricaoComDocumentos(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (!s || !['em_analise', 'nao_se_aplica'].includes(s.situacao)) fail(409, 'Só se devolve documento em análise ou marcado como "não se aplica"', { code: CODIGO_DOC_SITUACAO });
  gravarSituacao(db, u, r, tipo, s, { situacao: 'devolvido', parecer: b.parecer.trim(), decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_devolvido', { tipo, documento_id: s.documento_id, parecer: b.parecer.trim() });
  return apresentar(db, u, r, config);
}

// Organização aprova a versão em análise (a que está na tela). Parecer opcional fica registrado.
export function aprovarDocumento(db, u, inscricaoId, tipo, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao', 'documento_id', 'parecer']), 400, 'Informe versao, documento_id e parecer (ou vazio)');
  ensure(b.parecer === null || texto(b.parecer, 2000), 400, 'Parecer com até 2000 caracteres');
  const r = inscricaoComDocumentos(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  itemDe(r, tipo);
  const s = situacaoDe(db, r.id, tipo);
  exigirVersao(s, b.versao);
  if (s?.situacao !== 'em_analise') fail(409, 'Só se aprova documento em análise', { code: CODIGO_DOC_SITUACAO });
  if (s.documento_id !== b.documento_id) fail(409, 'A entidade enviou outra versão; recarregue', { code: CODIGO_CONFLITO, versao: s.versao });
  const doc = get(db, 'SELECT sha256 FROM f3_documento WHERE id=?', s.documento_id);
  gravarSituacao(db, u, r, tipo, s, { situacao: 'aprovado', parecer: b.parecer?.trim() || null, decidido_por: u.id, decidido_em: now() });
  historico(db, u, r.id, 'documento_aprovado', { tipo, documento_id: s.documento_id, sha256: doc.sha256, parecer: b.parecer?.trim() || null });
  return apresentar(db, u, r, config);
}

// Painel da organização (tela 23): situação dos documentos de todas as inscrições enviadas do evento.
export function painelDocumentos(db, u) {
  coordenacao(u);
  const { config } = exigirConfig(db, u.evento_id);
  const linhas = all(db, `SELECT i.*, e.nome entidade, e.cidade, e.regiao FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE i.evento_id=? AND i.situacao<>'rascunho' ORDER BY e.nome, i.modalidade, i.categoria`, u.evento_id);
  const contagem = { faltando: 0, em_analise: 0, devolvido: 0, aprovado: 0, nao_se_aplica: 0 };
  const inscricoes = linhas.map(r => {
    const itens = catalogoDe(r).map(i => ({ tipo: i.tipo, obrigatorio: i.obrigatorio, situacao: situacaoDe(db, r.id, i.tipo)?.situacao ?? 'faltando' }));
    itens.forEach(i => { contagem[i.situacao]++; });
    return { id: r.id, entidade: r.entidade, cidade: r.cidade, regiao: r.regiao, modalidade: r.modalidade, categoria: r.categoria, situacao: r.situacao,
      itens, em_analise: itens.filter(i => i.situacao === 'em_analise').length, faltam_obrigatorios: itens.filter(i => i.obrigatorio && i.situacao !== 'aprovado').length };
  });
  return { prazo: config.prazos.pesquisaIndumentaria, contagem, tipos: TIPOS, inscricoes };
}

// Avaliador: documentos JÁ APROVADOS do seu quesito (ex.: indumentária lê as pesquisas aprovadas). Sem conteúdo aqui, só a lista.
export function documentosParaAvaliacao(db, u) {
  if (u.perfil !== 'avaliador' || !u.quesito) fail(403, 'Somente avaliadores');
  const tipos = Object.entries(TIPOS).filter(([, t]) => t.quesito === u.quesito).map(([k]) => k);
  if (!tipos.length) return { quesito: u.quesito, documentos: [] };
  const documentos = all(db, `SELECT s.tipo, s.decidido_em aprovado_em, d.id documento_id, d.nome, d.mime, d.tamanho, d.sha256, e.nome entidade, i.modalidade, i.categoria
    FROM f3_documento_situacao s JOIN f3_documento d ON d.id=s.documento_id JOIN f3_inscricao i ON i.id=s.inscricao_id JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE s.evento_id=? AND s.situacao='aprovado' AND s.tipo IN (${tipos.map(() => '?').join(',')}) ORDER BY e.nome, i.modalidade, i.categoria, s.tipo`, u.evento_id, ...tipos);
  return { quesito: u.quesito, documentos: documentos.map(d => ({ ...d, tipo_nome: TIPOS[d.tipo].nome })) };
}

// Download de uma versão: entidade dona, organização, ou avaliador do quesito quando essa versão é a aprovada.
export function baixarDocumento(db, u, documentoId) {
  const d = get(db, 'SELECT * FROM f3_documento WHERE id=? AND evento_id=?', documentoId, u.evento_id) ?? fail(404, 'Documento não encontrado');
  if (u.perfil === 'avaliador') {
    const s = situacaoDe(db, d.inscricao_id, d.tipo);
    if (!u.quesito || TIPOS[d.tipo]?.quesito !== u.quesito || s?.situacao !== 'aprovado' || s.documento_id !== d.id) fail(404, 'Documento não encontrado');
  } else linha(db, u, d.inscricao_id);
  if (digest(Buffer.from(d.conteudo)) !== d.sha256) fail(409, 'Documento adulterado', { code: 'W9_FASE3_DOCUMENTO_INVALIDO' });
  return { nome: d.nome, mime: d.mime, conteudo: Buffer.from(d.conteudo) };
}
