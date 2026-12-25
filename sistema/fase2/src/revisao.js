// Tela 08 — revisor por quesito.
// O revisor vê somente as fichas do próprio quesito, recebe uma fila de pendências de triagem,
// comenta, mantém ou devolve ao avaliador e libera o quesito do grupo para a apuração.
// Nunca altera, recalcula ou reabre uma ficha assinada: a nota exibida é sempre a do snapshot
// verificado pela fase 1. A reabertura de uma ficha devolvida depende de protocolo da fase 1 (D3).
import { audit, digest, id, now } from '../../fase1/src/fase1-db.js';
import { validas } from '../../fase1/src/calculo.js';
import { avisosValorizacao } from '../../fase1/public/valorizacao-harmonia.js';
import { fail, ensure } from './erros.js';
import { exigirEsquema, ordem, colunaSeq } from './esquema.js';
import { QUESITOS, QUESITOS_DANCA, NOME_QUESITO, MAXIMO, manifestoDoEvento, manifestosDoEvento, nomesUsuarios, compatibilidadeFicha } from './contexto.js';
import { configuracaoVigente } from './rodeio.js';
import { devolucoesEncerradas, reaberturaPendenteDaEscala } from './reabertura.js';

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
  if (limiteDesvio != null && unidade.completa && unidade.fichas.length >= 2 && Math.abs(ficha.desvioExato ?? ficha.desvio) > limiteDesvio + 1e-9)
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
    const avisos = avisosValorizacao(Array.isArray(snap.ficha) ? snap.ficha : [], { itens, valorizacao: dados.valorizacao });
    add('valorizacao', 'conferir', 'bonus', `Valorização de +${dados.valorizacao.toFixed(3).replace('.', ',')}`, [dados.justificativaValorizacao, ...avisos].filter(Boolean).join(' · '));
  }
  return out;
}

// O limite é comparado com o desvio sem arredondar; só a exibição usa 3 casas. `desvioExato` não é
// enumerável, então não sai no JSON da API.
export function aplicarDesvios(ok) {
  for (const f of ok) {
    const exato = f.nota - ok.reduce((s, x) => s + x.nota, 0) / ok.length;
    f.desvio = exib3(exato);
    Object.defineProperty(f, 'desvioExato', { value: exato, enumerable: false });
  }
}

// Ocorrência de desconto: Correção e Harmonia guardam `quem` e o descritivo no item; a Música guarda
// instrumento, parte, compasso e descritivo em cada ocorrência (avaliarComplementar).
function identificacaoDaOcorrencia(q, o, item) {
  if (q === 'musica') return { quem: [o.instrumento, o.parte, o.compasso].filter(v => !vazio(v)).join(' · '), descritivo: o.descritivo };
  return { quem: o.quem, descritivo: item.descritivo };
}

// Indicadores do quesito para a tabela (exibição). A, B e C de Interpretação vêm dos itens assinados.
export function indicadores(q, snap) {
  const d = snap.dados ?? {}, itens = Array.isArray(d.itens) ? d.itens : [];
  const comDescritivo = itens.filter(x => !vazio(x?.descritivo)).length;
  const base = { descritivos: { preenchidos: comDescritivo, total: itens.length }, parecer: d.parecer ?? '' };
  if (q === 'interpretacao' && itens.length === 9 && itens.every(x => typeof x?.valor === 'number')) {
    const A = itens.slice(0, 3).reduce((s, x) => s + x.valor, 0), B = itens.slice(3).reduce((s, x) => s + x.valor, 0) / 6;
    return { ...base, A: exib3(A), B: exib3(B), C: d.tradicionalidade ?? 0, itens: itens.map((x, i) => ({ n: i + 1, valor: x.valor, descritivo: x.descritivo })), descritivoTradicionalidade: d.descritivoTradicionalidade ?? '' };
  }
  if (q === 'correcao' || q === 'harmonia' || q === 'musica') {
    const descontos = itens.flatMap((x, i) => (x?.ocorrencias ?? []).map(o => ({ item: (snap.ficha?.[i]?.item ?? snap.ficha?.[i]?.nome ?? `Item ${i + 1}`), valor: o.valor, ...identificacaoDaOcorrencia(q, o, x) })));
    return { ...base, descontos, ...(q === 'harmonia' ? { valorizacao: d.valorizacao ?? 0 } : {}) };
  }
  return { ...base, itens: itens.map((x, i) => ({ n: i + 1, nome: snap.regra?.itens?.[i]?.nome ?? `Item ${i + 1}`, valor: x?.valor, descritivo: x?.descritivo })), ...(q === 'indumentaria' ? { descontoIND: d.descontoIND ?? 0 } : {}) };
}

function acoesDe(db, m, q) {
  return all(db, `SELECT ${colunaSeq(db)}* FROM f2_revisao_acao WHERE apresentacao_id=? AND quesito=? ORDER BY ${ordem(db)}`, m.id, q);
}

// Fichas esperadas de um quesito, verificadas pela fase 1 e conferidas contra o manifesto
// (compatibilidadeFicha = mesmas conferências de previa()). Ficha autenticada mas incompatível
// não entra como "verificado": vira pendência de integridade e bloqueia a liberação.
export function fichasDoQuesito(m, q, verificar) {
  return m.esperado.filter(s => s.quesito === q).map(s => {
    const v = verificar(m.evento_id, s.id);
    if (v.estado !== 'verificado') return { s, estado: v.estado };
    const motivos = compatibilidadeFicha(m, s, v.snapshot);
    if (motivos.length) return { s, estado: 'incompativel', motivos };
    return { s, estado: 'verificado', hash: v.hash, snapshot: v.snapshot };
  });
}

// Contexto histórico que a conferência da liberação precisa além do próprio registro: configuração
// gravada, ações "manter", autor e a trilha de auditoria existente da fase 1 (P2-F2-10).
// hash recalculável não é autenticação: o payload só vale se bater com esses registros imutáveis.
export function contextoLiberacao(db, m, q, lib, pendencias) {
  const aud = all(db, "SELECT usuario_id, alvo, depois FROM auditoria WHERE evento_id=? AND acao='f2_liberar_quesito' AND alvo=?", m.evento_id, m.id)
    .map(x => { try { return { ...x, depois: JSON.parse(x.depois) }; } catch { return { ...x, depois: null }; } })
    .filter(x => x.depois?.liberacao_id === lib.id);
  return {
    configUltima: get(db, 'SELECT versao, hash, payload FROM f2_config_evento WHERE evento_id=? ORDER BY versao DESC LIMIT 1', m.evento_id) ?? null,
    configs: all(db, 'SELECT versao, hash, payload FROM f2_config_evento WHERE evento_id=?', m.evento_id),
    mantidas: new Map(all(db, "SELECT pendencia_id, em FROM f2_revisao_acao WHERE apresentacao_id=? AND quesito=? AND acao='manter'", m.id, q).map(x => [x.pendencia_id, x.em])),
    pendencias,
    autor: get(db, 'SELECT perfil, quesito FROM usuario WHERE id=? AND evento_id=?', lib.usuario_id, m.evento_id) ?? null,
    auditoria: aud,
  };
}

const ehObjeto = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const mesmasChaves = (o, chaves) => Object.keys(o).sort().join() === [...chaves].sort().join();
const HEX64 = /^[0-9a-f]{64}$/;
const recusa = (motivo, extra = {}) => ({ valida: false, motivo, ...extra });

// Verificação única da liberação (painel, coordenação e conferirLiberacao). Confere hash, estrutura,
// esquema, evento, apresentação, quesito, manifesto, configuração vigente na liberação, versão do painel,
// pendências resolvidas, notas das fichas, autoria autorizada e a trilha de auditoria correspondente.
export function validarLiberacao(lib, m, q, fichasAtuais, ctx) {
  if (!lib) return recusa('inexistente');
  if (typeof lib.payload !== 'string' || digest(lib.payload) !== lib.hash) return recusa('payload adulterado');
  let p;
  try { p = JSON.parse(lib.payload); } catch { return recusa('payload ilegível'); }
  if (!ehObjeto(p)) return recusa('payload com estrutura inválida');
  if (!mesmasChaves(p, ['esquema', 'evento_id', 'apresentacao_id', 'manifesto_hash', 'quesito', 'configuracao', 'versao_painel', 'fichas', 'pendencias_resolvidas', 'usuario_id']))
    return recusa('payload com campos inesperados ou ausentes');
  if (p.esquema !== 2) return recusa('esquema de liberação não suportado');
  if (lib.evento_id !== m.evento_id || p.evento_id !== m.evento_id) return recusa('evento divergente');
  if (lib.apresentacao_id !== m.id || p.apresentacao_id !== m.id) return recusa('apresentação divergente');
  if (lib.quesito !== q || p.quesito !== q) return recusa('quesito divergente');
  if (p.manifesto_hash !== m.hash) return recusa('manifesto divergente');
  if (p.usuario_id !== lib.usuario_id) return recusa('autor divergente');
  if (!ctx) return recusa('contexto histórico indisponível');

  // Configuração: a versão registrada precisa existir, ter o mesmo hash e ser a vigente (o evento trava no 1º manifesto).
  if (p.configuracao === null) {
    if (ctx.configs.length) return recusa('configuração removida');
  } else {
    if (!ehObjeto(p.configuracao) || !mesmasChaves(p.configuracao, ['versao', 'hash']) || !Number.isInteger(p.configuracao.versao) || typeof p.configuracao.hash !== 'string') return recusa('configuração com estrutura inválida');
    const c = ctx.configs.find(x => x.versao === p.configuracao.versao);
    if (!c || c.hash !== p.configuracao.hash) return recusa('configuração divergente');
    if (ctx.configUltima.versao !== c.versao) return recusa('configuração não é a vigente');
    let cfg; try { cfg = JSON.parse(c.payload); } catch { return recusa('configuração ilegível'); }
    if (cfg?.quesitos?.[q]?.revisor !== true) return recusa('revisor desligado na configuração registrada');
  }
  if (typeof p.versao_painel !== 'string' || !HEX64.test(p.versao_painel)) return recusa('versão do painel ausente ou inválida');

  // Fichas: conjunto exato, avaliador, hash e nota iguais ao snapshot autenticado atual.
  if (!Array.isArray(p.fichas)) return recusa('fichas ausentes');
  if (!p.fichas.every(x => ehObjeto(x) && mesmasChaves(x, ['escala_id', 'usuario_id', 'hash', 'nota']))) return recusa('ficha com estrutura inválida');
  const ids = p.fichas.map(x => x.escala_id);
  if (new Set(ids).size !== ids.length) return recusa('ficha duplicada');
  const esperadas = m.esperado.filter(s => s.quesito === q);
  if (ids.length !== esperadas.length || !esperadas.every(s => ids.includes(s.id))) return recusa('conjunto de fichas divergente');
  for (const x of p.fichas) {
    const s = esperadas.find(e => e.id === x.escala_id), atual = fichasAtuais.find(f => f.s.id === x.escala_id);
    if (x.usuario_id !== s.usuario_id) return recusa('avaliador divergente', { escala_id: x.escala_id });
    if (!atual || atual.estado !== 'verificado' || atual.hash !== x.hash) return recusa('ficha divergente', { escala_id: x.escala_id });
    if (typeof x.nota !== 'number' || x.nota !== atual.snapshot.nota) return recusa('nota divergente da ficha assinada', { escala_id: x.escala_id });
  }

  // Pendências: todas as de triagem atuais, resolvidas por "manter" registrado antes da liberação.
  if (!Array.isArray(p.pendencias_resolvidas) || !p.pendencias_resolvidas.every(x => typeof x === 'string')) return recusa('pendências com estrutura inválida');
  const alvo = [...p.pendencias_resolvidas];
  if (new Set(alvo).size !== alvo.length || alvo.join() !== [...alvo].sort().join()) return recusa('pendências duplicadas ou fora de ordem');
  const atuaisIds = ctx.pendencias.map(x => x.id).sort();
  if (alvo.join() !== atuaisIds.join()) return recusa('pendências divergentes');
  for (const id of alvo) { const em = ctx.mantidas.get(id); if (!em || em > lib.em) return recusa('pendência sem resolução registrada antes da liberação'); }

  // Autoria: revisor deste quesito neste evento, e a liberação consta da auditoria da fase 1.
  if (!ctx.autor || ctx.autor.perfil !== 'revisor' || ctx.autor.quesito !== q) return recusa('autor sem autorização de revisor do quesito');
  const aud = ctx.auditoria.filter(x => x.usuario_id === lib.usuario_id && x.depois?.hash === lib.hash && x.depois?.quesito === q && x.depois?.versao_painel === p.versao_painel);
  if (aud.length !== 1) return recusa('liberação sem trilha de auditoria correspondente');
  return { valida: true, payload: p };
}

// Versão verificável do que o revisor está vendo: manifesto, configuração, fichas, pendências,
// devoluções, histórico e liberação. Qualquer ação precisa informar a versão renderizada;
// se o estado mudou, o servidor responde 409 e exige nova conferência (P2-F2-05/09).
function versaoRevisao(m, q, configHash, fichas, pendencias, devolvidas, acoes, lib) {
  const base = {
    manifesto: m.hash, quesito: q, configuracao: configHash,
    fichas: fichas.map(f => [f.escala_id, f.estado, f.hash ?? null]),
    pendencias: pendencias.map(p => [p.id, p.resolvida]),
    devolvidas: devolvidas.map(d => d.escala_id),
    liberacao: lib?.hash ?? null,
  };
  // versao: qualquer mudança (inclusive comentários). versao_decisao: só o que sustenta manter/devolver/retirar,
  // usada pela tela para exigir reconferência de um texto digitado antes de a decisão mudar (P2-F2-05).
  return { versao: digest(JSON.stringify({ ...base, acoes: [acoes.length, acoes.at(-1)?.id ?? null] })), versao_decisao: digest(JSON.stringify(base)) };
}

// Estado consolidado de um quesito de uma apresentação. Usado pelo revisor e pela coordenação.
export function estadoQuesito(db, m, q, verificar, config, nomes = nomesUsuarios(db, m.evento_id)) {
  const esperadas = m.esperado.filter(s => s.quesito === q);
  const unidadesBase = QUESITOS_DANCA.includes(q) ? m.dancas.map((d, i) => ({ danca_id: d.id, rotulo: `D${i + 1} · ${d.nome}` })) : [{ danca_id: null, rotulo: 'Apresentação do grupo' }];
  const acoes = acoesDe(db, m, q);
  const lib = get(db, 'SELECT * FROM f2_liberacao WHERE apresentacao_id=? AND quesito=? AND evento_id=?', m.id, q, m.evento_id);
  const ligado = revisorLigado(config, q), limite = config?.quesitos[q].limiteDesvio ?? null;
  const configHash = config ? digest(JSON.stringify(config)) : null;
  const atuais = fichasDoQuesito(m, q, verificar);

  const devolucoes = new Map();
  for (const a of acoes) {
    if (a.acao === 'devolver') devolucoes.set(a.escala_id, a);
    if (a.acao === 'retirar_devolucao') devolucoes.delete(a.escala_id);
  }
  // D3: a devolução que gerou uma reabertura já reassinada pelo avaliador está encerrada pela nova versão assinada.
  const encerradas = devolucoesEncerradas(db, m.id, q);
  for (const [escala, a] of devolucoes) if (encerradas.has(a.id)) devolucoes.delete(escala);
  const mantidas = new Map(acoes.filter(a => a.acao === 'manter').map(a => [a.pendencia_id, a]));

  const unidades = unidadesBase.map(u => {
    const fichas = atuais.filter(x => x.s.danca_id === u.danca_id).map((x, i) => {
      const f = { escala_id: x.s.id, usuario_id: x.s.usuario_id, avaliador: nomes.get(x.s.usuario_id) ?? x.s.usuario_id, ordem: i + 1, estado: x.estado };
      if (x.estado === 'verificado') Object.assign(f, { nota: x.snapshot.nota, hash: x.hash, assinado_em: x.snapshot.em, snapshot: x.snapshot });
      if (x.motivos) f.motivos = x.motivos;
      return f;
    });
    const ok = fichas.filter(f => f.estado === 'verificado');
    const completa = ok.length === fichas.length && fichas.length > 0;
    const media = ok.length ? exib3(ok.reduce((s, f) => s + f.nota, 0) / ok.length) : null;
    aplicarDesvios(ok);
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
    } else if (['invalido', 'legado_sem_snapshot', 'incompativel'].includes(f.estado)) {
      const incompat = f.estado === 'incompativel';
      pendencias.push({ id: digest(JSON.stringify([f.escala_id, 'integridade', f.estado, f.motivos ?? null])), tipo: 'integridade', gravidade: 'urgente', escala_id: f.escala_id, unidade: u.rotulo, avaliador: f.avaliador,
        titulo: incompat ? 'Ficha incompatível com o manifesto' : 'Integridade da ficha não confirmada',
        detalhe: (incompat ? 'Diverge em: ' + f.motivos.join(', ') + '. ' : '') + 'Somente a coordenação pode tratar; a liberação fica bloqueada', resolvida: false, bloqueiaSempre: true });
    }
  }
  const devolvidas = [...devolucoes.values()].map(a => ({ escala_id: a.escala_id, texto: a.texto, em: a.em, avaliador: nomes.get(esperadas.find(s => s.id === a.escala_id)?.usuario_id) ?? '' }));
  const todasFichas = unidades.flatMap(u => u.fichas);
  const recebidas = todasFichas.filter(f => f.estado === 'verificado').length;
  const abertas = pendencias.filter(p => !p.resolvida).length;
  const integridade = pendencias.some(p => p.tipo === 'integridade');

  const conferencia = lib ? validarLiberacao(lib, m, q, atuais, contextoLiberacao(db, m, q, lib, pendencias)) : null;
  let estado;
  if (!esperadas.length) estado = 'sem_escala';
  else if (lib && !conferencia.valida) estado = 'integridade';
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
    unidades, pendencias, devolvidas, configuracao_hash: configHash,
    ...versaoRevisao(m, q, configHash, todasFichas, pendencias, devolvidas, acoes, lib),
    liberacao: lib ? { id: lib.id, em: lib.em, usuario: nomes.get(lib.usuario_id) ?? lib.usuario_id, hash: lib.hash, valida: conferencia.valida, motivo: conferencia.valida ? null : conferencia.motivo } : null,
    historico: acoes.map(a => ({ acao: a.acao, rotulo: ROTULO_ACAO[a.acao], autoria: 'revisor', escala_id: a.escala_id, pendencia_id: a.pendencia_id, texto: a.texto, em: a.em, usuario: nomes.get(a.usuario_id) ?? a.usuario_id })),
  };
}

// Toda ação registrada aqui é do revisor autenticado. Nenhuma representa confirmação do avaliador.
export const ROTULO_ACAO = {
  comentar: 'Comentário do revisor',
  manter: 'Nota mantida pelo revisor',
  devolver: 'Devolvida ao avaliador pelo revisor',
  retirar_devolucao: 'Devolução retirada pelo revisor (sem confirmação do avaliador)',
};

// Remove o snapshot bruto antes de enviar ao navegador; mantém só o necessário à revisão.
function publico(e) {
  return { ...e, unidades: e.unidades.map(u => ({ ...u, fichas: u.fichas.map(({ snapshot, ...f }) => snapshot ? { ...f, detalhe: indicadores(e.quesito, snapshot) } : f) })) };
}

export function listarParaRevisao(db, u, verificar, quesitoPedido) {
  exigirEsquema(db);
  const q = quesitoDoUsuario(u, quesitoPedido), config = configuracaoVigente(db, u.evento_id)?.config ?? null, nomes = nomesUsuarios(db, u.evento_id);
  const lista = manifestosDoEvento(db, u.evento_id).map(m => {
    if (!m.integro) return { apresentacao_id: m.id, integro: false };
    const e = estadoQuesito(db, m, q, verificar, config, nomes);
    return { apresentacao_id: m.id, integro: true, grupo: m.grupo, cidade: m.grupo_cidade, etapa: m.etapa, categoria: m.categoria, estado: e.estado, esperadas: e.esperadas, recebidas: e.recebidas, abertas: e.abertas };
  });
  return { quesito: q, nome: NOME_QUESITO[q], revisorLigado: revisorLigado(config, q), apresentacoes: lista };
}

export function painelRevisao(db, u, verificar, apresentacaoId, quesitoPedido) {
  exigirEsquema(db);
  const q = quesitoDoUsuario(u, quesitoPedido), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  const config = configuracaoVigente(db, u.evento_id)?.config ?? null;
  const e = estadoQuesito(db, m, q, verificar, config);
  return { grupo: m.grupo, cidade: m.grupo_cidade, regiao: m.grupo_regiao, etapa: m.etapa, categoria: m.categoria, manifesto_hash: m.hash, ...publico(e) };
}

const ACOES = ['comentar', 'manter', 'devolver', 'retirar_devolucao'];
export const CODIGO_PAINEL_DESATUALIZADO = 'W9_FASE2_PAINEL_DESATUALIZADO';
export const CODIGO_CONFIRMACAO_AVALIADOR = 'W9_FASE2_CONFIRMACAO_AVALIADOR_PENDENTE_D3';
const desatualizado = () => fail(409, 'O painel mudou desde a sua conferência; recarregue e confira de novo', { code: CODIGO_PAINEL_DESATUALIZADO });

// Chamar dentro de transaction() da fase 1 (BEGIN IMMEDIATE): o estado é recalculado sob o lock.
export function registrarAcao(db, u, verificar, apresentacaoId, b) {
  exigirEsquema(db);
  if (u.perfil !== 'revisor') fail(403, 'Somente o revisor do quesito');
  const q = quesitoDoUsuario(u, b?.quesito ?? null), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  // Confirmação pelo avaliador exige ação autenticada do próprio avaliador e nova assinatura (D3).
  if (b?.acao === 'confirmar_avaliador' || b?.acao === 'encerrar_devolucao') fail(409, 'Confirmação do avaliador depende do protocolo de reabertura e reassinatura da fase 1 (D3)', { code: CODIGO_CONFIRMACAO_AVALIADOR });
  ensure(b && ACOES.includes(b.acao), 400, 'Ação inválida');
  ensure(texto(b.texto), 400, 'Texto obrigatório (até 2000 caracteres)');
  ensure(typeof b.versao === 'string', 400, 'Informe a versão do painel conferido');
  const config = configuracaoVigente(db, u.evento_id)?.config ?? null;
  if (!revisorLigado(config, q)) fail(409, 'Revisor desligado neste quesito pela configuração do evento');
  const e = estadoQuesito(db, m, q, verificar, config);
  if (e.liberacao) fail(409, 'Quesito já liberado para a apuração');
  if (b.versao !== e.versao) desatualizado();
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
  if (b.acao === 'retirar_devolucao') {
    ensure(ficha, 400, 'Informe a ficha'); if (!aberta) fail(409, 'Ficha sem devolução aberta');
    if (reaberturaPendenteDaEscala(db, ficha.escala_id)) fail(409, 'Ficha já reaberta pela coordenação; aguarda a reassinatura do avaliador');
  }
  const escala = pendencia?.escala_id ?? ficha?.escala_id ?? null;
  const hash = fichas.find(f => f.escala_id === escala)?.hash ?? null;
  const reg = { id: id(), em: now() };
  db.prepare('INSERT INTO f2_revisao_acao VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, q, escala, pendencia?.id ?? null, b.acao, b.texto.trim(), hash, u.id, reg.em);
  audit(db, u, 'f2_revisao_' + b.acao, m.id, null, { quesito: q, escala_id: escala, pendencia_id: pendencia?.id ?? null, ficha_hash: hash, acao_id: reg.id, autoria: 'revisor', versao_painel: e.versao });
  return { ...reg, rotulo: ROTULO_ACAO[b.acao] };
}

export function liberarQuesito(db, u, verificar, apresentacaoId, b = {}) {
  exigirEsquema(db);
  if (u.perfil !== 'revisor') fail(403, 'Somente o revisor do quesito');
  const q = quesitoDoUsuario(u, b.quesito ?? null), m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(typeof b.manifesto_hash === 'string', 400, 'Informe o manifesto conferido');
  ensure(typeof b.versao === 'string', 400, 'Informe a versão do painel conferido');
  if (b.manifesto_hash !== m.hash) fail(409, 'Manifesto alterado; recarregue', { code: CODIGO_PAINEL_DESATUALIZADO });
  const cfg = configuracaoVigente(db, u.evento_id), config = cfg?.config ?? null;
  const e = estadoQuesito(db, m, q, verificar, config);
  if (e.estado === 'liberado') fail(409, 'Quesito já liberado');
  if (b.versao !== e.versao) desatualizado();
  if (e.estado === 'dispensado') fail(409, 'Revisor desligado neste quesito: liberação automática');
  if (e.estado !== 'pronto') fail(409, 'Liberação bloqueada: ' + e.estado);
  const fichas = e.unidades.flatMap(x => x.fichas).map(f => ({ escala_id: f.escala_id, usuario_id: f.usuario_id, hash: f.hash, nota: f.nota }));
  const payload = JSON.stringify({ esquema: 2, evento_id: u.evento_id, apresentacao_id: m.id, manifesto_hash: m.hash, quesito: q,
    configuracao: cfg ? { versao: cfg.versao, hash: cfg.hash } : null, versao_painel: e.versao, fichas,
    pendencias_resolvidas: e.pendencias.map(p => p.id).sort(), usuario_id: u.id });
  const reg = { id: id(), em: now(), hash: digest(payload) };
  db.prepare('INSERT INTO f2_liberacao VALUES(?,?,?,?,?,?,?,?,?)').run(reg.id, u.evento_id, m.id, q, 'revisor', payload, reg.hash, u.id, reg.em);
  audit(db, u, 'f2_liberar_quesito', m.id, null, { quesito: q, hash: reg.hash, liberacao_id: reg.id, versao_painel: e.versao });
  return reg;
}

// Conferência posterior (recuperação, sincronização futura, homologação): mesma verificação do painel.
export function conferirLiberacao(db, eventoId, verificar, liberacaoId) {
  const row = get(db, 'SELECT * FROM f2_liberacao WHERE id=? AND evento_id=?', liberacaoId, eventoId);
  if (!row) return { valida: false, motivo: 'inexistente' };
  const m = manifestosDoEvento(db, eventoId).find(x => x.id === row.apresentacao_id);
  if (!m || !m.integro) return { valida: false, motivo: 'manifesto indisponível ou inválido' };
  if (!QUESITOS.includes(row.quesito)) return { valida: false, motivo: 'quesito divergente' };
  const e = estadoQuesito(db, m, row.quesito, verificar, configuracaoVigente(db, eventoId)?.config ?? null);
  return e.liberacao ? { valida: e.liberacao.valida, motivo: e.liberacao.motivo } : { valida: false, motivo: 'inexistente' };
}
