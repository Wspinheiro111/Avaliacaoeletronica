// Etapa 3D: portaria (tela 21). Conferência dos crachás do grupo contra a lista VIGENTE aprovada (inscrição + substituições).
// Não há perfil de portaria na fase 1: quem opera a portaria é a organização (perfil 'coordenador'). Criar um perfil
// próprio exige alterar a fase 1 e fica para alinhamento.
// Crachá: um por pessoa da lista (patrão, instrutor, dançarinos, músicos), número sequencial no evento, código
// "W9-CRACHA:0412" impresso em QR. Quem sai numa substituição tem o crachá INATIVADO (nunca apagado) e quem entra ganha outro.
// Leituras, divergências e a liberação do grupo ficam registradas; decisão de divergência e liberação são imutáveis.
//
// Reauditoria P3-GERAL-11: o número sequencial continua sendo a identificação HUMANA do crachá, mas o QR leva também
// uma etiqueta HMAC-SHA256 (chave derivada do segredo do servidor; amarra evento, número, grupo, pessoa e emissão):
// "W9-CRACHA:0412.<32 hex>". Leitura com etiqueta que não confere é recusada. Ler NÃO confere mais sozinho: devolve a
// pessoa para o operador olhar o documento e CONFIRMAR (rota /confirmar). Número digitado à mão (ou QR antigo, sem
// etiqueta) é aceito, mas fica registrado como 'digitado' no histórico, na tela e no resumo da liberação.
// A etiqueta não impede cópia de um crachá legítimo: por isso a confirmação presencial continua obrigatória.
import { createHmac, timingSafeEqual } from 'node:crypto';
import QRCode from '../../fase1/vendor/qr/index.js';
import niveisQR from '../../fase1/vendor/qr/QRErrorCorrectLevel.js';
import { id, now } from '../../fase1/src/fase1-db.js';
import { fail, ensure } from './erros.js';
import { normalizarDocumento } from './conferencia.js';
import { linha, historico, coordenacao } from './inscricao.js';
import { dancarinosVigentes } from './vigente.js';

export const CODIGO_PORTARIA = 'W9_FASE3_PORTARIA', CODIGO_QR = 'W9_FASE3_CRACHA_QR';
export const FUNCOES = { peao: 'Peão', prenda: 'Prenda', musico: 'Músico', patrao: 'Patrão', instrutor: 'Instrutor' };
const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const texto = (v, max, min = 1) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

export const codigoCracha = numero => 'W9-CRACHA:' + String(numero).padStart(4, '0');
export const chaveCrachas = segredo => {
  if (typeof segredo !== 'string' || segredo.length < 16) throw Object.assign(new Error('Segredo do servidor ausente: crachás não podem ser autenticados'), { code: 'W9_FASE3_SEGREDO' });
  return createHmac('sha256', segredo).update('w9-fase3-cracha-v1').digest();
};
const etiquetaCracha = (chave, c) => createHmac('sha256', chave).update(['w9-cracha-v1', c.evento_id, c.numero, c.inscricao_id, c.pessoa_ref, c.criado_em].join('|')).digest('hex').slice(0, 32);
export const conteudoQR = (chave, c) => codigoCracha(c.numero) + '.' + etiquetaCracha(chave, c);
// Aceita o conteúdo do QR ("W9-CRACHA:0412.<etiqueta>"), o QR antigo sem etiqueta ou o número digitado ("412", "0412").
export function lerCodigoCracha(codigo) {
  const m = typeof codigo === 'string' && codigo.trim().match(/^(?:W9-CRACHA:)?0*([1-9][0-9]{0,5})(?:\.([0-9a-f]{32}))?$/i);
  return m ? { numero: Number(m[1]), etiqueta: m[2]?.toLowerCase() ?? null } : null;
}
const etiquetaConfere = (chave, c, etiqueta) => timingSafeEqual(Buffer.from(etiquetaCracha(chave, c)), Buffer.from(etiqueta));
function matrizQR(texto) {
  const qr = new QRCode(-1, niveisQR.M); qr.addData(texto); qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => qr.isDark(i, j) ? 1 : 0));
}

// Pessoas da lista vigente, cada uma com uma referência estável dentro da inscrição.
export function pessoasDoGrupo(db, r) {
  const dados = JSON.parse(r.dados), pessoas = [];
  if (dados.patrao?.nome) pessoas.push({ ref: 'PATRAO', nome: dados.patrao.nome, funcao: 'patrao' });
  if (dados.instrutor?.nome) pessoas.push({ ref: 'INSTRUTOR', nome: dados.instrutor.nome, funcao: 'instrutor' });
  for (const d of dancarinosVigentes(db, r)) pessoas.push({ ref: 'D:' + normalizarDocumento(d.documento), nome: d.nome, funcao: d.par });
  dados.musicos.forEach((m, i) => pessoas.push({ ref: 'M' + (i + 1) + ':' + normalizarDocumento(m.nome), nome: m.nome, funcao: 'musico' }));
  return pessoas;
}

// Emite crachá para quem está na lista e não tem; inativa o de quem saiu. Só mexe em grupo que já tem crachás,
// a não ser com criar=true (emissão pela organização). Devolve o que mudou, ou null se nada foi feito.
export function sincronizarCrachas(db, u, r, motivo, criar = false) {
  const existentes = all(db, 'SELECT * FROM f3_cracha WHERE inscricao_id=?', r.id);
  if (!existentes.length && !criar) return null;
  const ativos = new Map(existentes.filter(c => c.ativo).map(c => [c.pessoa_ref, c])), pessoas = pessoasDoGrupo(db, r), refs = new Set(pessoas.map(p => p.ref));
  const t = now(), emitidos = [], inativados = [];
  for (const c of ativos.values()) if (!refs.has(c.pessoa_ref)) {
    db.prepare('UPDATE f3_cracha SET ativo=0, inativado_em=?, motivo_inativacao=? WHERE evento_id=? AND numero=?').run(t, motivo, c.evento_id, c.numero);
    inativados.push({ numero: c.numero, nome: c.nome });
  }
  for (const p of pessoas) if (!ativos.has(p.ref)) {
    const numero = (get(db, 'SELECT MAX(numero) n FROM f3_cracha WHERE evento_id=?', r.evento_id).n ?? 0) + 1;
    db.prepare('INSERT INTO f3_cracha(evento_id,numero,inscricao_id,pessoa_ref,nome,funcao,ativo,criado_em) VALUES(?,?,?,?,?,?,?,?)').run(r.evento_id, numero, r.id, p.ref, p.nome, p.funcao, 1, t);
    emitidos.push({ numero, nome: p.nome });
  }
  if (!emitidos.length && !inativados.length) return { emitidos, inativados };
  historico(db, u, r.id, 'crachas_atualizados', { motivo, emitidos, inativados });
  return { emitidos, inativados };
}

const aprovadaDoEvento = (db, u, inscricaoId) => {
  const r = linha(db, u, inscricaoId);
  if (r.situacao !== 'aprovada') fail(409, 'Portaria só para inscrição aprovada', { code: CODIGO_PORTARIA });
  return r;
};

// Organização emite (ou atualiza) os crachás de uma inscrição aprovada, ou de todas se inscricao_id for null.
export function emitirCrachas(db, u, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['inscricao_id']), 400, 'Informe inscricao_id (ou vazio para todas as aprovadas)');
  const alvo = b.inscricao_id === null
    ? all(db, "SELECT * FROM f3_inscricao WHERE evento_id=? AND situacao='aprovada'", u.evento_id)
    : [aprovadaDoEvento(db, u, b.inscricao_id)];
  let emitidos = 0, inativados = 0;
  for (const r of alvo) { const x = sincronizarCrachas(db, u, r, 'emissão pela organização', true); emitidos += x.emitidos.length; inativados += x.inativados.length; }
  return { grupos: alvo.length, emitidos, inativados };
}

// ---------------------------------------------------------------- leitura

const crachasAtivos = (db, r) => all(db, `SELECT c.numero,c.nome,c.funcao,c.pessoa_ref,l.em conferido_em FROM f3_cracha c
  LEFT JOIN f3_portaria_leitura l ON l.evento_id=c.evento_id AND l.cracha_numero=c.numero WHERE c.inscricao_id=? AND c.ativo=1 ORDER BY c.numero`, r.id)
  .map(c => ({ ...c, codigo: codigoCracha(c.numero), funcaoNome: FUNCOES[c.funcao] }));

// Como cada crachá foi conferido ('qr' ou 'digitado'), pelo histórico (a tabela de leituras é só inclusão e não muda).
// Reauditoria 3, P3-GERAL-15: leitura anterior ao registro da origem (sem `origem` no histórico) NÃO é apresentada como
// QR autenticado: vira 'legado_nao_identificado'.
export const ORIGEM_LEGADA = 'legado_nao_identificado';
const origensDasLeituras = (db, r) => new Map(all(db, "SELECT detalhe FROM f3_historico WHERE inscricao_id=? AND acao='portaria_conferido'", r.id)
  .map(h => JSON.parse(h.detalhe)).map(d => [d.codigo, d.origem === 'qr' || d.origem === 'digitado' ? d.origem : ORIGEM_LEGADA]));

export function portariaDoGrupo(db, u, inscricaoId) {
  coordenacao(u);
  const r = aprovadaDoEvento(db, u, inscricaoId);
  const e = get(db, 'SELECT nome,cidade,regiao FROM f3_entidade WHERE id=?', r.entidade_id);
  const origens = origensDasLeituras(db, r);
  const crachas = crachasAtivos(db, r).map(c => ({ ...c, origem: c.conferido_em ? origens.get(c.codigo) ?? null : null }));
  const inativos = all(db, 'SELECT numero,nome,funcao,inativado_em,motivo_inativacao FROM f3_cracha WHERE inscricao_id=? AND ativo=0 ORDER BY numero', r.id).map(c => ({ ...c, codigo: codigoCracha(c.numero) }));
  const nomeDe = uid => uid ? get(db, 'SELECT nome FROM usuario WHERE id=?', uid)?.nome ?? null : null;
  const divergencias = all(db, 'SELECT * FROM f3_portaria_divergencia WHERE inscricao_id=? ORDER BY criado_em, rowid', r.id)
    .map(d => ({ id: d.id, nome: d.nome, codigo: d.codigo, detalhe: d.detalhe, situacao: d.situacao, justificativa: d.justificativa, criado_em: d.criado_em,
      decidido_em: d.decidido_em, decidido_por: nomeDe(d.decidido_por) }));
  const lib = get(db, 'SELECT * FROM f3_portaria_liberacao WHERE inscricao_id=?', r.id);
  const substituicoes = get(db, "SELECT COUNT(*) n FROM f3_substituicao WHERE inscricao_id=? AND situacao='aprovada'", r.id).n;
  return { inscricao: { id: r.id, entidade: e?.nome ?? null, cidade: e?.cidade ?? null, regiao: e?.regiao ?? null, modalidade: r.modalidade, categoria: r.categoria },
    crachas, inativos, divergencias, substituicoes, total: crachas.length, conferidos: crachas.filter(c => c.conferido_em).length,
    digitados: crachas.filter(c => c.origem === 'digitado').length, origem_nao_identificada: crachas.filter(c => c.origem === ORIGEM_LEGADA).length,
    abertas: divergencias.filter(d => d.situacao === 'aberta').length,
    liberacao: lib ? { em: lib.em, por: nomeDe(lib.usuario_id), observacao: lib.observacao, resumo: JSON.parse(lib.resumo) } : null };
}

export function painelPortaria(db, u) {
  coordenacao(u);
  const linhas = all(db, `SELECT i.id,i.modalidade,i.categoria,e.nome entidade,e.cidade,e.regiao,
      (SELECT COUNT(*) FROM f3_cracha c WHERE c.inscricao_id=i.id AND c.ativo=1) total,
      (SELECT COUNT(*) FROM f3_cracha c JOIN f3_portaria_leitura l ON l.evento_id=c.evento_id AND l.cracha_numero=c.numero WHERE c.inscricao_id=i.id AND c.ativo=1) conferidos,
      (SELECT COUNT(*) FROM f3_portaria_divergencia d WHERE d.inscricao_id=i.id AND d.situacao='aberta') abertas,
      (SELECT em FROM f3_portaria_liberacao p WHERE p.inscricao_id=i.id) liberado_em
    FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.evento_id=? AND i.situacao='aprovada' ORDER BY i.modalidade,i.categoria,e.nome`, u.evento_id);
  return { grupos: linhas, liberados: linhas.filter(x => x.liberado_em).length, semCrachas: linhas.filter(x => !x.total).length };
}

// Crachás para imprimir: a entidade dona ou a organização. Cada um com a matriz do QR (desenhada na página, sem imagem).
export function crachasParaImprimir(db, u, inscricaoId, chave) {
  const r = linha(db, u, inscricaoId);
  if (r.situacao !== 'aprovada') fail(409, 'Crachás só para inscrição aprovada', { code: CODIGO_PORTARIA });
  const e = get(db, 'SELECT nome,cidade FROM f3_entidade WHERE id=?', r.entidade_id), ev = get(db, 'SELECT nome FROM evento WHERE id=?', r.evento_id);
  return { evento: ev?.nome ?? null, entidade: e?.nome ?? null, cidade: e?.cidade ?? null, modalidade: r.modalidade, categoria: r.categoria,
    crachas: all(db, 'SELECT * FROM f3_cracha WHERE inscricao_id=? AND ativo=1 ORDER BY numero', r.id).map(c => {
      const conteudo = conteudoQR(chave, c);
      return { numero: c.numero, codigo: codigoCracha(c.numero), nome: c.nome, funcao: c.funcao, funcaoNome: FUNCOES[c.funcao], conteudo, qr: matrizQR(conteudo) };
    }) };
}

// ---------------------------------------------------------------- ações da portaria

const exigirNaoLiberado = (db, r) => { if (get(db, 'SELECT 1 FROM f3_portaria_liberacao WHERE inscricao_id=?', r.id)) fail(409, 'Grupo já liberado para o tablado', { code: CODIGO_PORTARIA }); };

// Leitura de um crachá na entrada do grupo: identifica, NÃO confere (o operador confirma em /confirmar).
// Crachá inativo (quem saiu numa substituição) abre divergência. Etiqueta do QR que não confere é recusada.
function crachaLido(db, u, r, codigoLido, chave) {
  const lido = lerCodigoCracha(codigoLido) ?? fail(400, 'Código de crachá inválido');
  const numero = lido.numero;
  const c = get(db, 'SELECT * FROM f3_cracha WHERE evento_id=? AND numero=?', u.evento_id, numero) ?? fail(404, 'Crachá ' + codigoCracha(numero) + ' não encontrado neste evento');
  if (lido.etiqueta && !etiquetaConfere(chave, c, lido.etiqueta))
    fail(409, 'QR do crachá ' + codigoCracha(numero) + ' não confere (adulterado, de outro evento ou de emissão anterior): confira o documento e registre divergência', { code: CODIGO_QR });
  if (c.inscricao_id !== r.id) {
    const outro = get(db, 'SELECT e.nome FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.id=?', c.inscricao_id);
    fail(409, `Crachá de outro grupo (${outro?.nome ?? '?'}): ${c.nome}`, { code: CODIGO_PORTARIA });
  }
  const origem = lido.etiqueta ? 'qr' : 'digitado';
  return { c, origem, cracha: { numero, codigo: codigoCracha(numero), nome: c.nome, funcao: c.funcao, funcaoNome: FUNCOES[c.funcao], origem } };
}

export function lerCracha(db, u, inscricaoId, b, chave) {
  coordenacao(u);
  ensure(chavesExatas(b, ['codigo']), 400, 'Informe o código do crachá');
  const r = aprovadaDoEvento(db, u, inscricaoId); exigirNaoLiberado(db, r);
  const { c, cracha } = crachaLido(db, u, r, b.codigo, chave), codigo = cracha.codigo;
  if (!c.ativo) {
    if (!get(db, "SELECT 1 FROM f3_portaria_divergencia WHERE inscricao_id=? AND codigo=? AND situacao='aberta'", r.id, codigo)) {
      const novo = id(), detalhe = 'Não consta na lista: crachá inativo' + (c.motivo_inativacao ? ' (' + c.motivo_inativacao + ')' : '');
      db.prepare('INSERT INTO f3_portaria_divergencia(id,evento_id,inscricao_id,nome,codigo,detalhe,situacao,criado_por,criado_em) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(novo, u.evento_id, r.id, c.nome, codigo, detalhe, 'aberta', u.id, now());
      historico(db, u, r.id, 'portaria_divergencia', { divergencia_id: novo, codigo, nome: c.nome, origem: 'cracha_inativo', leitura: cracha.origem });
    }
    return { resultado: 'divergencia', cracha, grupo: portariaDoGrupo(db, u, r.id) };
  }
  if (get(db, 'SELECT 1 FROM f3_portaria_leitura WHERE evento_id=? AND cracha_numero=?', u.evento_id, cracha.numero)) return { resultado: 'ja_conferido', cracha, grupo: portariaDoGrupo(db, u, r.id) };
  return { resultado: 'identificar', cracha, grupo: portariaDoGrupo(db, u, r.id) };
}

// O operador olhou a pessoa e o documento e confirma que é quem está no crachá. Só então a conferência é gravada,
// com a origem (QR autenticado ou número digitado).
export function confirmarCracha(db, u, inscricaoId, b, chave) {
  coordenacao(u);
  ensure(chavesExatas(b, ['codigo', 'identidade']), 400, 'Informe o código do crachá e identidade: "confere"');
  ensure(b.identidade === 'confere', 400, 'Confirme que conferiu a pessoa e o documento (identidade: "confere"); se não confere, registre divergência');
  const r = aprovadaDoEvento(db, u, inscricaoId); exigirNaoLiberado(db, r);
  const { c, cracha, origem } = crachaLido(db, u, r, b.codigo, chave);
  if (!c.ativo) fail(409, 'Crachá inativo: não consta na lista vigente', { code: CODIGO_PORTARIA });
  if (get(db, 'SELECT 1 FROM f3_portaria_leitura WHERE evento_id=? AND cracha_numero=?', u.evento_id, cracha.numero)) return { resultado: 'ja_conferido', cracha, grupo: portariaDoGrupo(db, u, r.id) };
  db.prepare('INSERT INTO f3_portaria_leitura VALUES(?,?,?,?,?)').run(u.evento_id, r.id, cracha.numero, u.id, now());
  historico(db, u, r.id, 'portaria_conferido', { codigo: cracha.codigo, nome: c.nome, origem, identidade: 'confere' });
  return { resultado: 'conferido', cracha, grupo: portariaDoGrupo(db, u, r.id) };
}

// Divergência registrada à mão: pessoa sem crachá, nome que não confere, etc.
export function registrarDivergencia(db, u, inscricaoId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['nome', 'detalhe']), 400, 'Informe nome e detalhe');
  ensure(texto(b.nome, 120) && texto(b.detalhe, 500, 5), 400, 'Nome (até 120) e detalhe (5 a 500 caracteres)');
  const r = aprovadaDoEvento(db, u, inscricaoId); exigirNaoLiberado(db, r);
  const novo = id();
  db.prepare('INSERT INTO f3_portaria_divergencia(id,evento_id,inscricao_id,nome,codigo,detalhe,situacao,criado_por,criado_em) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, r.id, b.nome.trim(), null, b.detalhe.trim(), 'aberta', u.id, now());
  historico(db, u, r.id, 'portaria_divergencia', { divergencia_id: novo, nome: b.nome.trim(), origem: 'manual' });
  return portariaDoGrupo(db, u, r.id);
}

// Impedir entrada, ou liberar com justificativa. Decisão imutável.
export function decidirDivergencia(db, u, inscricaoId, divergenciaId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['acao', 'justificativa']), 400, 'Informe acao e justificativa');
  ensure(['impedir', 'liberar'].includes(b.acao), 400, 'Ação: impedir ou liberar');
  ensure(b.acao === 'impedir' ? (b.justificativa === null || texto(b.justificativa, 500)) : texto(b.justificativa, 500, 5), 400,
    b.acao === 'liberar' ? 'Para liberar, escreva a justificativa (5 a 500 caracteres)' : 'Justificativa com até 500 caracteres');
  const r = aprovadaDoEvento(db, u, inscricaoId); exigirNaoLiberado(db, r);
  const d = get(db, 'SELECT * FROM f3_portaria_divergencia WHERE id=? AND inscricao_id=?', divergenciaId, r.id) ?? fail(404, 'Divergência não encontrada');
  if (d.situacao !== 'aberta') fail(409, 'Divergência já decidida', { code: CODIGO_PORTARIA });
  const situacao = b.acao === 'impedir' ? 'impedida' : 'liberada', just = b.justificativa?.trim() || null;
  db.prepare('UPDATE f3_portaria_divergencia SET situacao=?, justificativa=?, decidido_por=?, decidido_em=? WHERE id=?').run(situacao, just, u.id, now(), d.id);
  historico(db, u, r.id, 'portaria_divergencia_' + situacao, { divergencia_id: d.id, nome: d.nome, justificativa: just });
  return portariaDoGrupo(db, u, r.id);
}

// Libera o grupo para o tablado: sem divergência aberta; quem faltou conferir exige observação. Uma vez só.
export function liberarGrupo(db, u, inscricaoId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['observacao']), 400, 'Informe observacao (ou vazio)');
  ensure(b.observacao === null || texto(b.observacao, 1000), 400, 'Observação com até 1000 caracteres');
  const r = aprovadaDoEvento(db, u, inscricaoId); exigirNaoLiberado(db, r);
  const g = portariaDoGrupo(db, u, r.id);
  if (!g.total) fail(409, 'Emita os crachás do grupo antes de conferir', { code: CODIGO_PORTARIA });
  if (g.abertas) fail(409, 'Decida as divergências abertas antes de liberar', { code: CODIGO_PORTARIA });
  const ausentes = g.crachas.filter(c => !c.conferido_em).map(c => c.nome), obs = b.observacao?.trim() || null;
  if (ausentes.length && !(obs && obs.length >= 5)) fail(422, 'Crachás sem conferência: ' + ausentes.join(', ') + '. Registre a observação para liberar assim mesmo', { code: CODIGO_PORTARIA });
  const resumo = { conferidos: g.conferidos, total: g.total, ausentes, digitados: g.crachas.filter(c => c.origem === 'digitado').map(c => c.nome), impedidas: g.divergencias.filter(d => d.situacao === 'impedida').map(d => d.nome),
    liberadasComJustificativa: g.divergencias.filter(d => d.situacao === 'liberada').map(d => d.nome) };
  db.prepare('INSERT INTO f3_portaria_liberacao VALUES(?,?,?,?,?,?)').run(r.id, u.evento_id, JSON.stringify(resumo), obs, u.id, now());
  historico(db, u, r.id, 'portaria_grupo_liberado', { ...resumo, observacao: obs });
  return portariaDoGrupo(db, u, r.id);
}
