// D3 — reabertura e reassinatura de ficha devolvida.
//
// Princípios (decididos pelo Will em 07/12/2026, "conforme o sugerido"; o Regulamento ENART 2026 prevalece):
//  1. SOMENTE a coordenação geral (perfil `coordenador`) reabre uma ficha devolvida, com motivo e fundamento obrigatórios.
//     O revisor não reabre, não altera e não recalcula nota (Regulamento, art. 17 §4º).
//  2. A assinatura anterior é INVALIDADA para o cálculo e a versão anterior é PRESERVADA: a ficha da fase 1 (planilha,
//     registro_enviado, assinatura) não é alterada nem apagada; a reabertura é um registro imutável que a torna não-vigente.
//  3. O avaliador designado reassina uma nova versão pelo mesmo protocolo da fase 1 (HMAC do servidor e, quando exigida,
//     assinatura individual ECDSA P-256 com desafio). A nota só entra no cálculo depois da reassinatura.
//  4. Tudo é append-only: f2_reabertura, f2_ficha_versao e a auditoria da fase 1 (f2_reabrir_ficha, f2_reassinar_ficha).
//
// Nada da fase 1 é alterado: este módulo só importa funções exportadas dela. O cálculo continua sendo o motor da fase 1
// (calculo.js), chamado por avaliar()/previa(); aqui só se decide QUAL versão da ficha é a vigente.
import { audit, digest, id, now } from '../../fase1/src/fase1-db.js';
import { avaliar } from '../../fase1/src/avaliacao.js';
import { cabecalhoApresentacao } from '../../fase1/src/apuracao.js';
import { COMPLEMENTARES } from '../../fase1/src/quesitos-complementares.js';
import { fichaPorCategoria } from '../../fase1/src/painel-contextual.js';
import { chaveRegistro, equalHex, sha256 } from '../../fase1/src/seguranca-registros.js';
import { estadoChave, exigeAssinaturaIndividual, desafio, validarProva, verificarProvaSnapshot, vinculoSnapshotValido } from '../../fase1/src/assinatura-individual.js';
import { fail, ensure } from './erros.js';
import { exigirEsquema } from './esquema.js';
import { manifestoDoEvento, manifestosDoEvento, criarVerificador, nomesUsuarios, NOME_QUESITO } from './contexto.js';

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const texto = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;

export const CODIGO_FICHA_REABERTA = 'W9_FASE2_FICHA_REABERTA';
export const CODIGO_QUESITO_LIBERADO = 'W9_FASE2_REABERTURA_QUESITO_LIBERADO';
// Fundamentos do Regulamento ENART 2026 (art. 17): a reabertura precisa declarar em qual hipótese se apoia.
// §4º: a revisão trata de erros de preenchimento; §5º: nas fases Inter-regional, Final e Finalíssima (Danças Tradicionais,
// Forças A e B) a Comissão Organizadora Artística pode verificar em vídeo e corrigir o equívoco do avaliador.
export const FUNDAMENTOS = {
  erro_formal_preenchimento: 'Erro formal de preenchimento (Regulamento ENART 2026, art. 17 §4º)',
  equivoco_verificado_em_video: 'Equívoco verificado em vídeo oficial pela Comissão Organizadora Artística (Regulamento ENART 2026, art. 17 §5º)',
};

const temReabertura = (db, eventoId) => !!get(db, 'SELECT 1 AS x FROM f2_reabertura WHERE evento_id=? LIMIT 1', eventoId);
export const eventoTemReabertura = (db, eventoId) => temReabertura(db, eventoId);
export const escalaTemReabertura = (db, eventoId, escalaId) => !!get(db, 'SELECT 1 AS x FROM f2_reabertura WHERE evento_id=? AND escala_id=? LIMIT 1', eventoId, escalaId);

// Versão vigente de uma ficha: a última versão reassinada ou, se nunca foi reaberta, o envio original da fase 1.
function registroVigente(db, escalaId) {
  const v = get(db, 'SELECT v.versao, v.hash, v.assinatura FROM f2_ficha_versao v WHERE v.escala_id=? ORDER BY v.versao DESC LIMIT 1', escalaId);
  if (v) return { origem: 'reassinada', versao: v.versao, hash: v.hash, assinatura: v.assinatura };
  const r = get(db, 'SELECT p.versao AS versao, r.hash AS hash, r.assinatura AS assinatura FROM registro_enviado r JOIN planilha p ON p.escala_id=r.escala_id WHERE r.escala_id=?', escalaId);
  return r ? { origem: 'original', versao: r.versao, hash: r.hash, assinatura: r.assinatura } : null;
}

// Mesma verificação de verificarFicha() (fase 1), aplicada à versão reassinada: HMAC do servidor, prova individual,
// cabeçalho igual ao da escala, vínculo da chave e elo com a reabertura que a originou.
export function verificarVersao(db, mac, s, r, v) {
  try {
    const snap = JSON.parse(v.payload), h = snap.cabecalho;
    const ok = s && verificarProvaSnapshot(snap) && snap.esquema === 1
      && h.id === s.id && h.evento_id === s.evento_id && h.usuario_id === s.usuario_id && h.grupo_id === s.grupo_id
      && h.regulamento_id === s.regulamento_id && h.danca_id === s.danca_id && h.quesito === s.quesito
      && snap.versao === v.versao && snap.status === 'enviada' && snap.em === v.em
      && v.reabertura_id === r.id && v.escala_id === s.id && v.usuario_id === s.usuario_id
      && snap.reabertura?.id === r.id && snap.reabertura.ciclo === r.ciclo && snap.reabertura.versao_anterior === r.versao_anterior && snap.reabertura.hash_anterior === r.hash_anterior
      && equalHex(v.hash, sha256(v.payload)) && equalHex(v.assinatura, mac(v.payload));
    if (!ok) return { estado: 'invalido' };
    if (!vinculoSnapshotValido(db, snap)) return { estado: 'invalido' };
    return { estado: 'verificado', hash: v.hash, snapshot: snap };
  } catch { return { estado: 'invalido' }; }
}

// Verificador EFETIVO: o que a fase 1 publica, exceto para fichas reabertas.
//  - reaberta e ainda sem reassinatura: estado 'reaberta' (a nota NÃO entra em nenhum cálculo, prévia, painel ou liberação);
//  - reassinada: a versão vigente é a última reassinada e verificada (a anterior fica só como histórico);
//  - a ficha original precisa continuar íntegra: adulterá-la invalida a ficha, mesmo reaberta.
export function criarVerificadorEfetivo(db, secret) {
  const base = criarVerificador(db, secret), mac = chaveRegistro(secret);
  return (eventoId, escalaId) => {
    const b = base(eventoId, escalaId);
    const ultima = get(db, 'SELECT * FROM f2_reabertura WHERE evento_id=? AND escala_id=? ORDER BY ciclo DESC LIMIT 1', eventoId, escalaId);
    if (!ultima) return b;
    if (b.estado !== 'verificado') return b.estado === 'inexistente' ? b : { estado: 'invalido' };
    const s = get(db, 'SELECT * FROM escala WHERE id=? AND evento_id=?', escalaId, eventoId);
    const versoes = all(db, 'SELECT * FROM f2_ficha_versao WHERE escala_id=? ORDER BY versao', escalaId);
    const reaberturas = all(db, 'SELECT * FROM f2_reabertura WHERE escala_id=? ORDER BY ciclo', escalaId);
    // Cadeia completa: cada reabertura aponta para a versão imediatamente anterior (hash e versão) e cada versão para a sua reabertura.
    let anterior = { versao: b.snapshot.versao, hash: b.hash };
    for (const r of reaberturas) {
      if (r.versao_anterior !== anterior.versao || r.hash_anterior !== anterior.hash) return { estado: 'invalido' };
      const v = versoes.find(x => x.reabertura_id === r.id);
      if (!v) return r.id === ultima.id ? { estado: 'reaberta', reabertura_id: r.id, ciclo: r.ciclo } : { estado: 'invalido' };
      const ver = verificarVersao(db, mac, s, r, v);
      if (ver.estado !== 'verificado') return ver;
      if (r.id === ultima.id) return ver;
      anterior = { versao: v.versao, hash: v.hash };
    }
    return { estado: 'invalido' };
  };
}

// Devolução aberta de uma ficha: a última ação do revisor sobre a ficha é "devolver" e ainda nenhuma reabertura a usou.
export function devolucaoAberta(db, apresentacaoId, escalaId) {
  const ult = get(db, "SELECT * FROM f2_revisao_acao WHERE apresentacao_id=? AND escala_id=? AND acao IN ('devolver','retirar_devolucao') ORDER BY " + (db.backend === 'postgresql' ? 'seq' : 'rowid') + ' DESC LIMIT 1', apresentacaoId, escalaId);
  if (!ult || ult.acao !== 'devolver') return null;
  const usada = get(db, 'SELECT 1 AS x FROM f2_reabertura WHERE devolucao_acao_id=?', ult.id);
  return usada ? null : ult;
}
// Devoluções que já geraram uma reabertura reassinada (encerradas pela nova versão assinada pelo avaliador).
export const devolucoesEncerradas = (db, apresentacaoId, quesito) => new Set(all(db,
  'SELECT r.devolucao_acao_id AS id FROM f2_reabertura r JOIN f2_ficha_versao v ON v.reabertura_id=r.id WHERE r.apresentacao_id=? AND r.quesito=?', apresentacaoId, quesito).map(x => x.id));
export const reaberturaPendenteDaEscala = (db, escalaId) => get(db,
  'SELECT r.* FROM f2_reabertura r WHERE r.escala_id=? AND NOT EXISTS(SELECT 1 FROM f2_ficha_versao v WHERE v.reabertura_id=r.id)', escalaId) ?? null;

// ---- Reabertura pela coordenação geral ----
// Chamar dentro de transaction() (BEGIN IMMEDIATE): o estado é relido sob o lock.
export function reabrirFicha(db, u, verificar, apresentacaoId, b) {
  exigirEsquema(db);
  if (u.perfil !== 'coordenador') fail(403, 'Somente a coordenação geral reabre ficha devolvida');
  const m = manifestoDoEvento(db, u.evento_id, apresentacaoId);
  ensure(b && typeof b === 'object' && typeof b.escala_id === 'string', 400, 'Informe a ficha');
  ensure(typeof b.fundamento === 'string' && Object.hasOwn(FUNDAMENTOS, b.fundamento), 400, 'Informe o fundamento da reabertura (' + Object.keys(FUNDAMENTOS).join(' ou ') + ')');
  ensure(texto(b.motivo, 1000), 400, 'Motivo obrigatório (até 1000 caracteres)');
  const s = m.esperado.find(x => x.id === b.escala_id);
  if (!s) fail(404, 'Ficha fora desta apresentação');
  if (get(db, 'SELECT 1 AS x FROM f2_liberacao WHERE apresentacao_id=? AND quesito=? AND evento_id=?', m.id, s.quesito, u.evento_id))
    fail(409, 'Quesito já liberado para a apuração; a reabertura depende de nova decisão da comissão, fora deste fluxo', { code: CODIGO_QUESITO_LIBERADO });
  const v = verificar(u.evento_id, s.id);
  if (v.estado === 'reaberta') fail(409, 'Ficha já reaberta; aguarda a reassinatura do avaliador', { code: CODIGO_FICHA_REABERTA });
  if (v.estado !== 'verificado') fail(409, 'Só ficha enviada e íntegra pode ser reaberta');
  const dev = devolucaoAberta(db, m.id, s.id);
  if (!dev) fail(409, 'Só ficha devolvida pelo revisor e ainda sem reabertura pode ser reaberta');
  const vig = registroVigente(db, s.id);
  if (!vig || vig.hash !== v.hash) fail(409, 'Versão vigente divergente do registro; recarregue');
  const ciclo = (get(db, 'SELECT MAX(ciclo) AS c FROM f2_reabertura WHERE escala_id=?', s.id).c ?? 0) + 1;
  const reg = { id: id(), em: now(), ciclo };
  db.prepare('INSERT INTO f2_reabertura(id,evento_id,apresentacao_id,escala_id,quesito,ciclo,devolucao_acao_id,fundamento,motivo,versao_anterior,hash_anterior,assinatura_anterior,usuario_id,em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(reg.id, u.evento_id, m.id, s.id, s.quesito, ciclo, dev.id, b.fundamento, b.motivo.trim(), vig.versao, vig.hash, vig.assinatura, u.id, reg.em);
  audit(db, u, 'f2_reabrir_ficha', m.id, { versao: vig.versao, hash: vig.hash },
    { reabertura_id: reg.id, ciclo, escala_id: s.id, quesito: s.quesito, devolucao_acao_id: dev.id, fundamento: b.fundamento, motivo: b.motivo.trim(), versao_anterior: vig.versao, hash_anterior: vig.hash });
  return { ...reg, escala_id: s.id, quesito: s.quesito, versao_anterior: vig.versao, fundamento: b.fundamento, rotulo_fundamento: FUNDAMENTOS[b.fundamento] };
}

// ---- Reassinatura pelo avaliador designado ----
// Mesmo protocolo de POST /api/planilhas/:id/enviar da fase 1: preparar_assinatura (sem gravação) e depois prova.
const ESCOPO = `SELECT s.*,COALESCE(d.nome,'Apresentação do grupo') danca,d.itens,g.nome grupo,g.cidade grupo_cidade,g.regiao grupo_regiao,g.estado grupo_estado,g.categoria,e.nome evento,e.promotora,e.cidade,e.regiao,e.estado,e.arredondamento,o.nome mtg,r.versao regulamento,r.config,u.nome avaliador
  FROM escala s LEFT JOIN danca d ON d.id=s.danca_id JOIN grupo g ON g.id=s.grupo_id JOIN evento e ON e.id=s.evento_id JOIN org o ON o.id=e.org_id JOIN regulamento r ON r.id=e.regulamento_id JOIN usuario u ON u.id=s.usuario_id`;
const fichaEfetiva = s => (COMPLEMENTARES.includes(s.quesito) ? JSON.parse(s.itens) : fichaPorCategoria(JSON.parse(s.itens), JSON.parse(s.config), s.categoria));
const folha = (db, s) => {
  const { itens, config, ...cabecalho } = s, regra = JSON.parse(config)[s.quesito];
  return { cabecalho: { ...cabecalho, ...cabecalhoApresentacao(db, s.grupo_id) }, ficha: COMPLEMENTARES.includes(s.quesito) ? regra?.itens : fichaEfetiva(s)[s.quesito], regra };
};

export function reassinarFicha(db, u, secret, reaberturaId, b) {
  exigirEsquema(db);
  if (u.perfil !== 'avaliador') fail(403, 'Somente o avaliador designado reassina');
  const r = get(db, 'SELECT * FROM f2_reabertura WHERE id=? AND evento_id=?', reaberturaId, u.evento_id);
  if (!r) fail(404, 'Reabertura indisponível');
  const s = get(db, ESCOPO + ' WHERE s.id=? AND s.evento_id=?', r.escala_id, u.evento_id);
  if (!s || s.usuario_id !== u.id || s.quesito !== u.quesito) fail(404, 'Reabertura indisponível');
  ensure(b && typeof b === 'object' && !Array.isArray(b), 400, 'Dados inválidos');
  const mac = chaveRegistro(secret);
  const requisicao = b.requisicao === undefined ? null : b.requisicao;
  if (requisicao !== null && (typeof requisicao !== 'string' || !/^[-a-zA-Z0-9_]{16,100}$/.test(requisicao))) fail(400, 'Identificador de envio inválido');
  const hashRequisicao = requisicao === null ? null : digest(JSON.stringify({ versao: b.versao, manifesto_hash: b.manifesto_hash ?? null, dados: b.dados }));
  // Contrato do envio (validado ANTES de qualquer retorno idempotente, P3-009-06). Reconfirmação (b.modo === 'reconfirmacao', usada pela
  // tela do avaliador): vínculo OBRIGATÓRIO com o hash da versão anterior e, adiante, dados idênticos aos da versão anterior verificada.
  // Sem `modo`, a correção legítima de valores pela API continua permitida.
  const reconfirmacao = b.modo === 'reconfirmacao';
  if (b.modo !== undefined && !reconfirmacao) fail(400, 'Modo de envio inválido');
  if (reconfirmacao && typeof b.hash_anterior !== 'string') fail(400, 'Reconfirmação exige o hash da versão anterior');
  if (b.hash_anterior !== undefined && b.hash_anterior !== r.hash_anterior) fail(409, 'A ficha mostrada não é a versão anterior desta reabertura; recarregue');
  const jaAssinada = get(db, 'SELECT * FROM f2_ficha_versao WHERE reabertura_id=?', r.id);
  if (jaAssinada) {
    // Repetição do mesmo envio (mesma requisição e mesmos dados) devolve a versão gravada; qualquer outra tentativa é recusada.
    if (requisicao !== null) {
      const ver = verificarVersao(db, mac, s, r, jaAssinada);
      if (ver.estado === 'verificado' && ver.snapshot.requisicao?.id === requisicao) {
        if (ver.snapshot.requisicao.hash !== hashRequisicao) fail(409, 'Identificador de envio reutilizado com dados diferentes');
        // P3-009-06 (rodada 5): a repetição como reconfirmação só vale se a versão gravada tem os mesmos dados da versão anterior autenticada;
        // uma correção de valores gravada sem `modo` não pode ser reapresentada como reconfirmação.
        if (reconfirmacao) {
          const ant = versaoAnteriorDaReabertura(db, secret, s, r);
          if (!ant) fail(409, 'Versão anterior da ficha não confere com a reabertura; procure a coordenação');
          if (JSON.stringify(ver.snapshot.dados) !== JSON.stringify(ant.snapshot.dados)) fail(409, 'Reconfirmação exige os mesmos dados da versão anterior; esta versão foi gravada como correção de valores');
        }
        return { repeticao: true, reabertura_id: r.id, versao: jaAssinada.versao, hash: jaAssinada.hash, assinado_em: jaAssinada.em, nota: ver.snapshot.nota };
      }
    }
    fail(409, 'Reabertura já reassinada');
  }
  if (get(db, 'SELECT 1 AS x FROM f2_reabertura WHERE escala_id=? AND ciclo>?', s.id, r.ciclo)) fail(409, 'Reabertura superada por ciclo posterior');
  const atual = cabecalhoApresentacao(db, s.grupo_id).manifesto_hash ?? null;
  if ((b.manifesto_hash ?? null) !== atual) fail(409, 'Manifesto alterado; reabra a ficha antes de confirmar');
  if (!Number.isInteger(b.versao) || b.versao !== r.versao_anterior) fail(409, 'Versão desatualizada; recarregue');
  const res = avaliar(s.quesito, fichaEfetiva(s), b.dados, JSON.parse(s.config), s.arredondamento, true, reconfirmacao);
  if (reconfirmacao) {
    const ant = versaoAnteriorDaReabertura(db, secret, s, r);
    if (!ant) fail(409, 'Versão anterior da ficha não confere com a reabertura; procure a coordenação');
    if (JSON.stringify(res.dados) !== JSON.stringify(ant.snapshot.dados)) fail(409, 'Reconfirmação exige os mesmos dados da versão anterior; para corrigir valores use o envio de correção');
  }
  const estado = estadoChave(db, u);
  if (estado.estado === 'revogada') fail(409, 'Chave individual revogada; procure a coordenação para recuperação presencial');
  const chave = estado.ultima ?? null;
  if (!chave && exigeAssinaturaIndividual(db, u.evento_id)) fail(409, 'Evento exige assinatura individual; vincule a chave antes de enviar');
  if (b.preparar_assinatura !== undefined && b.preparar_assinatura !== true) fail(400, 'Preparação inválida');
  if (chave && requisicao === null) fail(400, 'Identificador de envio obrigatório para assinatura individual');
  if (b.preparar_assinatura && b.prova !== undefined) fail(400, 'Preparação não recebe assinatura');
  if (b.prova !== undefined && (!b.prova || typeof b.prova.em !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.prova.em))) fail(400, 'Horário do desafio inválido');
  const versao = r.versao_anterior + 1, em = b.prova?.em ?? now();
  let payload = JSON.stringify({ esquema: 1, ...folha(db, s), ...res, versao, status: 'enviada', em,
    ...(requisicao === null ? {} : { requisicao: { id: requisicao, hash: hashRequisicao } }),
    reabertura: { id: r.id, ciclo: r.ciclo, versao_anterior: r.versao_anterior, hash_anterior: r.hash_anterior } });
  if (b.preparar_assinatura) return chave ? { modo: 'individual', payload, desafio: desafio(mac, payload), fingerprint: chave.fingerprint, em, nota: res.nota } : { modo: 'interno', nota: res.nota };
  const prova = validarProva({ chave, prova: b.prova, payload, mac, equalHex });
  if (prova) payload = JSON.stringify({ ...JSON.parse(payload), assinatura_individual: prova });
  const assinatura = mac(payload), hash = digest(payload), vid = id();
  db.prepare('INSERT INTO f2_ficha_versao(id,evento_id,apresentacao_id,escala_id,quesito,reabertura_id,versao,payload,hash,assinatura,usuario_id,em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(vid, u.evento_id, r.apresentacao_id, s.id, s.quesito, r.id, versao, payload, hash, assinatura, u.id, em);
  audit(db, u, 'f2_reassinar_ficha', r.apresentacao_id, { versao: r.versao_anterior, hash: r.hash_anterior },
    { reabertura_id: r.id, ciclo: r.ciclo, escala_id: s.id, quesito: s.quesito, versao, hash, assinatura_individual: !!prova });
  return { repeticao: false, id: vid, reabertura_id: r.id, versao, hash, assinado_em: em, nota: res.nota, dados: res.dados, status: 'enviada' };
}

// ---- Ficha a reconfirmar (P1-009-01) ----
// A versão que o avaliador confere e reenvia é SEMPRE a imediatamente anterior à reabertura: a original da fase 1 no 1º ciclo e,
// depois, a última reassinada. Toda a cadeia é revalidada (HMAC, hash, vínculo da chave, elo reabertura→versão) e a versão
// precisa ter exatamente a versão e o hash que a reabertura registrou (versao_anterior, hash_anterior). Somente leitura;
// nunca devolve assinatura nem o payload bruto.
function versaoAnteriorDaReabertura(db, secret, s, r) {
  const b = criarVerificador(db, secret)(s.evento_id, s.id);
  if (b.estado !== 'verificado') return null;
  const mac = chaveRegistro(secret);
  let ant = { versao: b.snapshot.versao, hash: b.hash, snapshot: b.snapshot };
  for (const x of all(db, 'SELECT * FROM f2_reabertura WHERE escala_id=? AND ciclo<? ORDER BY ciclo', s.id, r.ciclo)) {
    if (x.versao_anterior !== ant.versao || x.hash_anterior !== ant.hash) return null;
    const v = get(db, 'SELECT * FROM f2_ficha_versao WHERE reabertura_id=?', x.id);
    if (!v) return null;
    const ver = verificarVersao(db, mac, s, x, v);
    if (ver.estado !== 'verificado') return null;
    ant = { versao: v.versao, hash: v.hash, snapshot: ver.snapshot };
  }
  return r.versao_anterior === ant.versao && r.hash_anterior === ant.hash ? ant : null;
}

export function fichaParaReconfirmar(db, u, secret, reaberturaId) {
  exigirEsquema(db);
  if (u.perfil !== 'avaliador') fail(403, 'Somente o avaliador designado reconfirma');
  const r = get(db, 'SELECT * FROM f2_reabertura WHERE id=? AND evento_id=?', reaberturaId, u.evento_id);
  const s = r && get(db, 'SELECT * FROM escala WHERE id=? AND evento_id=?', r.escala_id, u.evento_id);
  if (!s || s.usuario_id !== u.id || s.quesito !== u.quesito) fail(404, 'Reabertura indisponível');
  if (get(db, 'SELECT 1 AS x FROM f2_ficha_versao WHERE reabertura_id=?', r.id)) fail(409, 'Reabertura já reassinada');
  if (get(db, 'SELECT 1 AS x FROM f2_reabertura WHERE escala_id=? AND ciclo>?', s.id, r.ciclo)) fail(409, 'Reabertura superada por ciclo posterior');
  const ant = versaoAnteriorDaReabertura(db, secret, s, r);
  if (!ant) fail(409, 'Versão anterior da ficha não confere com a reabertura; procure a coordenação');
  const { cabecalho, ficha, dados, nota } = ant.snapshot;
  return { reabertura_id: r.id, ciclo: r.ciclo, versao: ant.versao, hash: ant.hash, manifesto_hash: cabecalho?.manifesto_hash ?? null, nota, snapshot: { cabecalho, ficha, dados, nota } };
}

// ---- Consulta ----
// Coordenação: todas as reaberturas do evento (ou de uma apresentação) e as devoluções ainda sem reabertura.
// Avaliador: somente as suas. Revisor: as do próprio quesito. Nunca devolve payload nem assinatura.
export function listarReaberturas(db, u, verificar, apresentacaoId = null) {
  exigirEsquema(db);
  const nomes = nomesUsuarios(db, u.evento_id);
  const ms = manifestosDoEvento(db, u.evento_id).filter(m => m.integro && (!apresentacaoId || m.id === apresentacaoId));
  if (apresentacaoId && !ms.length) fail(404, 'Apresentação indisponível');
  const permitida = s => u.perfil === 'coordenador' || (u.perfil === 'avaliador' && s.usuario_id === u.id && s.quesito === u.quesito) || (u.perfil === 'revisor' && s.quesito === u.quesito);
  if (!['coordenador', 'avaliador', 'revisor'].includes(u.perfil)) fail(403, 'Sem acesso');
  const reaberturas = [], devolvidas = [];
  for (const m of ms) {
    for (const s of m.esperado.filter(permitida)) {
      for (const r of all(db, 'SELECT * FROM f2_reabertura WHERE escala_id=? ORDER BY ciclo', s.id)) {
        const v = get(db, 'SELECT versao, hash, em FROM f2_ficha_versao WHERE reabertura_id=?', r.id);
        reaberturas.push({
          id: r.id, apresentacao_id: m.id, grupo: m.grupo, escala_id: s.id, quesito: s.quesito, nome_quesito: NOME_QUESITO[s.quesito], avaliador: nomes.get(s.usuario_id) ?? s.usuario_id,
          ciclo: r.ciclo, situacao: v ? 'reassinada' : 'aguarda_reassinatura', fundamento: r.fundamento, rotulo_fundamento: FUNDAMENTOS[r.fundamento], motivo: r.motivo,
          versao_anterior: r.versao_anterior, hash_anterior: r.hash_anterior, reaberta_em: r.em, reaberta_por: nomes.get(r.usuario_id) ?? r.usuario_id,
          nova_versao: v ? { versao: v.versao, hash: v.hash, em: v.em } : null,
          devolucao: (() => { const a = get(db, 'SELECT texto, em FROM f2_revisao_acao WHERE id=?', r.devolucao_acao_id); return a ? { texto: a.texto, em: a.em } : null; })(),
        });
      }
      if (u.perfil === 'coordenador' || u.perfil === 'revisor') {
        const dev = devolucaoAberta(db, m.id, s.id);
        if (dev && verificar(u.evento_id, s.id).estado === 'verificado') devolvidas.push({ apresentacao_id: m.id, grupo: m.grupo, escala_id: s.id, quesito: s.quesito, nome_quesito: NOME_QUESITO[s.quesito], avaliador: nomes.get(s.usuario_id) ?? s.usuario_id, texto: dev.texto, devolvida_em: dev.em });
      }
    }
  }
  return { fundamentos: Object.entries(FUNDAMENTOS).map(([codigo, rotulo]) => ({ codigo, rotulo })), reaberturas, devolvidas_sem_reabertura: devolvidas };
}
