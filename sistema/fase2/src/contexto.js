// Adaptador dos contratos públicos da fase 1. Somente importa funções exportadas;
// nenhum arquivo da fase 1 é alterado. Se a fase 1 mudar estes contratos, os testes
// de contrato em test/contrato-fase1.test.js devem falhar antes de qualquer outro.
import { digest } from '../../fase1/src/fase1-db.js';
import { chaveRegistro, verificarFicha } from '../../fase1/src/seguranca-registros.js';
import { vinculoSnapshotValido } from '../../fase1/src/assinatura-individual.js';
import { fail } from './erros.js';

export const QUESITOS_DANCA = ['correcao', 'interpretacao', 'harmonia', 'musica'];
export const QUESITOS_GRUPO = ['indumentaria', 'entrada', 'saida'];
export const QUESITOS = [...QUESITOS_DANCA, ...QUESITOS_GRUPO];
export const NOME_QUESITO = {
  correcao: 'Correção coreográfica', interpretacao: 'Interpretação artística', harmonia: 'Harmonia de conjunto',
  musica: 'Grupo musical', indumentaria: 'Indumentária', entrada: 'Coreografia de entrada', saida: 'Coreografia de saída',
};
// Espelho dos limites que fecharManifesto() (fase1/src/apuracao.js) aplica ao fechar a escala.
// A configuração do rodeio não pode prometer o que o manifesto recusaria.
export const LIMITES_AVALIADORES = {
  correcao: [1, 3], interpretacao: [1, 5], harmonia: [1, 3], musica: [1, 1],
  indumentaria: [1, 1], entrada: [0, 3], saida: [0, 3],
};
// Notas máximas por quesito, como em MAX de apuracao.js.
export const MAXIMO = { correcao: 3, interpretacao: 4, harmonia: 2, musica: 1, indumentaria: 10, entrada: 10, saida: 10 };

const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);

// Mesma regra de sessão do servidor da fase 1 (token Bearer de 64 hex, tabela sessao).
export function usuarioDaSessao(db, req) {
  const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) fail(401, 'Login necessário');
  const u = get(db, 'SELECT u.* FROM sessao s JOIN usuario u ON u.id=s.usuario_id WHERE s.token=? AND s.expira>?', digest(token), Date.now());
  if (!u) fail(401, 'Sessão inválida');
  return u;
}

// Verificação idêntica à `verify` interna do servidor da fase 1:
// verificarFicha + vínculo da assinatura individual. Nunca recalcula nota.
export function criarVerificador(db, secret) {
  const mac = chaveRegistro(secret);
  return (eventoId, escalaId) => {
    const s = get(db, 'SELECT * FROM escala WHERE id=? AND evento_id=?', escalaId, eventoId);
    if (!s) return { estado: 'inexistente' };
    const p = get(db, 'SELECT * FROM planilha WHERE escala_id=?', escalaId);
    const r = get(db, 'SELECT * FROM registro_enviado WHERE escala_id=?', escalaId);
    const v = verificarFicha(s, p, r, mac);
    if (v.estado === 'verificado' && !vinculoSnapshotValido(db, v.snapshot)) return { estado: 'invalido' };
    if (v.estado === 'nao_enviada') return { estado: p ? 'rascunho' : 'nao_iniciada' };
    return v;
  };
}

// Manifestos fechados do evento, com hash conferido. Manifesto adulterado é reportado, não usado.
export function manifestosDoEvento(db, eventoId) {
  return all(db, 'SELECT * FROM apresentacao_manifesto WHERE evento_id=? ORDER BY etapa, categoria, criado_em, id', eventoId).map(row => {
    if (digest(row.manifesto) !== row.hash) return { id: row.id, integro: false, grupo_id: row.grupo_id };
    const m = JSON.parse(row.manifesto);
    if (m.esquema !== 1 || m.id !== row.id || m.evento_id !== eventoId || m.grupo_id !== row.grupo_id || m.grupo_origem_id !== row.grupo_origem_id || m.etapa !== row.etapa || m.categoria !== row.categoria) return { id: row.id, integro: false, grupo_id: row.grupo_id };
    return { ...m, hash: row.hash, criado_em: row.criado_em, integro: true };
  });
}

export function manifestoDoEvento(db, eventoId, apresentacaoId) {
  const m = manifestosDoEvento(db, eventoId).find(x => x.id === apresentacaoId);
  if (!m) fail(404, 'Apresentação indisponível');
  if (!m.integro) fail(409, 'Manifesto inválido');
  return m;
}

// Mesmas conferências que previa() (fase1/src/apuracao.js) aplica antes de usar uma ficha:
// o snapshot autenticado precisa pertencer exatamente a esta apresentação, a este manifesto e a esta
// posição da escala, com nota dentro dos limites. Não recalcula nada; só recusa o que a fase 1 recusaria.
const mil = (x, max) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max && Math.abs(x * 1000 - Math.round(x * 1000)) < 1e-8;
export function compatibilidadeFicha(m, s, snapshot) {
  const h = snapshot?.cabecalho, motivos = [];
  if (!h || typeof h !== 'object') return ['cabecalho ausente'];
  if (h.apresentacao_id !== m.id) motivos.push('apresentacao');
  if (h.manifesto_hash !== m.hash) motivos.push('manifesto_hash');
  if (h.grupo_id !== m.grupo_id) motivos.push('grupo');
  if (h.evento_id !== m.evento_id) motivos.push('evento');
  if (h.regulamento_id !== m.regulamento_id) motivos.push('regulamento');
  if (h.arredondamento !== m.arredondamento) motivos.push('arredondamento');
  if (h.quesito !== s.quesito) motivos.push('quesito');
  if (h.danca_id !== s.danca_id) motivos.push('danca');
  if (h.usuario_id !== s.usuario_id) motivos.push('avaliador');
  if (!mil(snapshot.nota, MAXIMO[s.quesito])) motivos.push('nota_fora_do_limite');
  if (s.quesito === 'indumentaria' && !mil(snapshot.dados?.descontoIND, 2)) motivos.push('desconto_ind');
  return motivos;
}

export const nomesUsuarios = (db, eventoId) => new Map(all(db, 'SELECT id,nome FROM usuario WHERE evento_id=?', eventoId).map(x => [x.id, x.nome]));
