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
    if (m.id !== row.id || m.evento_id !== eventoId || m.grupo_id !== row.grupo_id) return { id: row.id, integro: false, grupo_id: row.grupo_id };
    return { ...m, hash: row.hash, criado_em: row.criado_em, integro: true };
  });
}

export function manifestoDoEvento(db, eventoId, apresentacaoId) {
  const m = manifestosDoEvento(db, eventoId).find(x => x.id === apresentacaoId);
  if (!m) fail(404, 'Apresentação indisponível');
  if (!m.integro) fail(409, 'Manifesto inválido');
  return m;
}

export const nomesUsuarios = (db, eventoId) => new Map(all(db, 'SELECT id,nome FROM usuario WHERE evento_id=?', eventoId).map(x => [x.id, x.nome]));
