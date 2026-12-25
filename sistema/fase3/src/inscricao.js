// Etapa 3A: inscrição das entidades (tela 17) e gestão das inscrições pela organização (tela 18).
// Perfis: 'entidade' (só a própria inscrição) e 'coordenador' (organização do evento: tudo do evento).
// Toda escrita grava no histórico append-only f3_historico (quem, quando, o quê).
import { randomInt } from 'node:crypto';
import { digest, id, now, passwordHash } from '../../fase1/src/fase1-db.js';
import { CATEGORIAS } from '../../fase1/src/calculo.js';
import { MODALIDADES } from '../../fase2/src/rodeio.js';
import { fail, ensure } from './erros.js';
import { conferir, calcularTaxa, calcularQuitacao, normalizarDocumento, dataValida, instanteValido, chaveIdentidade, documentoDaChave, PARES, LIMITES_LISTA } from './conferencia.js';
import { dancarinosVigentes, dadosVigentes } from './vigente.js';
import { criarContaEntidade } from './esquema.js';
import { validarArquivo, CODIGO_ARQUIVO_INVALIDO } from './arquivo.js';

export const CODIGO_CONFLITO = 'W9_FASE3_CONFLITO';
export const CODIGO_PRAZO = 'W9_FASE3_PRAZO_ENCERRADO';
export const CODIGO_SEM_CONFIG = 'W9_FASE3_SEM_CONFIGURACAO';
export const TAMANHO_MAX_ANEXO = 1024 * 1024; // 1 MiB por arquivo
const PRAZOS = ['inscricao', 'substituicao', 'pesquisaIndumentaria', 'sorteio'];
const SITUACOES_ENVIADAS = ['em_analise', 'pendencia', 'aprovada'];

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const texto = (v, max, min = 1) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const inteiro = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
const instante = v => instanteValido(v);

export const coordenacao = u => { if (u.perfil !== 'coordenador') fail(403, 'Somente a organização do evento'); };
export const somenteEntidade = u => { if (u.perfil !== 'entidade') fail(403, 'Somente a entidade'); };

export function historico(db, u, inscricaoId, acao, detalhe = {}) {
  db.prepare('INSERT INTO f3_historico(evento_id,inscricao_id,usuario_id,perfil,acao,detalhe,em) VALUES(?,?,?,?,?,?,?)')
    .run(u.evento_id, inscricaoId, u.id, u.perfil, acao, JSON.stringify(detalhe), now());
}

// ---------------------------------------------------------------- configuração (prazos, taxas, modalidades)

export function validarConfig(c) {
  ensure(chavesExatas(c, ['esquema', 'prazos', 'dataReferenciaIdade', 'taxas', 'modalidades']), 400, 'Configuração exige esquema, prazos, dataReferenciaIdade, taxas e modalidades');
  ensure(c.esquema === 1, 400, 'Esquema de configuração não suportado');
  ensure(chavesExatas(c.prazos, PRAZOS) && PRAZOS.every(k => c.prazos[k] === null || instante(c.prazos[k])), 400, 'Prazos: use data e hora com fuso (ex.: 2026-12-20T23:59:00-03:00) ou vazio');
  ensure(c.prazos.inscricao !== null, 400, 'Informe o prazo de inscrição');
  ensure(c.dataReferenciaIdade === null || dataValida(c.dataReferenciaIdade), 400, 'Data de referência da idade inválida (AAAA-MM-DD)');
  ensure(chavesExatas(c.taxas, ['grupo', 'porDancarino']) && inteiro(c.taxas.grupo, 0, 10_000_000) && inteiro(c.taxas.porDancarino, 0, 1_000_000), 400, 'Taxas em centavos, inteiras e não negativas');
  ensure(Array.isArray(c.modalidades) && c.modalidades.length >= 1 && c.modalidades.length <= 10, 400, 'Informe ao menos uma modalidade');
  const vistas = new Set();
  const modalidades = c.modalidades.map(m => {
    ensure(chavesExatas(m, ['id', 'categorias', 'dancarinos', 'musicos', 'paresIguais']) && MODALIDADES[m.id] && !vistas.has(m.id), 400, 'Modalidade inválida ou repetida');
    vistas.add(m.id);
    ensure(Array.isArray(m.categorias) && m.categorias.length >= 1 && m.categorias.every(x => CATEGORIAS.includes(x)) && new Set(m.categorias).size === m.categorias.length, 400, 'Categorias inválidas: use ' + CATEGORIAS.join(', '));
    ensure(chavesExatas(m.dancarinos, ['min', 'max']) && inteiro(m.dancarinos.min, 1, LIMITES_LISTA.dancarinos) && inteiro(m.dancarinos.max, m.dancarinos.min, LIMITES_LISTA.dancarinos), 400, 'Nº de dançarinos: mínimo e máximo entre 1 e ' + LIMITES_LISTA.dancarinos);
    ensure(chavesExatas(m.musicos, ['max']) && inteiro(m.musicos.max, 0, LIMITES_LISTA.musicos), 400, 'Nº máximo de músicos entre 0 e ' + LIMITES_LISTA.musicos);
    ensure(typeof m.paresIguais === 'boolean', 400, 'Informe se peões e prendas devem ser em número igual');
    return { id: m.id, categorias: CATEGORIAS.filter(x => m.categorias.includes(x)), dancarinos: { min: m.dancarinos.min, max: m.dancarinos.max }, musicos: { max: m.musicos.max }, paresIguais: m.paresIguais };
  });
  return { esquema: 1, prazos: Object.fromEntries(PRAZOS.map(k => [k, c.prazos[k]])), dataReferenciaIdade: c.dataReferenciaIdade, taxas: { grupo: c.taxas.grupo, porDancarino: c.taxas.porDancarino }, modalidades };
}

const abrirConfig = r => {
  if (!r) return null;
  if (digest(r.payload) !== r.hash) fail(409, 'Configuração de inscrição adulterada', { code: 'W9_FASE3_CONFIG_INVALIDA' });
  return { versao: r.versao, config: JSON.parse(r.payload), criado_em: r.criado_em };
};
export const configVigente = (db, eventoId) => abrirConfig(get(db, 'SELECT * FROM f3_config_inscricao WHERE evento_id=? ORDER BY versao DESC LIMIT 1', eventoId));
const configDaVersao = (db, eventoId, versao) => abrirConfig(get(db, 'SELECT * FROM f3_config_inscricao WHERE evento_id=? AND versao=?', eventoId, versao));
const configEm = (db, eventoId, instante) => abrirConfig(get(db, 'SELECT * FROM f3_config_inscricao WHERE evento_id=? AND criado_em<=? ORDER BY versao DESC LIMIT 1', eventoId, instante));
export const exigirConfig = (db, eventoId) => configVigente(db, eventoId) ?? fail(409, 'A organização ainda não abriu as inscrições deste evento', { code: CODIGO_SEM_CONFIG });

export function lerConfig(db, u) {
  coordenacao(u);
  return { evento_id: u.evento_id, vigente: configVigente(db, u.evento_id), modalidades: MODALIDADES, categorias: CATEGORIAS, limites: LIMITES_LISTA };
}

export function salvarConfig(db, u, config, versaoEsperada) {
  coordenacao(u);
  const atual = configVigente(db, u.evento_id);
  if ((atual?.versao ?? 0) !== versaoEsperada) fail(409, 'Outra pessoa alterou a configuração; recarregue', { code: CODIGO_CONFLITO, versao: atual?.versao ?? 0 });
  const c = validarConfig(config), payload = JSON.stringify(c), versao = (atual?.versao ?? 0) + 1;
  db.prepare('INSERT INTO f3_config_inscricao VALUES(?,?,?,?,?,?)').run(u.evento_id, versao, payload, digest(payload), u.id, now());
  historico(db, u, null, 'config_inscricao', { versao, hash: digest(payload) });
  return { versao, config: c };
}

// ---------------------------------------------------------------- contas das entidades

export const LOGIN = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const novoPin = () => String(randomInt(100000, 1000000));

export function listarEntidades(db, u) {
  coordenacao(u);
  return all(db, `SELECT e.id,e.nome,e.cidade,e.regiao,e.estado,us.login,e.criado_em,
    (SELECT COUNT(*) FROM f3_inscricao i WHERE i.entidade_id=e.id) inscricoes
    FROM f3_entidade e JOIN usuario us ON us.id=e.usuario_id WHERE e.evento_id=? ORDER BY e.nome`, u.evento_id);
}

// Cria a conta de perfil 'entidade' (login da fase 1) e o cadastro da entidade. O PIN volta UMA vez e não é guardado.
export function criarEntidade(db, u, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['nome', 'cidade', 'regiao', 'estado', 'login']), 400, 'Informe nome, cidade, região, estado e login');
  ensure(texto(b.nome, 120) && texto(b.cidade, 80) && texto(b.regiao, 80), 400, 'Nome, cidade e região obrigatórios');
  ensure(typeof b.estado === 'string' && /^[A-Z]{2}$/.test(b.estado), 400, 'Estado com 2 letras maiúsculas (ex.: RS)');
  ensure(typeof b.login === 'string' && LOGIN.test(b.login), 400, 'Login: 3 a 40 caracteres, letras minúsculas, números, ponto, hífen ou sublinhado');
  if (get(db, 'SELECT 1 FROM usuario WHERE evento_id=? AND login=?', u.evento_id, b.login)) fail(409, 'Login já usado neste evento');
  if (get(db, 'SELECT 1 FROM f3_entidade WHERE evento_id=? AND nome=?', u.evento_id, b.nome.trim())) fail(409, 'Entidade já cadastrada neste evento');
  const pin = novoPin(), usuarioId = id(), entidadeId = id();
  criarContaEntidade(db, { id: usuarioId, eventoId: u.evento_id, nome: b.nome.trim(), login: b.login, hash: passwordHash(pin) });
  db.prepare('INSERT INTO f3_entidade VALUES(?,?,?,?,?,?,?,?)').run(entidadeId, u.evento_id, usuarioId, b.nome.trim(), b.cidade.trim(), b.regiao.trim(), b.estado, now());
  historico(db, u, null, 'entidade_criada', { entidade_id: entidadeId, login: b.login });
  return { id: entidadeId, login: b.login, pin, aviso: 'Entregue o PIN à entidade. Ele não é mostrado de novo.' };
}

// Novo PIN para a entidade (perdeu o anterior). Encerra as sessões abertas dessa conta.
export function reemitirPinEntidade(db, u, entidadeId) {
  coordenacao(u);
  const e = get(db, 'SELECT * FROM f3_entidade WHERE id=? AND evento_id=?', entidadeId, u.evento_id) ?? fail(404, 'Entidade não encontrada');
  const pin = novoPin();
  db.prepare('UPDATE usuario SET hash=? WHERE id=? AND evento_id=? AND perfil=?').run(passwordHash(pin), e.usuario_id, u.evento_id, 'entidade');
  db.prepare('DELETE FROM sessao WHERE usuario_id=?').run(e.usuario_id);
  historico(db, u, null, 'entidade_pin_reemitido', { entidade_id: e.id });
  return { id: e.id, pin, aviso: 'PIN anterior e sessões abertas da entidade foram invalidados.' };
}

export const entidadeDe = (db, u) => get(db, 'SELECT * FROM f3_entidade WHERE usuario_id=? AND evento_id=?', u.id, u.evento_id) ?? fail(403, 'Conta sem cadastro de entidade');

// ---------------------------------------------------------------- inscrições

// Forma canônica dos dados do grupo. O rascunho pode estar incompleto: aqui só se valida tipo e tamanho.
export function canonizarDados(d) {
  ensure(chavesExatas(d, ['patrao', 'instrutor', 'dancarinos', 'musicos']), 400, 'Dados exigem patrao, instrutor, dancarinos e musicos');
  const nome = (o, rotulo) => { ensure(chavesExatas(o, ['nome']) && typeof o.nome === 'string' && o.nome.length <= 120, 400, rotulo + ' inválido'); return { nome: o.nome.trim() }; };
  ensure(Array.isArray(d.dancarinos) && d.dancarinos.length <= LIMITES_LISTA.dancarinos, 400, 'Lista de dançarinos inválida (máx. ' + LIMITES_LISTA.dancarinos + ')');
  ensure(Array.isArray(d.musicos) && d.musicos.length <= LIMITES_LISTA.musicos, 400, 'Lista de músicos inválida (máx. ' + LIMITES_LISTA.musicos + ')');
  const dancarinos = d.dancarinos.map((x, i) => {
    ensure(chavesExatas(x, ['nome', 'par', 'nascimento', 'documento']) && [x.nome, x.nascimento, x.documento].every(v => typeof v === 'string')
      && x.nome.length <= 120 && x.nascimento.length <= 10 && x.documento.length <= 30 && (x.par === '' || PARES.includes(x.par)), 400, 'Dançarino ' + (i + 1) + ' inválido');
    return { nome: x.nome.trim(), par: x.par, nascimento: x.nascimento.trim(), documento: x.documento.trim() };
  });
  const musicos = d.musicos.map((x, i) => {
    ensure(chavesExatas(x, ['nome', 'instrumento']) && typeof x.nome === 'string' && typeof x.instrumento === 'string' && x.nome.length <= 120 && x.instrumento.length <= 60, 400, 'Músico ' + (i + 1) + ' inválido');
    return { nome: x.nome.trim(), instrumento: x.instrumento.trim() };
  });
  return { patrao: nome(d.patrao, 'Patrão'), instrutor: nome(d.instrutor, 'Instrutor'), dancarinos, musicos };
}
const DADOS_VAZIOS = { patrao: { nome: '' }, instrutor: { nome: '' }, dancarinos: [], musicos: [] };

export const linha = (db, u, inscricaoId) => {
  const r = get(db, 'SELECT * FROM f3_inscricao WHERE id=? AND evento_id=?', inscricaoId, u.evento_id);
  if (!r) fail(404, 'Inscrição não encontrada');
  if (u.perfil === 'entidade' && r.entidade_id !== entidadeDe(db, u).id) fail(404, 'Inscrição não encontrada');
  if (!['entidade', 'coordenador'].includes(u.perfil)) fail(403, 'Sem acesso');
  return r;
};
const exigirVersao = (r, versao) => { if (r.versao !== versao) fail(409, 'A inscrição mudou desde a sua leitura; recarregue', { code: CODIGO_CONFLITO, versao: r.versao }); };
const anexosAtivos = (db, inscricaoId) => all(db, 'SELECT id,tipo,referencia,nome,mime,tamanho,sha256,criado_em FROM f3_anexo WHERE inscricao_id=? AND removido_em IS NULL ORDER BY criado_em, id', inscricaoId);

// Prazo de inscrição: a entidade cria, edita e envia até o prazo. Inscrição DEVOLVIDA (pendência) pode ser ajustada e reenviada
// mesmo depois do prazo, porque a devolução foi da organização. A organização analisa a qualquer momento.
function exigirPrazoAberto(config, agora) {
  if (agora > Date.parse(config.prazos.inscricao)) fail(409, 'Prazo de inscrição encerrado', { code: CODIGO_PRAZO });
}
function exigirEditavel(r, config, agora) {
  if (r.situacao === 'pendencia') return;
  if (r.situacao !== 'rascunho') fail(409, r.situacao === 'aprovada' ? 'Inscrição aprovada não pode ser alterada' : 'Inscrição em análise: aguarde a organização', { code: 'W9_FASE3_SITUACAO' });
  exigirPrazoAberto(config, agora);
}

// Mapa documento normalizado -> outras inscrições ENVIADAS da mesma categoria (rascunho de terceiros não conta).
// Usa a lista vigente de cada grupo (com as substituições aprovadas da 3D aplicadas).
export function mapaConflitos(db, r) {
  const mapa = new Map();
  const outras = all(db, `SELECT i.id,i.dados,e.nome entidade FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE i.evento_id=? AND i.categoria=? AND i.id<>? AND i.situacao IN ('em_analise','pendencia','aprovada')`, r.evento_id, r.categoria, r.id);
  for (const o of outras) for (const d of dancarinosVigentes(db, o)) {
    const k = normalizarDocumento(d.documento); if (!k) continue;
    const lista = mapa.get(k) ?? []; lista.push({ entidade: o.entidade, inscricao_id: o.id }); mapa.set(k, lista);
  }
  return mapa;
}

// Reauditoria P2-GERAL-08: a autorização de menor guarda a chave de IDENTIDADE do dançarino (chaveIdentidade). Na tela,
// `referencia` mostra só o documento e `identidade_atual` diz se o anexo é da pessoa que está hoje na lista; anexo de dados
// anteriores continua guardado (imutável) mas não vale na conferência.
// Reauditoria 3, P3-GERAL-16: na inscrição APROVADA a conferência "vigente" usa a COMPOSIÇÃO ATUAL do grupo (lista da
// inscrição com as substituições aprovadas aplicadas, dadosVigentes) e as autorizações de menor dos substitutos (anexadas
// ao pedido de substituição aprovado). A conferência da inscrição original é a gravada na aprovação
// (conferencia_aprovacao). `base_conferencia` diz qual composição foi usada. `dados` continua sendo a inscrição original.
const autorizacoesDosSubstitutos = (db, r) => all(db, `SELECT s.entra FROM f3_substituicao s WHERE s.inscricao_id=? AND s.situacao='aprovada'
  AND EXISTS(SELECT 1 FROM f3_substituicao_anexo x WHERE x.substituicao_id=s.id AND x.tipo='autorizacao_menor')`, r.id).map(s => chaveIdentidade(JSON.parse(s.entra)));

// Auditoria da23173 (04, P2): a taxa devida segue a tabela vigente até a aprovação. Depois dela vale a tabela com que a
// inscrição foi aprovada (a aprovação é imutável e guarda config_versao): mudar a taxa não cobra de novo quem já foi aprovado.
const ultimaAprovacao = (db, r) => get(db, "SELECT detalhe,em FROM f3_historico WHERE inscricao_id=? AND acao='aprovada' ORDER BY rowid DESC LIMIT 1", r.id);
function taxaDevida(db, r, config, dados) {
  const versao = r.situacao === 'aprovada' ? JSON.parse(ultimaAprovacao(db, r)?.detalhe ?? '{}').config_versao : null;
  return calcularTaxa((versao ? configDaVersao(db, r.evento_id, versao)?.config : config)?.taxas, dados);
}
// Valor pago = o gravado na última confirmação (f3_historico, append-only). Confirmação anterior a esta regra não tem o
// valor: ele é refeito com o que valia naquele instante, também append-only (nº de dançarinos do último rascunho salvo
// antes dela e a versão da configuração vigente na hora).
function valorConfirmado(db, r) {
  if (r.pagamento !== 'confirmado') return null;
  let dancarinos = 0, ultima = null;
  for (const h of all(db, "SELECT acao,detalhe,em FROM f3_historico WHERE inscricao_id=? AND acao IN ('dados_salvos','pagamento') ORDER BY rowid", r.id)) {
    const d = JSON.parse(h.detalhe);
    if (h.acao === 'dados_salvos') dancarinos = d.dancarinos; else ultima = { valor: d.valor, dancarinos, em: h.em };
  }
  if (!ultima) return null;
  if (Number.isInteger(ultima.valor)) return { valor: ultima.valor, em: ultima.em, reconstruido: false };
  const taxas = configEm(db, r.evento_id, ultima.em)?.config.taxas;
  return { valor: calcularTaxa(taxas, { dancarinos: Array(ultima.dancarinos).fill(null) }).total, em: ultima.em, reconstruido: true };
}

function avaliar(db, r, config, { revelarConflitos }) {
  const dados = JSON.parse(r.dados), composicaoVigente = r.situacao === 'aprovada';
  const conferidos = composicaoVigente ? dadosVigentes(db, r) : dados, chaves = new Set(conferidos.dancarinos.map(chaveIdentidade).filter(Boolean));
  const anexos = anexosAtivos(db, r.id).map(a => a.tipo === 'autorizacao_menor' ? { ...a, chave: a.referencia, referencia: documentoDaChave(a.referencia), identidade_atual: chaves.has(a.referencia) } : a);
  const regra = config?.modalidades.find(m => m.id === r.modalidade && m.categorias.includes(r.categoria));
  const autorizacoes = new Set(anexos.filter(a => a.tipo === 'autorizacao_menor').map(a => a.chave));
  if (composicaoVigente) for (const k of autorizacoesDosSubstitutos(db, r)) autorizacoes.add(k);
  const taxa = taxaDevida(db, r, config, dados), confirmado = valorConfirmado(db, r);
  const quitacao = { ...calcularQuitacao(r.pagamento, taxa.total, confirmado?.valor), confirmado_em: confirmado?.em ?? null, reconstruido: confirmado?.reconstruido ?? false };
  const c = conferir(conferidos, regra, { dataReferenciaIdade: config?.dataReferenciaIdade ?? null, autorizacoes, conflitos: mapaConflitos(db, r), pagamento: r.pagamento, quitacao, revelarConflitos });
  c.base_conferencia = composicaoVigente ? 'composicao_vigente' : 'inscricao';
  if (!regra) {
    c.itens.unshift({ id: 'modalidade', rotulo: 'Modalidade e categoria abertas pela organização', estado: 'bloqueio', detalhe: 'Fora da configuração vigente' });
    c.bloqueios++; c.podeEnviar = false; c.podeAprovar = false;
  }
  return { dados, anexos: anexos.map(({ chave, ...a }) => a), conferencia: c, taxa, quitacao };
}

// Auditoria geral P3-GERAL-13: a conferência gravada NO MOMENTO da aprovação (itens e estados, sem revelar onde estão os
// conflitos) fica no histórico append-only. Para inscrição aprovada a API devolve as duas, separadas:
// `conferencia_aprovacao` (histórica, a que valeu para aprovar) e `conferencia` (pelas regras e dados vigentes hoje).
// Divergência entre elas é só informativa: a aprovação não é reaberta nem desfeita (política documentada).
const resumoConferencia = c => ({ itens: c.itens.map(({ id, rotulo, estado, detalhe }) => ({ id, rotulo, estado, detalhe: detalhe ?? null })),
  bloqueios: c.bloqueios, pendencias: c.pendencias, podeAprovar: c.podeAprovar });
function conferenciaDaAprovacao(db, r, atual) {
  const h = ultimaAprovacao(db, r);
  if (!h) return {};
  const d = JSON.parse(h.detalhe), registrada = !!d.conferencia;
  const estados = c => Object.fromEntries(c.itens.map(x => [x.id, x.estado]));
  const antes = registrada ? estados(d.conferencia) : null, agora = estados(atual);
  const mudaram = registrada ? [...new Set([...Object.keys(antes), ...Object.keys(agora)])].filter(k => antes[k] !== agora[k]) : null;
  return { conferencia_aprovacao: { em: h.em, config_versao: d.config_versao ?? null, data_referencia_idade: d.data_referencia_idade ?? null, registrada,
    itens: registrada ? d.conferencia.itens : null, podeAprovar: registrada ? d.conferencia.podeAprovar : null },
    conferencia_mudou_desde_aprovacao: mudaram };
}

function apresentar(db, r, config, perfil) {
  const e = get(db, 'SELECT nome,cidade,regiao,estado FROM f3_entidade WHERE id=?', r.entidade_id);
  const { dados, anexos, conferencia, taxa, quitacao } = avaliar(db, r, config, { revelarConflitos: perfil === 'coordenador' });
  return { id: r.id, entidade: { id: r.entidade_id, ...e }, modalidade: r.modalidade, modalidadeNome: MODALIDADES[r.modalidade]?.nome ?? r.modalidade, categoria: r.categoria,
    situacao: r.situacao, pagamento: r.pagamento, versao: r.versao, mensagem: r.mensagem, criado_em: r.criado_em, atualizado_em: r.atualizado_em,
    enviado_em: r.enviado_em, aprovado_em: r.aprovado_em, dados, anexos, conferencia, taxa, quitacao,
    ...(r.situacao === 'aprovada' ? conferenciaDaAprovacao(db, r, conferencia) : {}) };
}

export function portal(db, u, agora = Date.now()) {
  somenteEntidade(u);
  const e = entidadeDe(db, u), cfg = configVigente(db, u.evento_id);
  const ev = get(db, 'SELECT nome,promotora,cidade,regiao,estado FROM evento WHERE id=?', u.evento_id);
  const inscricoes = all(db, 'SELECT * FROM f3_inscricao WHERE entidade_id=? AND evento_id=? ORDER BY criado_em, id', e.id, u.evento_id).map(r => apresentar(db, r, cfg?.config, u.perfil));
  return { evento: { id: u.evento_id, ...ev }, entidade: { id: e.id, nome: e.nome, cidade: e.cidade, regiao: e.regiao, estado: e.estado },
    config: cfg ? { versao: cfg.versao, prazos: cfg.config.prazos, dataReferenciaIdade: cfg.config.dataReferenciaIdade, taxas: cfg.config.taxas,
      modalidades: cfg.config.modalidades.map(m => ({ ...m, nome: MODALIDADES[m.id].nome })) } : null,
    prazoAberto: cfg ? agora <= Date.parse(cfg.config.prazos.inscricao) : false, agora: new Date(agora).toISOString(), inscricoes };
}

export function criarInscricao(db, u, b, agora = Date.now()) {
  somenteEntidade(u);
  const e = entidadeDe(db, u), { config } = exigirConfig(db, u.evento_id);
  ensure(chavesExatas(b, ['modalidade', 'categoria']), 400, 'Informe modalidade e categoria');
  ensure(config.modalidades.some(m => m.id === b.modalidade && m.categorias.includes(b.categoria)), 400, 'Modalidade ou categoria não aberta neste evento');
  exigirPrazoAberto(config, agora);
  if (get(db, 'SELECT 1 FROM f3_inscricao WHERE evento_id=? AND entidade_id=? AND modalidade=? AND categoria=?', u.evento_id, e.id, b.modalidade, b.categoria)) fail(409, 'A entidade já tem inscrição nesta modalidade e categoria');
  const novo = id(), t = now();
  db.prepare('INSERT INTO f3_inscricao(id,evento_id,entidade_id,modalidade,categoria,situacao,pagamento,versao,dados,mensagem,criado_em,atualizado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, e.id, b.modalidade, b.categoria, 'rascunho', 'pendente', 1, JSON.stringify(DADOS_VAZIOS), null, t, t);
  historico(db, u, novo, 'criada', { modalidade: b.modalidade, categoria: b.categoria });
  return apresentar(db, linha(db, u, novo), config, u.perfil);
}

export function salvarDados(db, u, inscricaoId, b, agora = Date.now()) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['dados', 'versao']), 400, 'Informe dados e versao');
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(r, b.versao); exigirEditavel(r, config, agora);
  const dados = canonizarDados(b.dados), json = JSON.stringify(dados);
  db.prepare('UPDATE f3_inscricao SET dados=?, versao=versao+1, atualizado_em=? WHERE id=?').run(json, now(), r.id);
  historico(db, u, r.id, 'dados_salvos', { hash: digest(json), dancarinos: dados.dancarinos.length, musicos: dados.musicos.length });
  registrarTrocasDeIdentidade(db, u, r, JSON.parse(r.dados).dancarinos, dados.dancarinos);
  return apresentar(db, linha(db, u, r.id), config, u.perfil);
}

// Reauditoria P2-GERAL-08: mesmo documento com nome ou nascimento diferente = outra identidade. Nada é apagado nem
// reescrito (cartões e autorizações anteriores ficam guardados com a chave antiga e deixam de valer sozinhos, porque a
// conferência e a tela de documentos procuram a chave nova); aqui só se registra no histórico o que deixou de valer.
function registrarTrocasDeIdentidade(db, u, r, antes, depois) {
  const novos = new Map(depois.map(d => [normalizarDocumento(d.documento), d]));
  for (const a of antes) {
    const doc = normalizarDocumento(a.documento), d = doc && novos.get(doc);
    if (!d || chaveIdentidade(a) === chaveIdentidade(d)) continue;
    const chave = chaveIdentidade(a);
    const campos = [chaveIdentidade({ ...a, nome: d.nome }) !== chave ? 'nome' : null, chaveIdentidade({ ...a, nascimento: d.nascimento }) !== chave ? 'nascimento' : null].filter(Boolean);
    const cartoes = all(db, 'SELECT tipo, situacao, documento_id FROM f3_documento_situacao WHERE inscricao_id=? AND referencia=?', r.id, chave);
    const autorizacoes = get(db, "SELECT COUNT(*) n FROM f3_anexo WHERE inscricao_id=? AND tipo='autorizacao_menor' AND referencia=? AND removido_em IS NULL", r.id, chave).n;
    historico(db, u, r.id, 'identidade_alterada', { documento: doc, campos, chave_anterior: chave, chave_nova: chaveIdentidade(d), cartoes_anteriores: cartoes, autorizacoes_anteriores: autorizacoes });
  }
}

export function enviarInscricao(db, u, inscricaoId, b, agora = Date.now()) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['versao']), 400, 'Informe a versao');
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(r, b.versao); exigirEditavel(r, config, agora);
  const { conferencia } = avaliar(db, r, config, { revelarConflitos: false });
  if (!conferencia.podeEnviar) fail(422, 'Corrija os itens bloqueantes da conferência antes de enviar', { code: 'W9_FASE3_CONFERENCIA', conferencia });
  const t = now();
  db.prepare("UPDATE f3_inscricao SET situacao='em_analise', versao=versao+1, enviado_em=?, atualizado_em=? WHERE id=?").run(t, t, r.id);
  historico(db, u, r.id, r.situacao === 'pendencia' ? 'reenviada' : 'enviada', { hash: digest(r.dados), pendencias: conferencia.pendencias });
  return apresentar(db, linha(db, u, r.id), config, u.perfil);
}

// ---------------------------------------------------------------- anexos (autorização de menor, comprovante de pagamento)

const ASSINATURAS = { 'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d], 'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/jpeg': [0xff, 0xd8, 0xff] };
export function decodificarArquivo(mime, base64) {
  ensure(ASSINATURAS[mime], 415, 'Formato aceito: PDF, JPG ou PNG');
  ensure(typeof base64 === 'string' && base64.length > 0 && base64.length <= Math.ceil(TAMANHO_MAX_ANEXO / 3) * 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64) && base64.length % 4 === 0, 413, 'Arquivo vazio, inválido ou maior que 1 MB');
  const buf = Buffer.from(base64, 'base64');
  ensure(buf.length > 0 && buf.length <= TAMANHO_MAX_ANEXO, 413, 'Arquivo maior que 1 MB');
  ensure(ASSINATURAS[mime].every((x, i) => buf[i] === x), 415, 'O conteúdo do arquivo não corresponde ao formato informado');
  // Reauditoria P2-GERAL-10: além do prefixo, a estrutura inteira do arquivo (src/arquivo.js).
  const motivo = validarArquivo(mime, buf);
  if (motivo) fail(415, 'Arquivo recusado: ' + motivo, { code: CODIGO_ARQUIVO_INVALIDO });
  return buf;
}

function exigirAnexavel(r, config, agora) {
  if (r.situacao === 'aprovada') fail(409, 'Inscrição aprovada não pode ser alterada', { code: 'W9_FASE3_SITUACAO' });
  if (r.situacao === 'rascunho') exigirPrazoAberto(config, agora);
}

export function anexar(db, u, inscricaoId, b, agora = Date.now()) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['tipo', 'referencia', 'nome', 'mime', 'conteudo', 'versao']), 400, 'Informe tipo, referencia, nome, mime, conteudo e versao');
  ensure(['autorizacao_menor', 'comprovante_pagamento'].includes(b.tipo), 400, 'Tipo de anexo inválido');
  ensure(texto(b.nome, 120) && !/[\\/\u0000-\u001f]/.test(b.nome), 400, 'Nome de arquivo inválido');
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(r, b.versao); exigirAnexavel(r, config, agora);
  let referencia = null;
  if (b.tipo === 'autorizacao_menor') {
    const doc = normalizarDocumento(b.referencia), d = doc && JSON.parse(r.dados).dancarinos.find(x => normalizarDocumento(x.documento) === doc);
    ensure(d, 400, 'A autorização precisa indicar o documento de um dançarino desta inscrição');
    referencia = chaveIdentidade(d);
  } else ensure(b.referencia === null, 400, 'Comprovante não leva referência');
  const buf = decodificarArquivo(b.mime, b.conteudo), novo = id(), hash = digest(buf);
  db.prepare('INSERT INTO f3_anexo(id,evento_id,inscricao_id,tipo,referencia,nome,mime,tamanho,sha256,conteudo,usuario_id,criado_em) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(novo, u.evento_id, r.id, b.tipo, referencia, b.nome.trim(), b.mime, buf.length, hash, buf, u.id, now());
  const pagamento = b.tipo === 'comprovante_pagamento' && r.pagamento === 'pendente' ? 'comprovante_enviado' : r.pagamento;
  db.prepare('UPDATE f3_inscricao SET pagamento=?, versao=versao+1, atualizado_em=? WHERE id=?').run(pagamento, now(), r.id);
  historico(db, u, r.id, 'anexo_incluido', { anexo_id: novo, tipo: b.tipo, referencia, sha256: hash, tamanho: buf.length });
  return apresentar(db, linha(db, u, r.id), config, u.perfil);
}

export function removerAnexo(db, u, inscricaoId, anexoId, b, agora = Date.now()) {
  somenteEntidade(u);
  ensure(chavesExatas(b, ['versao']), 400, 'Informe a versao');
  const r = linha(db, u, inscricaoId), { config } = exigirConfig(db, u.evento_id);
  exigirVersao(r, b.versao); exigirAnexavel(r, config, agora);
  const a = get(db, 'SELECT * FROM f3_anexo WHERE id=? AND inscricao_id=? AND removido_em IS NULL', anexoId, r.id) ?? fail(404, 'Anexo não encontrado');
  db.prepare('UPDATE f3_anexo SET removido_em=?, removido_por=? WHERE id=?').run(now(), u.id, a.id);
  const restantes = get(db, "SELECT COUNT(*) n FROM f3_anexo WHERE inscricao_id=? AND tipo='comprovante_pagamento' AND removido_em IS NULL", r.id).n;
  const pagamento = a.tipo === 'comprovante_pagamento' && r.pagamento === 'comprovante_enviado' && !restantes ? 'pendente' : r.pagamento;
  db.prepare('UPDATE f3_inscricao SET pagamento=?, versao=versao+1, atualizado_em=? WHERE id=?').run(pagamento, now(), r.id);
  historico(db, u, r.id, 'anexo_removido', { anexo_id: a.id, tipo: a.tipo, sha256: a.sha256 });
  return apresentar(db, linha(db, u, r.id), config, u.perfil);
}

// Download: a entidade dona da inscrição ou a organização. Anexo removido continua disponível só para a organização (auditoria).
export function baixarAnexo(db, u, anexoId) {
  const a = get(db, 'SELECT * FROM f3_anexo WHERE id=? AND evento_id=?', anexoId, u.evento_id) ?? fail(404, 'Anexo não encontrado');
  linha(db, u, a.inscricao_id);
  if (a.removido_em && u.perfil !== 'coordenador') fail(404, 'Anexo não encontrado');
  if (digest(Buffer.from(a.conteudo)) !== a.sha256) fail(409, 'Anexo adulterado', { code: 'W9_FASE3_ANEXO_INVALIDO' });
  return { nome: a.nome, mime: a.mime, conteudo: Buffer.from(a.conteudo) };
}

// ---------------------------------------------------------------- organização: análise, devolução, aprovação, pagamento

export function detalhe(db, u, inscricaoId) {
  const r = linha(db, u, inscricaoId);
  return apresentar(db, r, configVigente(db, u.evento_id)?.config, u.perfil);
}

export function devolver(db, u, inscricaoId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['mensagem', 'versao']), 400, 'Informe mensagem e versao');
  ensure(texto(b.mensagem, 2000, 5), 400, 'Escreva a mensagem à entidade (5 a 2000 caracteres)');
  const r = linha(db, u, inscricaoId); exigirVersao(r, b.versao);
  if (r.situacao !== 'em_analise') fail(409, 'Só inscrição em análise pode ser devolvida', { code: 'W9_FASE3_SITUACAO' });
  db.prepare("UPDATE f3_inscricao SET situacao='pendencia', mensagem=?, versao=versao+1, atualizado_em=? WHERE id=?").run(b.mensagem.trim(), now(), r.id);
  historico(db, u, r.id, 'devolvida', { mensagem: b.mensagem.trim() });
  return detalhe(db, u, r.id);
}

export function aprovar(db, u, inscricaoId, b) {
  coordenacao(u);
  ensure(chavesExatas(b, ['versao']), 400, 'Informe a versao');
  const r = linha(db, u, inscricaoId); exigirVersao(r, b.versao);
  if (r.situacao !== 'em_analise') fail(409, 'Só inscrição em análise pode ser aprovada', { code: 'W9_FASE3_SITUACAO' });
  // Auditoria geral P2-GERAL-03: a ordem publicada é imutável; aprovar depois dela deixaria o grupo sem posição nem horário.
  // Inclusão excepcional exigiria procedimento autorizado e auditável (não existe; depende de decisão do Will).
  if (get(db, "SELECT 1 FROM f3_ordem WHERE evento_id=? AND modalidade=? AND categoria=? AND situacao='publicada'", r.evento_id, r.modalidade, r.categoria))
    fail(409, 'A ordem de apresentação desta modalidade e categoria já foi publicada: a inscrição não pode mais ser aprovada', { code: 'W9_FASE3_ORDEM_PUBLICADA' });
  const { config } = exigirConfig(db, u.evento_id);
  const { conferencia } = avaliar(db, r, config, { revelarConflitos: true });
  if (!conferencia.podeAprovar) fail(422, 'Há itens pendentes na conferência: devolva para ajuste ou aguarde', { code: 'W9_FASE3_CONFERENCIA', conferencia });
  const t = now();
  db.prepare("UPDATE f3_inscricao SET situacao='aprovada', mensagem=NULL, versao=versao+1, aprovado_em=?, atualizado_em=? WHERE id=?").run(t, t, r.id);
  // A conferência que valeu para aprovar fica gravada (sem o "onde" dos conflitos, que só a organização vê ao vivo).
  const registrada = avaliar(db, r, config, { revelarConflitos: false }).conferencia;
  historico(db, u, r.id, 'aprovada', { hash: digest(r.dados), config_versao: configVigente(db, u.evento_id).versao,
    data_referencia_idade: config?.dataReferenciaIdade ?? null, conferencia: resumoConferencia(registrada) });
  return detalhe(db, u, r.id);
}

// Confirmar grava QUANTO foi confirmado: a taxa devida naquele momento. `valor` (obrigatório) é o total que estava na tela
// de quem confirmou; se a taxa mudou nesse meio-tempo, recusa em vez de dar como pago um valor que a pessoa não viu.
// Confirmar de novo uma inscrição já paga registra a diferença (grupo que cresceu ou taxa que subiu).
export function definirPagamento(db, u, inscricaoId, b) {
  coordenacao(u);
  ensure(['pendente', 'confirmado', 'isento'].includes(b?.situacao), 400, 'Situação de pagamento inválida');
  const confirmar = b.situacao === 'confirmado';
  ensure(chavesExatas(b, confirmar ? ['situacao', 'valor', 'versao'] : ['situacao', 'versao']), 400, confirmar ? 'Informe o valor confirmado; recarregue a tela' : 'Informe situacao e versao');
  ensure(!confirmar || inteiro(b.valor, 0, Number.MAX_SAFE_INTEGER), 400, 'Valor em centavos, inteiro e não negativo');
  const r = linha(db, u, inscricaoId); exigirVersao(r, b.versao);
  if (r.situacao === 'aprovada') fail(409, 'Inscrição aprovada não pode ser alterada', { code: 'W9_FASE3_SITUACAO' });
  let registro = {};
  if (confirmar) {
    const { versao, config } = exigirConfig(db, u.evento_id), taxa = calcularTaxa(config.taxas, JSON.parse(r.dados));
    if (b.valor !== taxa.total) fail(409, 'A taxa mudou desde a sua leitura; recarregue e confira o valor', { code: CODIGO_CONFLITO, versao: r.versao });
    registro = { valor: taxa.total, valor_anterior: valorConfirmado(db, r)?.valor ?? 0, taxa, config_versao: versao };
  }
  const comprovante = get(db, "SELECT COUNT(*) n FROM f3_anexo WHERE inscricao_id=? AND tipo='comprovante_pagamento' AND removido_em IS NULL", r.id).n;
  const situacao = b.situacao === 'pendente' && comprovante ? 'comprovante_enviado' : b.situacao;
  db.prepare('UPDATE f3_inscricao SET pagamento=?, versao=versao+1, atualizado_em=? WHERE id=?').run(situacao, now(), r.id);
  historico(db, u, r.id, 'pagamento', { antes: r.pagamento, depois: situacao, ...registro });
  return detalhe(db, u, r.id);
}

export function gestao(db, u, agora = Date.now()) {
  coordenacao(u);
  const cfg = configVigente(db, u.evento_id);
  const ev = get(db, 'SELECT nome,promotora,cidade,regiao,estado FROM evento WHERE id=?', u.evento_id);
  const lista = all(db, `SELECT i.* FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.evento_id=? ORDER BY e.nome, i.modalidade, i.categoria`, u.evento_id)
    .map(r => {
      const a = apresentar(db, r, cfg?.config, u.perfil);
      const faltam = a.conferencia.itens.find(x => x.id === 'autorizacao_menor')?.faltando.length ?? 0;
      return { id: a.id, entidade: a.entidade, modalidade: a.modalidade, modalidadeNome: a.modalidadeNome, categoria: a.categoria, situacao: a.situacao,
        pagamento: a.pagamento, versao: a.versao, dancarinos: a.dados.dancarinos.length, documentosFaltando: faltam,
        bloqueios: a.conferencia.bloqueios, pendencias: a.conferencia.pendencias, taxa: a.taxa.total, pago: a.quitacao.pago, falta: a.quitacao.falta, reconstruido: a.quitacao.reconstruido, atualizado_em: a.atualizado_em };
    });
  const enviadas = lista.filter(x => SITUACOES_ENVIADAS.includes(x.situacao));
  const numeros = {
    inscritas: enviadas.length, aprovadas: lista.filter(x => x.situacao === 'aprovada').length,
    comPendencia: enviadas.filter(x => x.situacao === 'pendencia' || (x.situacao === 'em_analise' && x.pendencias > 0)).length,
    rascunhos: lista.filter(x => x.situacao === 'rascunho').length,
    valorPago: enviadas.reduce((s, x) => s + x.pago, 0),
    valorTotal: enviadas.filter(x => x.pagamento !== 'isento').reduce((s, x) => s + x.taxa, 0),
  };
  return { evento: { id: u.evento_id, ...ev }, config: cfg, agora: new Date(agora).toISOString(), numeros, inscricoes: lista };
}

export function historicoInscricao(db, u, inscricaoId) {
  const r = linha(db, u, inscricaoId);
  return all(db, `SELECT h.acao,h.perfil,h.detalhe,h.em,us.nome usuario FROM f3_historico h JOIN usuario us ON us.id=h.usuario_id
    WHERE h.inscricao_id=? ORDER BY h.rowid`, r.id).map(h => ({ ...h, detalhe: JSON.parse(h.detalhe) }));
}

// Contrato para a etapa 3B (ordem de apresentação): somente inscrições APROVADAS entram no sorteio.
export function inscricoesAprovadas(db, u) {
  coordenacao(u);
  return all(db, `SELECT i.id,i.modalidade,i.categoria,i.aprovado_em,e.id entidade_id,e.nome entidade,e.cidade,e.regiao,e.estado
    FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.evento_id=? AND i.situacao='aprovada' ORDER BY i.modalidade,i.categoria,e.nome`, u.evento_id);
}
