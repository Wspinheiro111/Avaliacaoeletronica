// Tela 08 — revisor por quesito.
// O revisor vê somente as fichas do próprio quesito, recebe uma fila de pendências de triagem,
// comenta, mantém ou devolve ao avaliador e libera o quesito do grupo para a apuração.
// Nunca altera, recalcula ou reabre uma ficha assinada: a nota exibida é sempre a do snapshot
// verificado pela fase 1. A reabertura de uma ficha devolvida depende de protocolo da fase 1 (D3).
import { audit, digest, id, now } from '../../fase1/src/fase1-db.js';
import { validas } from '../../fase1/src/calculo.js';
import { fail, ensure } from './erros.js';
import { exigirSqlite } from './esquema.js';
import { QUESITOS, QUESITOS_DANCA, NOME_QUESITO, MAXIMO, manifestoDoEvento, manifestosDoEvento, nomesUsuarios } from './contexto.js';
import { configuracaoVigente } from './rodeio.js';

const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const exib3 = x => Math.round((x + Number.EPSILON) * 1000) / 1000; // somente exibição; não entra em nota
const vazio = s => typeof s !== 'string' || !s.trim();
const texto = (v, max = 2000) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

// Escopo de quesito: revisor só o próprio; coordenação pode consultar qualquer um (somente leitura).
export function quesitoDoUsuario(u, pedido) {
  if (u.perfil === 'revisor') {
    if (!QUESITOS.includes(u.quesito)) fail(403, 'Revisor sem quesito atribuído');
    if (pedido != null && pedido !== u.quesito) fail(404, 'Quesito indisponível');
    return u.quesito;
  }
  if (u.perfil === 'coordenador') {
    if (!QUESITOS.includes(pedido)) fail(400, 'Informe o quesito');
    return pedido;
  }
  fail(403, 'Sem acesso');
}

export const revisorLigado = (config, q) => config ? config.quesitos[q].revisor : true; // sem configuração: conservador

// Regras de triagem. Apenas sinalizam para o revisor; não alteram nem bloqueiam nota na fase 1.
export function triagem(q, ficha, unidade, limiteDesvio) {
  const out = [], snap = ficha.snapshot, dados = snap.dados ?? {};
  const add = (tipo, gravidade, ref, titulo, detalhe) => out.push({ id: digest(JSON.stringify([ficha.escala_id, ficha.hash, tipo, ref])), tipo, gravidade, ref, escala_id: ficha.escala_id, titulo, detalhe });
  if (limiteDesvio != null && unidade.completa && unidade.fichas.length >= 2 && Math.abs(ficha.desvio) > limiteDesvio + 1e-9)
    add('desvio', 'urgente', 'nota', `Desvio de ${ficha.desvio > 0 ? '+' : ''}${ficha.desvio.toFixed(3).replace('.', ',')} da média`, `Limite configurado: ${limiteDesvio.toFixed(3).replace('.', ',')}`);
  const itens = Array.isArray(dados.itens) ? dados.itens : [];
  if (q === 'interpretacao') {
    const max = snap.regra?.maximo ?? MAXIMO.interpretacao;
    itens.forEach((x, i) => {
      if (x?.valor === max && vazio(x.descritivo)) add('nota_maxima', 'conferir', 'item' + (i + 1), `Item ${i + 1} com nota máxima sem justificativa`, 'Nota máxima pede justificativa no descritivo');
    });
    const faltam = itens.map((x, i) => ({ x, i })).filter(({ x }) => x?.valor !== max && vazio(x?.descritivo)).map(({ i }) => i + 1);
    if (faltam.length) add('descritivo_ausente', 'conferir', 'itens', `Descritivo ausente em ${faltam.length} de ${itens.length} itens`, 'Itens ' + faltam.join(', '));
    if (typeof dados.tradicionalidade === 'number' && dados.tradicionalidade > 0) add('tradicionalidade', 'conferir', 'c', `Desconto de tradicionalidade −${dados.tradicionalidade.toFixed(3).replace('.', ',')}`, dados.descritivoTradicionalidade || 'Conferir no vídeo');
  } else if (['indumentaria', 'entrada', 'saida'].includes(q)) {
    const regras = snap.regra?.itens ?? [];
    const faltam = itens.map((x, i) => ({ x, i, max: regras[i]?.max ?? MAXIMO[q] })).filter(({ x, max }) => typeof x?.valor === 'number' && x.valor < max && vazio(x.descritivo)).map(({ i }) => i + 1);
    if (faltam.length) add('descritivo_ausente', 'conferir', 'itens', `Desconto sem descritivo em ${faltam.length} item(ns)`, 'Itens ' + faltam.join(', '));
  } else if (q === 'harmonia' && typeof dados.valorizacao === 'number' && dados.valorizacao > 0) {
    add('valorizacao', 'conferir', 'bonus', `Valorização de +${dados.valorizacao.toFixed(3).replace('.', ',')}`, dados.justificativaValorizacao || '');
  }
  return out;
}

// Indicadores do quesito para a tabela (exibição). A, B e C de Interpretação vêm dos itens assinados.
function indicadores(q, snap) {
  const d = snap.dados ?? {}, itens = Array.isArray(d.itens) ? d.itens : [];
  const comDescritivo = itens.filter(x => !vazio(x?.descritivo)).length;
  const base = { descritivos: { preenchidos: comDescritivo, total: itens.length }, parecer: d.parecer ?? '' };
  if (q === 'interpretacao' && itens.length === 9 && itens.every(x => typeof x?.valor === 'number')) {
    const A = itens.slice(0, 3).reduce((s, x) => s + x.valor, 0), B = itens.slice(3).reduce((s, x) => s + x.valor, 0) / 6;
    return { ...base, A: exib3(A), B: exib3(B), C: d.tradicionalidade ?? 0, itens: itens.map((x, i) => ({ n: i + 1, valor: x.valor, descritivo: x.descritivo })), descritivoTradicionalidade: d.descritivoTradicionalidade ?? '' };
  }
  if (q === 'correcao' || q === 'harmonia' || q === 'musica') {
    const descontos = itens.flatMap((x, i) => (x?.ocorrencias ?? []).map(o => ({ item: (snap.ficha?.[i]?.item ?? snap.ficha?.[i]?.nome ?? `Item ${i + 1}`), valor: o.valor, quem: o.quem, descritivo: x.descritivo })));
    return { ...base, descontos, ...(q === 'harmonia' ? { valorizacao: d.valorizacao ?? 0 } : {}) };
  }
  return { ...base, itens: itens.map((x, i) => ({ n: i + 1, nome: snap.regra?.itens?.[i]?.nome ?? `Item ${i + 1}`, valor: x?.valor, descritivo: x?.descritivo })), ...(q === 'indumentaria' ? { descontoIND: d.descontoIND ?? 0 } : {}) };
}

function acoesDe(db, m, q) {
  return all(db, 'SELECT rowid AS seq, * FROM f2_revisao_acao WHERE apresentacao_id=? AND quesito=? ORDER BY rowid', m.id, q);
}

// Estado consolidado de um quesito de uma apresentação. Usado pelo revisor e pela coordenação.
export function estadoQuesito(db, m, q, verificar, config, nomes = nomesUsuarios(db, m.evento_id)) {
  const esperadas = m.esperado.filter(s => s.quesito === q);
  const unidadesBase = QUESITOS_DANCA.includes(q) ? m.dancas.map((d, i) => ({ danca_id: d.id, rotulo: `D${i + 1} · ${d.nome}` })) : [{ danca_id: null, rotulo: 'Apresentação do grupo' }];
  const acoes = acoesDe(db, m, q);
  const lib = get(db, 'SELECT * FROM f2_liberacao WHERE apresentacao_id=? AND quesito=?', m.id, q);
  const ligado = revisorLigado(config, q), limite = config?.quesitos[q].limiteDesvio ?? null;

  const devolucoes = new Map();
  for (const a of acoes) {
    if (a.acao === 'devolver') devolucoes.set(a.escala_id, a);
    if (a.acao === 'encerrar_devolucao') devolucoes.delete(a.escala_id);
  }
  const mantidas = new Map(acoes.filter(a => a.acao === 'manter').map(a => [a.pendencia_id, a]));

  const unidades = unidadesBase.map(u => {
    const fichas = esperadas.filter(s => s.danca_id === u.danca_id).map((s, i) => {
      const v = verificar(m.evento_id, s.id);
      const f = { escala_id: s.id, usuario_id: s.usuario_id, avaliador: nomes.get(s.usuario_id) ?? s.usuario_id, ordem: i + 1, estado: v.estado };
      if (v.estado === 'verificado') Object.assign(f, { nota: v.snapshot.nota, hash: v.hash, assinado_em: v.snapshot.em, snapshot: v.snapshot });
      return f;
    });
    const ok = fichas.filter(f => f.estado === 'verificado');
    const completa = ok.length === fichas.length && fichas.length > 0;
    const media = ok.length ? exib3(ok.reduce((s, f) => s + f.nota, 0) / ok.length) : null;
    for (const f of ok) f.desvio = exib3(f.nota - ok.reduce((s, x) => s + x.nota, 0) / ok.length);
    let descarte = null;
    if (completa && fichas.length > 3) {
      const v = validas(fichas.map(f => f.nota));
      descarte = fichas.filter((f, i) => v[i].descartada).map(f => f.escala_id);
      fichas.forEach((f, i) => { f.descartePrevisto = v[i].descartada; });
    }
    return { ...u, fichas, completa, media, descarte };
  });

  const pendencias = [];
  for (const u of unidades) for (const f of u.fichas) {
    if (f.estado === 'verificado') {
      for (const p of triagem(q, f, u, limite)) {
        const r = mantidas.get(p.id);
        pendencias.push({ ...p, unidade: u.rotulo, avaliador: f.avaliador, resolvida: !!r, resolucao: r ? { texto: r.texto, em: r.em, usuario_id: r.usuario_id } : null });
      }
    } else if (f.estado === 'invalido' || f.estado === 'legado_sem_snapshot') {
      pendencias.push({ id: digest(JSON.stringify([f.escala_id, 'integridade', f.estado])), tipo: 'integridade', gravidade: 'urgente', escala_id: f.escala_id, unidade: u.rotulo, avaliador: f.avaliador, titulo: 'Integridade da ficha não confirmada', detalhe: 'Somente a coordenação pode tratar; a liberação fica bloqueada', resolvida: false, bloqueiaSempre: true });
    }
  }
  const devolvidas = [...devolucoes.values()].map(a => ({ escala_id: a.escala_id, texto: a.texto, em: a.em, avaliador: nomes.get(esperadas.find(s => s.id === a.escala_id)?.usuario_id) ?? '' }));
  const todasFichas = unidades.flatMap(u => u.fichas);
  const recebidas = todasFichas.filter(f => f.estado === 'verificado').length;
  const abertas = pendencias.filter(p => !p.resolvida).length;
  const integridade = pendencias.some(p => p.tipo === 'integridade');

  // Liberação só vale enquanto as fichas atuais têm os hashes registrados nela.
  let liberacaoValida = false;
  if (lib) {
    try {
      const p = JSON.parse(lib.payload);
      liberacaoValida = digest(lib.payload) === lib.hash && p.manifesto_hash === m.hash &&
        p.fichas.length === esperadas.length && p.fichas.every(x => todasFichas.find(f => f.escala_id === x.escala_id)?.hash === x.hash);
    } catch { liberacaoValida = false; }
  }
  let estado;
  if (!esperadas.length) estado = 'sem_escala';
  else if (lib && !liberacaoValida) estado = 'integridade';
  else if (lib) estado = 'liberado';
  else if (integridade) estado = 'integridade';
  else if (recebidas < esperadas.length) estado = 'avaliando';
  else if (!ligado) estado = 'dispensado';
  else if (devolvidas.length) estado = 'devolvido';
  else if (abertas) estado = 'pendencias';
  else estado = 'pronto';

  const ultimoEnvio = todasFichas.map(f => f.assinado_em).filter(Boolean).sort().at(-1) ?? null;
  return {
    apresentacao_id: m.id, quesito: q, nome: NOME_QUESITO[q], revisorLigado: ligado, limiteDesvio: limite, estado,
    esperadas: esperadas.length, recebidas, abertas: abertas + devolvidas.length, ultimoEnvio,
    unidades, pendencias, devolvidas,
    liberacao: lib ? { id: lib.id, em: lib.em, usuario: nomes.get(lib.usuario_id) ?? lib.usuario_id, hash: lib.hash, valida: liberacaoValida } : null,
    historico: acoes.map(a => ({ acao: a.acao, escala_id: a.escala_id, pendencia_id: a.pendencia_id, texto: a.texto, em: a.em, usuario: nomes.get(a.usuario_id) ?? a.usuario_id })),
  };
}

// Remove o snapshot bruto antes de enviar ao navegador; mantém só o necessário à revisão.
function publico(e) {
  return { ...e, unidades: e.unidades.map(u => ({ ...u, fichas: u.fichas.map(({ snapshot, ...f }) => snapshot ? { ...f, detalhe: indicadores(e.quesito, snapshot) } : f) })) };
}

export function listarParaRevisao(db, u, verificar, quesitoPedido) {
  exigirSqlite(db);
  const q = quesitoDoUsuario(u, quesitoPedido), config = configuracaoVigente(db, u.evento_id)?.config ?? null, nomes = nomesUsuarios(db, u.evento_id);
  const lista = manifestosDoEvento(db, u.evento_id).map(m => {
    if (!m.integro) return { apresentacao_id: m.id, integro: false };
    const e = estadoQuesito(db, m, q, verificar, config, nomes);
    return { apresentacao_id: m.id, integro: true, grupo: m.grupo, cidade: m.grupo_cidade, etapa: m.etapa, categoria: m.categoria, estado: e.estado, esperadas: e.esperadas, recebidas: e.recebidas, abertas: e.abertas };
  });
  return { quesito: q, nome: NOME_QUESITO[q], revisorLigado: revisorLigado(config, q), apresentacoes: lista };
}

export function painelRevisao(db, u, verificar, apresentacaoId, quesitoPedido) {
  exigirSqlite(db);
  const q = quesitoDoUsuario(u, quesitoPedido), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  const config = configuracaoVigente(db, u.evento_id)?.config ?? null;
  const e = estadoQuesito(db, m, q, verificar, config);
  return { grupo: m.grupo, cidade: m.grupo_cidade, regiao: m.grupo_regiao, etapa: m.etapa, categoria: m.categoria, manifesto_hash: m.hash, ...publico(e) };
}

const ACOES = ['comentar', 'manter', 'devolver', 'encerrar_devolucao'];

// Chamar dentro de transaction() da fase 1 (BEGIN IMMEDIATE): o estado é recalculado sob o lock.
export function registrarAcao(db, u, verificar, apresentacaoId, b) {
  exigirSqlite(db);
  if (u.perfil !== 'revisor') fail(403, 'Somente o revisor do quesito');
  const q = quesitoDoUsuario(u, b?.quesito ?? null), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(b && ACOES.includes(b.acao), 400, 'Ação inválida');
  ensure(texto(b.texto), 400, 'Texto obrigatório (até 2000 caracteres)');
  const config = configuracaoVigente(db, u.evento_id)?.config ?? null;
  if (!revisorLigado(config, q)) fail(409, 'Revisor desligado neste quesito pela configuração do evento');
  const e = estadoQuesito(db, m, q, verificar, config);
  if (e.liberacao) fail(409, 'Quesito já liberado para a apuração');
  const fichas = e.unidades.flatMap(x => x.fichas);
  const ficha = b.escala_id == null ? null : fichas.find(f => f.escala_id === b.escala_id);
  if (b.escala_id != null && !ficha) fail(404, 'Ficha fora do quesito desta apresentação');
  let pendencia = null;
  if (b.acao === 'manter') {
    pendencia = e.pendencias.find(p => p.id === b.pendencia_id);
    if (!pendencia) fail(409, 'Pendência inexistente ou desatualizada; recarregue');
    if (pendencia.resolvida) fail(409, 'Pendência já resolvida');
    if (pendencia.bloqueiaSempre) fail(409, 'Integridade não se resolve na revisão; acione a coordenação');
  } else ensure(b.pendencia_id == null, 400, 'Pendência só se aplica a "manter"');
  const aberta = ficha && e.devolvidas.some(d => d.escala_id === ficha.escala_id);
  if (b.acao === 'devolver') { ensure(ficha, 400, 'Informe a ficha'); if (ficha.estado !== 'verificado') fail(409, 'Só fichas enviadas e verificadas podem ser devolvidas'); if (aberta) fail(409, 'Ficha já devolvida'); }
  if (b.acao === 'encerrar_devolucao') { ensure(ficha, 400, 'Informe a ficha'); if (!aberta) fail(409, 'Ficha sem devolução aberta'); }
  const escala = pendencia?.escala_id ?? ficha?.escala_id ?? null;
  const hash = fichas.find(f => f.escala_id === escala)?.hash ?? null;
  const reg = { id: id(), em: now() };
  db.prepare('INSERT INTO f2_revisao_acao VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, q, escala, pendencia?.id ?? null, b.acao, b.texto.trim(), hash, u.id, reg.em);
  audit(db, u, 'f2_revisao_' + b.acao, m.id, null, { quesito: q, escala_id: escala, pendencia_id: pendencia?.id ?? null, ficha_hash: hash, acao_id: reg.id });
  return reg;
}

export function liberarQuesito(db, u, verificar, apresentacaoId, b = {}) {
  exigirSqlite(db);
  if (u.perfil !== 'revisor') fail(403, 'Somente o revisor do quesito');
  const q = quesitoDoUsuario(u, b.quesito ?? null), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(typeof b.manifesto_hash === 'string', 400, 'Informe o manifesto conferido');
  if (b.manifesto_hash !== m.hash) fail(409, 'Manifesto alterado; recarregue');
  const config = configuracaoVigente(db, u.evento_id)?.config ?? null;
  const e = estadoQuesito(db, m, q, verificar, config);
  if (e.estado === 'liberado') fail(409, 'Quesito já liberado');
  if (e.estado === 'dispensado') fail(409, 'Revisor desligado neste quesito: liberação automática');
  if (e.estado !== 'pronto') fail(409, 'Liberação bloqueada: ' + e.estado);
  const fichas = e.unidades.flatMap(x => x.fichas).map(f => ({ escala_id: f.escala_id, usuario_id: f.usuario_id, hash: f.hash, nota: f.nota }));
  const payload = JSON.stringify({ esquema: 1, apresentacao_id: m.id, manifesto_hash: m.hash, quesito: q, fichas, pendencias_resolvidas: e.pendencias.map(p => p.id).sort(), usuario_id: u.id });
  const reg = { id: id(), em: now(), hash: digest(payload) };
  db.prepare('INSERT INTO f2_liberacao VALUES(?,?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, q, 'revisor', payload, reg.hash, u.id, reg.em);
  audit(db, u, 'f2_liberar_quesito', m.id, null, { quesito: q, hash: reg.hash, liberacao_id: reg.id });
  return reg;
}

// Conferência posterior: a liberação continua válida só se as fichas atuais têm os mesmos hashes.
export function conferirLiberacao(db, eventoId, verificar, liberacaoId) {
  const row = get(db, 'SELECT * FROM f2_liberacao WHERE id=? AND evento_id=?', liberacaoId, eventoId);
  if (!row) return { valida: false, motivo: 'inexistente' };
  if (digest(row.payload) !== row.hash) return { valida: false, motivo: 'payload adulterado' };
  const p = JSON.parse(row.payload);
  for (const f of p.fichas) { const v = verificar(eventoId, f.escala_id); if (v.estado !== 'verificado' || v.hash !== f.hash) return { valida: false, motivo: 'ficha divergente', escala_id: f.escala_id }; }
  return { valida: true };
}
