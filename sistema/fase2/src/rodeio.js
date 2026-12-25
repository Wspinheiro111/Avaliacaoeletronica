// Tela 16 — modo rodeio: configuração por evento, versionada e imutável.
// Não altera regulamento, fórmulas nem o manifesto da fase 1: registra o que o evento promete
// e confere se as apresentações fechadas seguem essa configuração.
import { audit, digest, now } from '../../fase1/src/fase1-db.js';
import { CATEGORIAS } from '../../fase1/src/calculo.js';
import { fail, ensure } from './erros.js';
import { exigirEsquema, ordem, colunaSeq } from './esquema.js';
import { QUESITOS, QUESITOS_DANCA, LIMITES_AVALIADORES, MAXIMO } from './contexto.js';
import { DANCAS_TEMPO_ESPECIAL, tempoEspecialMinutos } from './tempo.js';

export const MODALIDADES = {
  dancas_tradicionais: { nome: 'Danças tradicionais', suportadaPeloMotor: true },
  entrada_saida: { nome: 'Coreografia de entrada e saída', suportadaPeloMotor: true },
  dancas_salao: { nome: 'Danças de salão', suportadaPeloMotor: false },
};
export const SORTEIO_DANCAS = ['livre', 'por_bloco', 'importado'];

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const inteiro = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const milesimo = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-8;
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const coordenacao = u => { if (u.perfil !== 'coordenador') fail(403, 'Somente coordenação'); };

// Valida e devolve a forma canônica (ordem de chaves fixa, para hash estável).
export function validarConfiguracao(c) {
  ensure(chavesExatas(c, ['esquema', 'tipo', 'modalidades', 'quesitos', 'regras']), 400, 'Configuração exige esquema, tipo, modalidades, quesitos e regras');
  ensure(c.esquema === 1, 400, 'Esquema de configuração não suportado');
  ensure(['rodeio', 'enart'].includes(c.tipo), 400, 'Tipo de evento deve ser rodeio ou enart');

  ensure(Array.isArray(c.modalidades) && c.modalidades.length >= 1 && c.modalidades.length <= Object.keys(MODALIDADES).length, 400, 'Informe ao menos uma modalidade');
  const vistas = new Set();
  const modalidades = c.modalidades.map(m => {
    ensure(chavesExatas(m, ['id', 'categorias', 'gruposPrevistos']) && MODALIDADES[m.id], 400, 'Modalidade inválida');
    ensure(!vistas.has(m.id), 400, 'Modalidade repetida'); vistas.add(m.id);
    // Exibida na tela, mas não selecionável: o motor da fase 1 não tem planilha de danças de salão.
    if (!MODALIDADES[m.id].suportadaPeloMotor) fail(409, MODALIDADES[m.id].nome + ': modalidade sem planilha no motor da fase 1; não pode ser configurada', { code: 'W9_FASE2_MODALIDADE_NAO_SUPORTADA' });
    ensure(Array.isArray(m.categorias) && m.categorias.length >= 1 && m.categorias.every(x => CATEGORIAS.includes(x)) && new Set(m.categorias).size === m.categorias.length, 400, 'Categorias inválidas: use ' + CATEGORIAS.join(', '));
    ensure(inteiro(m.gruposPrevistos, 0, 500), 400, 'Grupos previstos deve ser inteiro de 0 a 500');
    return { id: m.id, categorias: CATEGORIAS.filter(x => m.categorias.includes(x)), gruposPrevistos: m.gruposPrevistos };
  });
  ensure(vistas.has('dancas_tradicionais') || vistas.has('entrada_saida'), 400, 'O motor atual avalia danças tradicionais e entrada/saída; inclua ao menos uma');

  ensure(chavesExatas(c.quesitos, QUESITOS), 400, 'Configure os sete quesitos explicitamente');
  const quesitos = {};
  for (const q of QUESITOS) {
    const x = c.quesitos[q], [min, max] = LIMITES_AVALIADORES[q];
    ensure(chavesExatas(x, ['avaliadores', 'revisor', 'limiteDesvio']), 400, 'Quesito incompleto: ' + q);
    ensure(inteiro(x.avaliadores, min, max), 400, `Avaliadores de ${q}: de ${min} a ${max} (limite do manifesto da fase 1)`);
    ensure(typeof x.revisor === 'boolean', 400, 'Revisor ligado/desligado explícito: ' + q);
    ensure(x.limiteDesvio === null || milesimo(x.limiteDesvio, 0.001, MAXIMO[q]), 400, 'Limite de desvio inválido: ' + q);
    quesitos[q] = { avaliadores: x.avaliadores, revisor: x.revisor, limiteDesvio: x.limiteDesvio };
  }
  if (vistas.has('entrada_saida')) ensure(quesitos.entrada.avaliadores >= 1 && quesitos.saida.avaliadores >= 1, 400, 'Entrada e saída exige avaliadores de entrada e de saída');
  else ensure(quesitos.entrada.avaliadores === 0 && quesitos.saida.avaliadores === 0, 400, 'Sem modalidade de entrada e saída, deixe esses quesitos com 0 avaliadores');

  const r = c.regras;
  // tempoEspecialMinutos é opcional: configurações gravadas antes dele continuam válidas (ver tempo.js).
  const especial = r != null && typeof r === 'object' && Object.hasOwn(r, 'tempoEspecialMinutos');
  ensure(chavesExatas(r, ['tempoMinutos', ...(especial ? ['tempoEspecialMinutos'] : []), 'notasCegas', 'telao', 'recurso', 'sorteioDancas']), 400, 'Regras incompletas');
  ensure(inteiro(r.tempoMinutos, 5, 60), 400, 'Tempo por grupo: inteiro de 5 a 60 minutos');
  if (especial) ensure(inteiro(r.tempoEspecialMinutos, r.tempoMinutos, 60), 400, `Tempo com ${DANCAS_TEMPO_ESPECIAL.join(', ')}: inteiro do tempo por grupo (${r.tempoMinutos}) até 60 minutos`);
  // A fase 1 só oferece notas cegas (avaliador vê apenas as próprias fichas). Desligar exigiria mudar a fase 1.
  ensure(r.notasCegas === true, 409, 'Notas cegas desligadas não são suportadas pela fase 1');
  ensure(typeof r.telao === 'boolean' && typeof r.recurso === 'boolean', 400, 'Telão e recurso devem ser explícitos');
  ensure(SORTEIO_DANCAS.includes(r.sorteioDancas), 400, 'Sorteio das danças: ' + SORTEIO_DANCAS.join(', '));
  if (c.tipo === 'enart') ensure(r.sorteioDancas === 'importado', 400, 'No ENART o sorteio é do MTG: use "importado"');

  return { esquema: 1, tipo: c.tipo, modalidades, quesitos, regras: { tempoMinutos: r.tempoMinutos, ...(especial ? { tempoEspecialMinutos: r.tempoEspecialMinutos } : {}), notasCegas: true, telao: r.telao, recurso: r.recurso, sorteioDancas: r.sorteioDancas } };
}

// Regras derivadas, nunca configuráveis: refletem o motor existente.
export function derivados(config) {
  return {
    descarte: Object.fromEntries(QUESITOS_DANCA.map(q => [q, config.quesitos[q].avaliadores > 3])),
    agregacao: 'soma',
    descontoTempo: { porMinutoOuFracao: 1, limiteMinutos: config.regras.tempoMinutos, limiteEspecialMinutos: tempoEspecialMinutos(config.regras), dancasEspeciais: [...DANCAS_TEMPO_ESPECIAL],
      aplicacao: 'sugestao', fonte: 'calculo.descontoTempo (fase 1)' },
  };
}

// O que cada opção efetivamente faz hoje. Evita prometer efeito que só existe em fase futura.
export function capacidades(config) {
  const cap = [
    { opcao: 'avaliadores por quesito', efeito: 'conferido contra cada manifesto fechado', ativo: true },
    { opcao: 'revisor por quesito', efeito: 'exige liberação do revisor; desligado libera ao verificar todas as fichas', ativo: true },
    { opcao: 'limite de desvio', efeito: 'gera pendência de desvio para o revisor', ativo: true },
    { opcao: 'tempo por grupo', efeito: 'cronômetro da coordenação; o TPO calculado é só sugestão e entra na nota se a coordenação confirmar', ativo: true },
    { opcao: 'tempo com danças de tempo maior', efeito: `limite usado quando a apresentação tem ${DANCAS_TEMPO_ESPECIAL.join(', ')}`, ativo: true },
    { opcao: 'notas cegas', efeito: 'garantido pela fase 1 (sempre ligado)', ativo: true },
    { opcao: 'telão', efeito: 'registrado; tela 12 é da fase 4', ativo: false },
    { opcao: 'recurso da entidade', efeito: 'registrado; tela 13 é da fase 4', ativo: false },
    { opcao: 'sorteio das danças', efeito: 'registrado; telas 11/19 são da fase 3', ativo: false },
  ];
  return cap;
}

const ultima = (db, eventoId) => get(db, 'SELECT * FROM f2_config_evento WHERE evento_id=? ORDER BY versao DESC LIMIT 1', eventoId);
export const configuracaoTravada = (db, eventoId) => !!get(db, 'SELECT 1 FROM apresentacao_manifesto WHERE evento_id=? LIMIT 1', eventoId);
export const CODIGO_SEM_CONFIGURACAO = 'W9_FASE2_EVENTO_SEM_CONFIGURACAO';
export const CODIGO_TRAVADA = 'W9_FASE2_CONFIGURACAO_TRAVADA';

// Situação explícita da configuração do evento (P2-F2-03):
// - aberta: sem manifesto fechado, pode receber versões;
// - vigente: travada com configuração cadastrada (estado regular);
// - impedido_sem_configuracao: a fase 1 fechou manifesto antes de existir configuração.
//   Não há edição retroativa; o evento fica impedido até decisão da organização. A prevenção
//   definitiva é o fechamento do manifesto exigir a configuração (D4, fase 1).
export function situacaoConfiguracao(db, eventoId) {
  const travada = configuracaoTravada(db, eventoId), existe = !!ultima(db, eventoId);
  if (!travada) return { estado: 'aberta', travada: false };
  if (existe) return { estado: 'vigente', travada: true };
  return { estado: 'impedido_sem_configuracao', travada: true, codigo: CODIGO_SEM_CONFIGURACAO,
    motivo: 'Apresentações foram fechadas antes de existir configuração. A configuração não pode ser cadastrada retroativamente; o evento não pode indicar prontidão para homologação.' };
}

function registro(row) {
  if (!row) return null;
  if (digest(row.payload) !== row.hash) fail(409, 'Configuração do evento com integridade inválida');
  const config = JSON.parse(row.payload);
  return { versao: row.versao, hash: row.hash, criado_em: row.criado_em, origem_evento_id: row.origem_evento_id, config };
}

// Leitura interna (sem checagem de perfil) para revisão e coordenação.
export function configuracaoVigente(db, eventoId) { exigirEsquema(db); return registro(ultima(db, eventoId)); }

export function lerConfiguracao(db, u) {
  exigirEsquema(db);
  if (!['coordenador', 'revisor'].includes(u.perfil)) fail(403, 'Sem acesso');
  const r = registro(ultima(db, u.evento_id));
  const sit = situacaoConfiguracao(db, u.evento_id);
  return { evento_id: u.evento_id, travada: sit.travada, situacao: sit, categorias: CATEGORIAS, modalidades: MODALIDADES, limites: LIMITES_AVALIADORES, dancasTempoEspecial: DANCAS_TEMPO_ESPECIAL,
    ...(r ? { ...r, derivados: derivados(r.config), capacidades: capacidades(r.config) } : { versao: 0, config: null }) };
}

// Chamar dentro de transaction() da fase 1 (BEGIN IMMEDIATE).
export function salvarConfiguracao(db, u, entrada, { versaoEsperada, origemEventoId = null } = {}) {
  exigirEsquema(db); coordenacao(u);
  const sit = situacaoConfiguracao(db, u.evento_id);
  if (sit.estado === 'impedido_sem_configuracao') fail(409, sit.motivo, { code: CODIGO_SEM_CONFIGURACAO });
  if (sit.travada) fail(409, 'Configuração travada: o evento já tem apresentações fechadas', { code: CODIGO_TRAVADA });
  const atual = ultima(db, u.evento_id), versaoAtual = atual?.versao ?? 0;
  ensure(Number.isInteger(versaoEsperada), 400, 'Informe a versão que está sendo alterada');
  if (versaoEsperada !== versaoAtual) fail(409, 'Configuração alterada por outra pessoa; recarregue');
  const config = validarConfiguracao(entrada);
  const payload = JSON.stringify(config), hash = digest(payload);
  if (atual && atual.hash === hash) return { ...registro(atual), repeticao: true };
  const versao = versaoAtual + 1, em = now();
  db.prepare('INSERT INTO f2_config_evento VALUES(?,?,?,?,?,?,?)').run(u.evento_id, versao, payload, hash, u.id, origemEventoId, em);
  audit(db, u, 'f2_configurar_evento', u.evento_id, atual ? { versao: atual.versao, hash: atual.hash } : null, { versao, hash, origemEventoId });
  return { versao, hash, criado_em: em, origem_evento_id: origemEventoId, config, derivados: derivados(config), capacidades: capacidades(config) };
}

// Duplica a configuração vigente de outro evento da mesma organização.
export function duplicarConfiguracao(db, u, origemEventoId, versaoEsperada) {
  exigirEsquema(db); coordenacao(u);
  ensure(typeof origemEventoId === 'string' && origemEventoId.length <= 120, 400, 'Informe o evento de origem');
  ensure(origemEventoId !== u.evento_id, 400, 'Origem deve ser outro evento');
  const orgs = db.prepare('SELECT id, org_id FROM evento WHERE id IN (?,?)').all(u.evento_id, origemEventoId);
  const destino = orgs.find(x => x.id === u.evento_id), origem = orgs.find(x => x.id === origemEventoId);
  if (!origem || origem.org_id !== destino?.org_id) fail(404, 'Evento de origem indisponível');
  const r = registro(ultima(db, origemEventoId));
  if (!r) fail(404, 'Evento de origem sem configuração');
  return salvarConfiguracao(db, u, r.config, { versaoEsperada, origemEventoId });
}

export function eventosDaOrganizacao(db, u) {
  exigirEsquema(db); coordenacao(u);
  return db.prepare(`SELECT e.id, e.nome, e.cidade, (SELECT max(versao) FROM f2_config_evento c WHERE c.evento_id=e.id) versao
    FROM evento e WHERE e.org_id=(SELECT org_id FROM evento WHERE id=?) AND e.id<>? ORDER BY e.nome`).all(u.evento_id, u.evento_id)
    .filter(x => x.versao != null);
}

// Divergências entre o manifesto fechado (fase 1) e a configuração do evento.
export function divergenciasManifesto(config, m) {
  if (!config) return [];
  const out = [];
  for (const q of QUESITOS) {
    const esperado = config.quesitos[q].avaliadores;
    const porUnidade = QUESITOS_DANCA.includes(q)
      ? m.dancas.map(d => m.esperado.filter(s => s.quesito === q && s.danca_id === d.id).length)
      : [m.esperado.filter(s => s.quesito === q).length];
    for (const n of new Set(porUnidade)) if (n !== esperado) out.push({ quesito: q, configurado: esperado, manifesto: n });
  }
  return out;
}
