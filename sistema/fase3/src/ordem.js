// Etapa 3B: ordem de apresentação (tela 19 e o quadro "Ordem de apresentação" da tela 11).
// Uma ordem por modalidade e categoria, só com inscrições APROVADAS (3A).
//  - Rodeios (modo 'sorteio'): cerimônia ao vivo, sorteia posição a posição com semente comprometida, desfazer o último
//    com motivo e a regra configurável da mesma região em sequência. Pedidos de horário e grupos fixos não são regra:
//    são combinados antes e a coordenação ajusta com "trocar posições" (motivo na ata).
//  - ENART (modo 'importada'): o MTG sorteia; a coordenação cola ou digita a ordem oficial e o resto segue igual.
// Publicar trava a ordem (gatilhos no banco), grava o retrato com hash e revela a semente. A entidade vê a própria posição.
// Reauditoria P2-GERAL-09 (rodada 3, decisão do Will em 13/12): desfazer, trocar e reiniciar exigem DUPLA AUTORIZAÇÃO:
// o coordenador logado e um SEGUNDO coordenador do mesmo evento (login e PIN conferidos no servidor), com justificativa.
// Sem limite fixo de reinícios. Sortear e publicar seguem com o coordenador logado; ordem publicada continua travada;
// a importação da ordem do MTG não muda. O retrato publicado leva a sequência completa da cerimônia (todos os sorteios,
// inclusive os descartados, com candidatos e índice), então a cerimônia inteira pode ser refeita a partir da semente.
import { randomBytes } from 'node:crypto';
import { id, now, digest, passwordMatches } from '../../fase1/src/fase1-db.js';
import { MODALIDADES } from '../../fase2/src/rodeio.js';
import { fail, ensure } from './erros.js';
import { coordenacao, configVigente } from './inscricao.js';
import { instanteValido } from './conferencia.js';
import { sha256, compromissoCurto, horarioPrevisto, validarRegras, proximaPosicao, refazerRegiao, lerOrdemImportada, REGRAS_PADRAO } from './sorteio.js';

export const CODIGO_PARTICIPANTES = 'W9_FASE3_PARTICIPANTES_MUDARAM';
const CODIGO_CONFLITO = 'W9_FASE3_CONFLITO';
const get = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const motivoValido = m => typeof m === 'string' && m.trim().length >= 3 && m.length <= 500;
const novaSemente = () => randomBytes(16).toString('hex');

// Reauditoria P2-GERAL-09 (parte técnica): contador de tentativas visível. Rodada = 1 + reinícios; desfeitos e trocas
// contam à parte. Vai na tela, no telão, na ata e no retrato publicado (dentro do resumo SHA-256).
function tentativas(db, ordemId) {
  const n = acao => Number(get(db, 'SELECT count(*) n FROM f3_ordem_registro WHERE ordem_id=? AND acao=?', ordemId, acao).n);
  const reinicios = n('reiniciar');
  return { rodada: 1 + reinicios, reinicios, desfeitos: n('desfazer'), trocas: n('trocar') };
}
// Todas as rodadas para o retrato publicado: cada reinício, desfazer e troca, com quando, quem, o segundo responsável e o motivo.
function rodadas(db, ordemId) {
  return all(db, "SELECT acao, detalhe, em, usuario_id FROM f3_ordem_registro WHERE ordem_id=? AND acao IN ('reiniciar','desfazer','trocar') ORDER BY rowid", ordemId)
    .map(r => { const d = JSON.parse(r.detalhe); return { acao: r.acao, em: r.em, usuario_id: r.usuario_id, segundo_usuario_id: d.segundo?.usuario_id ?? null, motivo: d.motivo ?? null,
      ...(r.acao === 'reiniciar' ? { sementeAnterior: d.sementeAnterior ?? null } : r.acao === 'desfazer' ? { posicao: d.posicao, inscricao_id: d.inscricao_id } : { a: d.a, b: d.b }) }; });
}

// Sequência completa da cerimônia para o retrato publicado: abertura (compromisso inicial, participantes com a região
// usada pela regra, regras), ajustes (regras, horários, presentes), cada sorteio (n, posição, candidatos, índice, regra,
// alerta), desfazer, troca e reinício, na ordem em que aconteceram. Sorteio que não ficou na ordem final sai com
// vigente=false. P3-GERAL-18: com isso e as sementes reveladas, reconstruirCerimonia (sorteio.js) refaz candidatos,
// índices e posições finais só a partir do retrato.
function cerimoniaCompleta(db, ordemId, finais) {
  const ficou = new Set(finais.map(p => p.sorteio_n).filter(n => n !== null && n !== undefined).map(Number));
  return all(db, "SELECT acao, detalhe, em, usuario_id FROM f3_ordem_registro WHERE ordem_id=? AND acao IN ('abrir','ajustar','sortear','desfazer','trocar','reiniciar') ORDER BY rowid", ordemId)
    .map(r => { const d = JSON.parse(r.detalhe); return { acao: r.acao, em: r.em, usuario_id: r.usuario_id, ...d, ...(r.acao === 'sortear' ? { vigente: ficou.has(Number(d.n)) } : {}) }; });
}

// ---------------------------------------------------------------- dupla autorização (P2-GERAL-09)
export const ACOES_DUPLA = new Set(['desfazer', 'trocar', 'reiniciar']);
export const CODIGO_SEGUNDO = 'W9_FASE3_SEGUNDO_RESPONSAVEL';
const MAX_SEGUNDO = 5, JANELA_SEGUNDO_MS = 600000;
const chaveSegundo = (eventoId, login) => 'f3-segundo:' + digest(JSON.stringify([eventoId, login]));
// Passo 1, em transação PRÓPRIA (confirmada mesmo quando o PIN não confere): limita a 5 tentativas por login a cada
// 10 minutos na mesma tabela de tentativas da fase 1 (chave própria, prefixo f3-segundo:), confere perfil e PIN.
// Devolve { ok, status } sem lançar, para que a contagem de tentativas fique gravada.
export function conferirSegundo(db, u, s, agora) {
  coordenacao(u);
  if (!(s && typeof s === 'object' && typeof s.login === 'string' && typeof s.pin === 'string' && s.login.trim() && s.pin && s.login.length <= 100 && s.pin.length <= 100))
    fail(400, 'Desfazer, trocar e reiniciar exigem um segundo responsável: informe o login e o PIN de outro coordenador', { code: CODIGO_SEGUNDO });
  const login = s.login.trim();
  if (login === u.login) fail(400, 'O segundo responsável precisa ser outro coordenador, não você', { code: CODIGO_SEGUNDO });
  const chave = chaveSegundo(u.evento_id, login);
  db.prepare('DELETE FROM tentativa_login WHERE chave=? AND desde<=?').run(chave, agora - JANELA_SEGUNDO_MS);
  if ((get(db, 'SELECT quantidade FROM tentativa_login WHERE chave=?', chave)?.quantidade ?? 0) >= MAX_SEGUNDO) return { ok: false, status: 429 };
  db.prepare('INSERT INTO tentativa_login VALUES(?,?,1) ON CONFLICT(chave) DO UPDATE SET quantidade=tentativa_login.quantidade+1').run(chave, agora);
  const s2 = get(db, 'SELECT id, nome, hash, perfil FROM usuario WHERE evento_id=? AND login=?', u.evento_id, login);
  if (!s2 || s2.perfil !== 'coordenador' || s2.id === u.id || !passwordMatches(s.pin, s2.hash)) return { ok: false, status: 422 };
  db.prepare('DELETE FROM tentativa_login WHERE chave=?').run(chave);
  return { ok: true, id: s2.id, hash: s2.hash };
}
// P3-GERAL-17: a recusa da SEGUNDA credencial é regra de negócio (422), não perda de autorização da sessão de quem
// pediu: o cliente comum das telas (fase 2, não alterado) trata 401/403 como sessão perdida e faria o primeiro
// coordenador entrar de novo no meio da cerimônia. 401/403 continuam reservados à sessão do próprio usuário.
export const recusaSegundo = c => c.status === 429
  ? fail(429, 'Muitas tentativas do segundo responsável; aguarde 10 minutos', { code: CODIGO_SEGUNDO })
  : fail(422, 'Segundo responsável não confere (precisa ser outro coordenador deste evento, com o PIN correto)', { code: CODIGO_SEGUNDO });
// Passo 2, DENTRO da transação da ação: a conta conferida ainda existe, é coordenador do evento, é outra pessoa e o PIN
// não mudou entre os dois passos. Devolve o que vai para a ata.
function exigirSegundo(db, u, segundo) {
  if (!segundo?.ok || !segundo.id) fail(400, 'Desfazer, trocar e reiniciar exigem um segundo responsável', { code: CODIGO_SEGUNDO });
  const s2 = get(db, 'SELECT id, nome, hash, perfil FROM usuario WHERE id=? AND evento_id=?', segundo.id, u.evento_id);
  if (!(s2 && s2.perfil === 'coordenador' && s2.id !== u.id && s2.hash === segundo.hash)) fail(409, 'O segundo responsável mudou durante a conferência; tente de novo', { code: CODIGO_SEGUNDO });
  return { usuario_id: s2.id, nome: s2.nome };
}

// O que a regra da mesma região usa de cada participante (P3-GERAL-18): guardado na abertura e em cada reinício.
const dadosParaSorteio = part => part.map(p => ({ inscricao_id: p.inscricao_id, entidade_id: p.entidade_id, regiao: p.regiao }));

function registrar(db, u, ordemId, acao, detalhe = {}) {
  db.prepare('INSERT INTO f3_ordem_registro(ordem_id,evento_id,usuario_id,acao,detalhe,em) VALUES(?,?,?,?,?,?)')
    .run(ordemId, u.evento_id, u.id, acao, JSON.stringify(detalhe), now());
}

// Inscrições aprovadas da modalidade e categoria, com a entidade (nome, cidade, região, estado).
function aprovadas(db, eventoId, modalidade, categoria) {
  return all(db, `SELECT i.id inscricao_id, e.id entidade_id, e.nome entidade, e.cidade, e.regiao, e.estado
    FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id
    WHERE i.evento_id=? AND i.modalidade=? AND i.categoria=? AND i.situacao='aprovada' ORDER BY i.id`, eventoId, modalidade, categoria);
}
const linhaOrdem = (db, u, ordemId) => get(db, 'SELECT * FROM f3_ordem WHERE id=? AND evento_id=?', ordemId, u.evento_id) ?? fail(404, 'Ordem não encontrada');
const exigirVersao = (o, versao) => { if (o.versao !== versao) fail(409, 'A ordem mudou desde a sua leitura; recarregue', { code: CODIGO_CONFLITO, versao: o.versao }); };
const exigirAberta = o => { if (o.situacao !== 'aberta') fail(409, 'Ordem publicada: está travada', { code: 'W9_FASE3_ORDEM_PUBLICADA' }); };
const posicoes = (db, ordemId) => all(db, 'SELECT * FROM f3_ordem_posicao WHERE ordem_id=? ORDER BY posicao', ordemId);
const avancar = (db, o, campos = {}) => {
  const ks = Object.keys(campos);
  db.prepare(`UPDATE f3_ordem SET ${[...ks.map(k => k + '=?'), 'versao=?'].join(',')} WHERE id=?`).run(...ks.map(k => campos[k]), o.versao + 1, o.id);
};

// Participantes do retrato da abertura, com a entidade; recusa se o conjunto de aprovadas mudou desde então.
function participantesConferidos(db, o) {
  const retrato = JSON.parse(o.participantes), atuais = aprovadas(db, o.evento_id, o.modalidade, o.categoria);
  if (retrato.join() !== atuais.map(a => a.inscricao_id).join()) {
    fail(409, 'Houve nova inscrição aprovada nesta modalidade e categoria depois da abertura da ordem: reinicie a ordem', { code: CODIGO_PARTICIPANTES });
  }
  return atuais;
}

// O horário da ordem é uma previsão (estimativa) em minutos: o início não leva segundos (ou leva :00),
// para que a configuração gravada e a programação publicada mostrem o mesmo horário (P3-E19-07).
const SEGUNDOS_DO_INICIO = /T\d{2}:\d{2}:(\d{2})/;
export const inicioEmMinutos = v => (SEGUNDOS_DO_INICIO.exec(v)?.[1] ?? '00') === '00';

// legado: ajuste que repete exatamente o início, os tempos e as regras já gravados (só presentes mudam). Uma ordem gravada
// antes desta regra, com segundos no início, continua podendo registrar presentes (P3-E19-08); início novo ou alterado
// segue a precisão em minutos.
function validarTempo(b, { legado = false } = {}) {
  ensure(instanteValido(b.inicio, { fracao: false }), 400, 'Início: data e hora com fuso (ex.: 2027-01-08T19:00-03:00)');
  ensure(legado || inicioEmMinutos(b.inicio), 400, 'Início: o horário da ordem é uma previsão em minutos, sem segundos (ex.: 2027-01-08T19:00-03:00)');
  ensure(Number.isInteger(b.tempoMin) && b.tempoMin >= 1 && b.tempoMin <= 180, 400, 'Tempo de cada grupo: 1 a 180 minutos');
  ensure(Number.isInteger(b.trocaMin) && b.trocaMin >= 0 && b.trocaMin <= 120, 400, 'Troca de grupo: 0 a 120 minutos');
}

// ---------------------------------------------------------------- leitura

export function listarOrdens(db, u) {
  coordenacao(u);
  const cfg = configVigente(db, u.evento_id);
  const chaves = new Map();
  for (const m of cfg?.config.modalidades ?? []) for (const c of m.categorias) chaves.set(m.id + '|' + c, { modalidade: m.id, categoria: c });
  for (const r of all(db, "SELECT DISTINCT modalidade, categoria FROM f3_inscricao WHERE evento_id=? AND situacao='aprovada'", u.evento_id)) chaves.set(r.modalidade + '|' + r.categoria, r);
  for (const r of all(db, 'SELECT modalidade, categoria FROM f3_ordem WHERE evento_id=?', u.evento_id)) chaves.set(r.modalidade + '|' + r.categoria, r);
  const itens = [...chaves.values()].map(({ modalidade, categoria }) => {
    const o = get(db, 'SELECT id,modo,situacao,versao,publicado_em,participantes FROM f3_ordem WHERE evento_id=? AND modalidade=? AND categoria=?', u.evento_id, modalidade, categoria);
    const n = aprovadas(db, u.evento_id, modalidade, categoria).length;
    const colocadas = o ? get(db, 'SELECT count(*) n FROM f3_ordem_posicao WHERE ordem_id=?', o.id).n : 0;
    return { modalidade, modalidadeNome: MODALIDADES[modalidade]?.nome ?? modalidade, categoria, aprovadas: n,
      ordem: o ? { id: o.id, modo: o.modo, situacao: o.situacao, versao: o.versao, publicado_em: o.publicado_em, colocadas, total: JSON.parse(o.participantes).length } : null };
  });
  itens.sort((a, b) => (a.modalidade + a.categoria).localeCompare(b.modalidade + b.categoria));
  return { prazoSorteio: cfg?.config.prazos.sorteio ?? null, itens };
}

function apresentar(db, o, { comRegistro }) {
  const retrato = JSON.parse(o.participantes);
  const info = new Map(all(db, `SELECT i.id inscricao_id, e.id entidade_id, e.nome entidade, e.cidade, e.regiao, e.estado
    FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.id IN (${retrato.map(() => '?').join(',') || "''"})`, ...retrato).map(r => [r.inscricao_id, r]));
  const lista = posicoes(db, o.id).map(p => ({ posicao: p.posicao, inscricao_id: p.inscricao_id, ...info.get(p.inscricao_id), origem: p.origem, regra: p.regra, alerta: !!p.alerta,
    horario: horarioPrevisto(o.inicio, o.tempo_min, o.troca_min, p.posicao) }));
  const colocadas = new Set(lista.map(p => p.inscricao_id));
  const presentes = JSON.parse(o.presentes);
  const saida = {
    id: o.id, evento_id: o.evento_id, modalidade: o.modalidade, modalidadeNome: MODALIDADES[o.modalidade]?.nome ?? o.modalidade, categoria: o.categoria,
    modo: o.modo, situacao: o.situacao, versao: o.versao, inicio: o.inicio, tempoMin: o.tempo_min, trocaMin: o.troca_min,
    regras: JSON.parse(o.regras), presentes, compromisso: o.compromisso, compromissoCurto: compromissoCurto(o.compromisso),
    semente: o.situacao === 'publicada' ? o.semente : null, // revelada só na publicação
    total: retrato.length, posicoes: lista, aguardando: retrato.filter(i => !colocadas.has(i)).map(i => info.get(i)),
    participantes: retrato.map(i => info.get(i)), proximaHora: lista.length < retrato.length ? horarioPrevisto(o.inicio, o.tempo_min, o.troca_min, lista.length + 1) : null,
    criado_em: o.criado_em, publicado_em: o.publicado_em, hash_publicado: o.hash_publicado, tentativas: tentativas(db, o.id),
  };
  if (comRegistro) {
    saida.registro = all(db, `SELECT r.acao, r.detalhe, r.em, u.nome usuario FROM f3_ordem_registro r JOIN usuario u ON u.id=r.usuario_id
      WHERE r.ordem_id=? ORDER BY r.rowid`, o.id).map(r => ({ ...r, detalhe: JSON.parse(r.detalhe) }));
    saida.evento = get(db, 'SELECT nome,promotora,cidade,regiao,estado FROM evento WHERE id=?', o.evento_id);
  }
  return saida;
}

export function detalheOrdem(db, u, ordemId) {
  coordenacao(u);
  return apresentar(db, linhaOrdem(db, u, ordemId), { comRegistro: true });
}

// ---------------------------------------------------------------- abertura e ajustes

export function abrirOrdem(db, u, b) {
  coordenacao(u);
  ensure(b && typeof b === 'object', 400, 'Dados inválidos');
  ensure(MODALIDADES[b.modalidade] && typeof b.categoria === 'string', 400, 'Modalidade ou categoria inválida');
  ensure(['sorteio', 'importada'].includes(b.modo), 400, 'Modo: "sorteio" (rodeio) ou "importada" (ordem oficial do MTG)');
  validarTempo(b);
  if (get(db, 'SELECT 1 FROM f3_ordem WHERE evento_id=? AND modalidade=? AND categoria=?', u.evento_id, b.modalidade, b.categoria)) fail(409, 'Já existe ordem para esta modalidade e categoria', { code: CODIGO_CONFLITO });
  const part = aprovadas(db, u.evento_id, b.modalidade, b.categoria);
  ensure(part.length >= 1, 409, 'Nenhuma inscrição aprovada nesta modalidade e categoria');
  const ids = part.map(p => p.inscricao_id);
  const v = validarRegras(b.regras ?? REGRAS_PADRAO);
  ensure(!v.erro, 400, v.erro);
  const semente = b.modo === 'sorteio' ? novaSemente() : null;
  const o = { id: id(), compromisso: semente ? sha256(semente) : null };
  db.prepare(`INSERT INTO f3_ordem(id,evento_id,modalidade,categoria,modo,situacao,semente,compromisso,participantes,regras,inicio,tempo_min,troca_min,presentes,versao,criado_em,criado_por)
    VALUES(?,?,?,?,?,'aberta',?,?,?,?,?,?,?,'[]',1,?,?)`)
    .run(o.id, u.evento_id, b.modalidade, b.categoria, b.modo, semente, o.compromisso, JSON.stringify(ids), JSON.stringify(v.regras), b.inicio, b.tempoMin, b.trocaMin, now(), u.id);
  registrar(db, u, o.id, 'abrir', { modo: b.modo, compromisso: o.compromisso, participantes: ids, participantesDados: dadosParaSorteio(part), regras: v.regras, inicio: b.inicio, tempoMin: b.tempoMin, trocaMin: b.trocaMin });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// Início, tempos e regras mudam enquanto nenhuma posição foi sorteada (no modo importado, a qualquer momento antes de publicar).
// Representantes presentes mudam a qualquer momento antes de publicar.
export function ajustarOrdem(db, u, ordemId, b) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  const v = validarRegras(b?.regras); ensure(!v.erro, 400, v.erro);
  const soPresentes = b.inicio === o.inicio && b.tempoMin === o.tempo_min && b.trocaMin === o.troca_min && JSON.stringify(v.regras) === o.regras;
  if (!soPresentes && o.modo === 'sorteio' && posicoes(db, o.id).length) fail(409, 'O sorteio já começou: horário, tempos e regras não mudam (reinicie se for preciso)', { code: 'W9_FASE3_SORTEIO_INICIADO' });
  validarTempo(b, { legado: soPresentes });
  const retrato = JSON.parse(o.participantes);
  ensure(Array.isArray(b.presentes) && b.presentes.length <= retrato.length, 400, 'Representantes presentes: lista de entidades');
  const entidades = new Set(all(db, `SELECT entidade_id FROM f3_inscricao WHERE id IN (${retrato.map(() => '?').join(',')})`, ...retrato).map(r => r.entidade_id));
  ensure(b.presentes.every(e => entidades.has(e)) && new Set(b.presentes).size === b.presentes.length, 400, 'Representante presente fora da ordem ou repetido');
  const presentes = [...b.presentes].sort();
  avancar(db, o, { inicio: b.inicio, tempo_min: b.tempoMin, troca_min: b.trocaMin, regras: JSON.stringify(v.regras), presentes: JSON.stringify(presentes) });
  registrar(db, u, o.id, 'ajustar', { inicio: b.inicio, tempoMin: b.tempoMin, trocaMin: b.trocaMin, regras: v.regras, presentes });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// ---------------------------------------------------------------- cerimônia (modo sorteio)

export function sortearProximo(db, u, ordemId, b) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  ensure(o.modo === 'sorteio', 409, 'Ordem importada do MTG: o sistema não sorteia');
  const part = participantesConferidos(db, o), colocados = posicoes(db, o.id);
  ensure(colocados.length < part.length, 409, 'Todas as posições já foram sorteadas');
  const n = get(db, "SELECT count(*) n FROM f3_ordem_registro WHERE ordem_id=? AND acao='sortear'", o.id).n + 1;
  const r = proximaPosicao({ semente: o.semente, ordemId: o.id, n, participantes: part, colocados, regras: JSON.parse(o.regras) });
  db.prepare('INSERT INTO f3_ordem_posicao(ordem_id,posicao,inscricao_id,origem,sorteio_n,regra,alerta) VALUES(?,?,?,?,?,?,?)')
    .run(o.id, r.posicao, r.inscricao_id, r.origem, r.sorteio_n, r.regra, r.alerta ? 1 : 0);
  avancar(db, o);
  registrar(db, u, o.id, 'sortear', { n, posicao: r.posicao, inscricao_id: r.inscricao_id, origem: r.origem, candidatos: r.candidatos, indice: r.indice, regra: r.regra, alerta: r.alerta });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

export function desfazerUltimo(db, u, ordemId, b, segundo) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  ensure(o.modo === 'sorteio', 409, 'Ordem importada: importe de novo para corrigir');
  ensure(motivoValido(b.motivo), 400, 'Informe o motivo de desfazer (3 a 500 caracteres)');
  const s2 = exigirSegundo(db, u, segundo);
  const ultimo = posicoes(db, o.id).at(-1); ensure(ultimo, 409, 'Nada a desfazer');
  db.prepare('DELETE FROM f3_ordem_posicao WHERE ordem_id=? AND posicao=?').run(o.id, ultimo.posicao);
  avancar(db, o);
  registrar(db, u, o.id, 'desfazer', { posicao: ultimo.posicao, inscricao_id: ultimo.inscricao_id, sorteio_n: ultimo.sorteio_n, motivo: b.motivo.trim(), segundo: s2 });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// Troca duas posições já colocadas, por decisão da coordenação (o que não coube nas regras), com motivo na ata. O alerta de mesma
// região é refeito para as duas e para quem vem logo depois delas (auditoria da23173, 09).
export function trocarPosicoes(db, u, ordemId, b, segundo) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  ensure(motivoValido(b.motivo), 400, 'Informe o motivo da troca (3 a 500 caracteres)');
  const s2 = exigirSegundo(db, u, segundo);
  const lista = posicoes(db, o.id), pa = lista.find(p => p.posicao === b.a), pb = lista.find(p => p.posicao === b.b);
  ensure(pa && pb && b.a !== b.b, 400, 'Escolha duas posições já colocadas');
  const nota = (x, outra) => (x.regra === '—' ? '' : x.regra + '; ') + 'trocada com o nº ' + outra + ' pela coordenação';
  const trocadas = [{ ...pb, posicao: b.a, regra: nota(pb, b.b) }, { ...pa, posicao: b.b, regra: nota(pa, b.a) }];
  let mudam = trocadas.map(p => ({ ...p, alerta: false }));
  // A regra da mesma região é do sorteio; na ordem oficial do MTG o sistema não confere região.
  if (o.modo === 'sorteio') {
    const regiao = new Map(all(db, 'SELECT i.id, e.regiao FROM f3_inscricao i JOIN f3_entidade e ON e.id=i.entidade_id WHERE i.evento_id=?', o.evento_id).map(r => [r.id, r.regiao]));
    const nova = [...lista.filter(p => p !== pa && p !== pb), ...trocadas].map(p => ({ ...p, regiao: regiao.get(p.inscricao_id) }));
    mudam = refazerRegiao(nova, [b.a, b.b], JSON.parse(o.regras));
  }
  const del = db.prepare('DELETE FROM f3_ordem_posicao WHERE ordem_id=? AND posicao=?');
  const ins = db.prepare('INSERT INTO f3_ordem_posicao(ordem_id,posicao,inscricao_id,origem,sorteio_n,regra,alerta) VALUES(?,?,?,?,?,?,?)');
  for (const p of mudam) del.run(o.id, p.posicao);
  for (const p of mudam) ins.run(o.id, p.posicao, p.inscricao_id, p.origem, p.sorteio_n, p.regra.slice(0, 500), p.alerta ? 1 : 0);
  avancar(db, o);
  registrar(db, u, o.id, 'trocar', { a: b.a, b: b.b, motivo: b.motivo.trim(), segundo: s2 });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// Recomeça: apaga as posições, relê as aprovadas e, no sorteio, troca a semente (a antiga é revelada na ata).
export function reiniciarOrdem(db, u, ordemId, b, segundo) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  ensure(motivoValido(b.motivo), 400, 'Informe o motivo de reiniciar (3 a 500 caracteres)');
  const s2 = exigirSegundo(db, u, segundo);
  const part = aprovadas(db, o.evento_id, o.modalidade, o.categoria);
  ensure(part.length >= 1, 409, 'Nenhuma inscrição aprovada nesta modalidade e categoria');
  const ids = part.map(p => p.inscricao_id);
  db.prepare('DELETE FROM f3_ordem_posicao WHERE ordem_id=?').run(o.id);
  const semente = o.modo === 'sorteio' ? novaSemente() : null;
  avancar(db, o, { participantes: JSON.stringify(ids), semente, compromisso: semente ? sha256(semente) : null });
  registrar(db, u, o.id, 'reiniciar', { motivo: b.motivo.trim(), sementeAnterior: o.semente, compromisso: semente ? sha256(semente) : null, participantes: ids, participantesDados: dadosParaSorteio(part), segundo: s2 });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// ---------------------------------------------------------------- ENART: ordem oficial do MTG

export function importarOrdem(db, u, ordemId, b) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  ensure(o.modo === 'importada', 409, 'Esta ordem é sorteada pelo sistema');
  const part = participantesConferidos(db, o);
  const r = lerOrdemImportada(b.texto, part);
  if (r.erros) fail(422, 'A ordem colada não confere com as inscrições aprovadas: ' + r.erros.slice(0, 4).join(' · ') + (r.erros.length > 4 ? ' …' : ''), { code: 'W9_FASE3_IMPORTACAO', detalhes: r.erros.slice(0, 50) });
  db.prepare('DELETE FROM f3_ordem_posicao WHERE ordem_id=?').run(o.id);
  const ins = db.prepare("INSERT INTO f3_ordem_posicao(ordem_id,posicao,inscricao_id,origem,sorteio_n,regra,alerta) VALUES(?,?,?,'importada',NULL,'Ordem oficial do MTG',0)");
  for (const x of r.ordem) ins.run(o.id, x.posicao, x.inscricao_id);
  avancar(db, o);
  registrar(db, u, o.id, 'importar', { sha256Texto: sha256(b.texto), ordem: r.ordem.map(x => x.inscricao_id) });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// ---------------------------------------------------------------- publicação

export function publicarOrdem(db, u, ordemId, b) {
  coordenacao(u);
  const o = linhaOrdem(db, u, ordemId); exigirVersao(o, b?.versao); exigirAberta(o);
  const part = participantesConferidos(db, o), atual = apresentar(db, o, { comRegistro: false });
  ensure(atual.posicoes.length === part.length, 409, 'Faltam ' + (part.length - atual.posicoes.length) + ' posições');
  const retrato = { ordem_id: o.id, evento_id: o.evento_id, modalidade: o.modalidade, categoria: o.categoria, modo: o.modo, semente: o.semente, compromisso: o.compromisso,
    inicio: o.inicio, tempoMin: o.tempo_min, trocaMin: o.troca_min, regras: JSON.parse(o.regras), presentes: JSON.parse(o.presentes),
    posicoes: atual.posicoes.map(p => ({ posicao: p.posicao, inscricao_id: p.inscricao_id, entidade: p.entidade, horario: p.horario.iso, origem: p.origem, regra: p.regra })),
    tentativas: tentativas(db, o.id), rodadas: rodadas(db, o.id), cerimonia: cerimoniaCompleta(db, o.id, posicoes(db, o.id)),
    // Ordens abertas antes desta versão não guardaram a região na abertura: a da publicação fica como referência.
    participantesDados: dadosParaSorteio(part) };
  const payload = JSON.stringify(retrato), hash = digest(payload), em = now();
  registrar(db, u, o.id, 'publicar', { hash, semente: o.semente });
  avancar(db, o, { situacao: 'publicada', publicado_em: em, publicado_por: u.id, publicado: payload, hash_publicado: hash });
  return apresentar(db, linhaOrdem(db, u, o.id), { comRegistro: true });
}

// ---------------------------------------------------------------- entidade e telão

// A entidade vê a posição e o horário de cada inscrição sua cuja ordem foi publicada (e que a ordem está em sorteio).
export function minhaOrdem(db, u) {
  if (u.perfil !== 'entidade') fail(403, 'Somente a entidade');
  const e = get(db, 'SELECT id FROM f3_entidade WHERE usuario_id=? AND evento_id=?', u.id, u.evento_id) ?? fail(403, 'Conta sem cadastro de entidade');
  return all(db, "SELECT id,modalidade,categoria FROM f3_inscricao WHERE entidade_id=? AND situacao='aprovada' ORDER BY modalidade,categoria", e.id).map(i => {
    const o = get(db, 'SELECT * FROM f3_ordem WHERE evento_id=? AND modalidade=? AND categoria=?', u.evento_id, i.modalidade, i.categoria);
    const base = { inscricao_id: i.id, modalidade: i.modalidade, modalidadeNome: MODALIDADES[i.modalidade]?.nome ?? i.modalidade, categoria: i.categoria };
    if (!o) return { ...base, situacao: 'aguardando' };
    if (o.situacao !== 'publicada') return { ...base, situacao: o.modo === 'sorteio' ? 'em_sorteio' : 'aguardando_mtg' };
    const pub = JSON.parse(o.publicado), p = pub.posicoes.find(x => x.inscricao_id === i.id);
    return { ...base, situacao: 'publicada', posicao: p?.posicao ?? null, total: pub.posicoes.length, horario: p ? horarioPrevisto(o.inicio, o.tempo_min, o.troca_min, p.posicao) : null, publicado_em: o.publicado_em, hash: o.hash_publicado };
  });
}

// Telão da cerimônia (perfil telão ou organização): posições já sorteadas, sem a semente antes da publicação.
export function telaoOrdens(db, u) {
  if (!['telao', 'coordenador'].includes(u.perfil)) fail(403, 'Somente telão ou organização');
  return all(db, 'SELECT * FROM f3_ordem WHERE evento_id=? ORDER BY modalidade, categoria', u.evento_id).map(o => {
    const a = apresentar(db, o, { comRegistro: false });
    return { id: a.id, modalidadeNome: a.modalidadeNome, categoria: a.categoria, modo: a.modo, situacao: a.situacao, total: a.total, compromissoCurto: a.compromissoCurto, tentativas: a.tentativas,
      posicoes: a.posicoes.map(p => ({ posicao: p.posicao, entidade: p.entidade, cidade: p.cidade, regiao: p.regiao, horario: p.horario.hhmm })) };
  });
}
