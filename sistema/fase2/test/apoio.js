// Ambiente sintético para os testes da fase 2. Usa somente APIs públicas da fase 1
// (openDb, seedDemo, createApp, rotas HTTP). Dados fictícios; nada real.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb, seedDemo, passwordHash, transaction } from '../../fase1/src/fase1-db.js';
import { createApp } from '../../fase1/src/server.js';
import { regrasDemo } from '../../fase1/src/avaliacao.js';
import { montarFase2 } from '../src/rotas.js';
import { BLOCOS } from '../../../src/dancas.js';

const comNomes = nomes => Object.fromEntries(nomes.map(n => [n, { correcao: [{ item: 'Figura', pesos: [.1] }], harmonia: [{ item: 'Outros', pesos: [.02] }], interpretacao: Array.from({ length: 9 }, (_, i) => 'Item ' + (i + 1)) }]));
export const catalogo = comNomes(Array.from({ length: 28 }, (_, n) => 'D' + n));
// Os mesmos pesos sintéticos com os 28 nomes públicos do concurso (Regulamento ENART 2026, art. 24): para o tempo por dança.
export const catalogoEnart = comNomes(Object.values(BLOCOS).flat());
export const pins = ['111111', '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999'];
export const SEGREDO = 'segredo-de-teste-somente-1234567890abcdef';
const LOGIN_PIN = { a1: pins[0], a2: pins[1], coord: pins[2], h1: pins[3], i1: pins[4], musica: pins[5], entrada: pins[6], saida: pins[7], indumentaria: pins[8] };
export const PIN_EXTRA = '135790';

// Banco SQLite da fase 1 com 5 avaliadores de Interpretação e revisores (contas inseridas
// diretamente: o provisionamento de revisor ainda não existe na fase 1 — dependência D2).
export function criarBanco(t, { fecharAoFinal = true, dancas = catalogo } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'w9-fase2-'));
  const db = openDb(join(dir, 'db.sqlite'));
  if (fecharAoFinal) t.after(() => { if (db.isOpen) db.close(); rmSync(dir, { recursive: true, force: true }); });
  seedDemo(db, dancas, pins);
  const add = db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)');
  for (let i = 2; i <= 5; i++) add.run('i' + i, 'demo', 'Avaliador Interpretação ' + i, 'i' + i, passwordHash(PIN_EXTRA), 'avaliador', 'interpretacao');
  for (const q of ['interpretacao', 'correcao', 'harmonia']) add.run('rev-' + q, 'demo', 'Revisor ' + q, 'rev-' + q, passwordHash(PIN_EXTRA), 'revisor', q);
  return { db, dir };
}

// Fecha o servidor do teste. A tela 09 reconecta sozinha 1 s depois de cair: pela conexão ainda aberta do navegador, ela abriria um
// fluxo novo num servidor que já está fechando, e o fechamento nunca terminaria. Passado 1 s, o que restar é cortado.
export async function fecharServidor(app) {
  const corte = setTimeout(() => app.closeAllConnections(), 1000);
  try { await new Promise(r => app.close(r)); } finally { clearTimeout(corte); }
}

// `banco` opcional: { db, dir } já aberto (ex.: runtime PostgreSQL de test/postgres.e2e.mjs). O encerramento
// fecha o db e remove `dir`, como no SQLite.
export async function iniciar(t, { intervaloMs = 40, banco, semGuarda = false, ...opcoesF2 } = {}) {
  const { db, dir } = banco ?? criarBanco(t, { fecharAoFinal: false });
  const app = createApp({ db, secret: SEGREDO });
  const f2 = montarFase2(app, { db, secret: SEGREDO, intervaloMs, ...opcoesF2 });
  // semGuarda: reproduz o estado legado (manifesto fechado sem configuração), que o gancho D4 passa a impedir.
  if (semGuarda) f2.desativarGuardaManifesto();
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  // Encerramento em ordem: primeiro o servidor (e os fluxos ao vivo), só depois o banco; evita ciclos tardios sobre banco fechado.
  t.after(async () => { await fecharServidor(app); if (db.isOpen !== false) db.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + app.address().port;
  const req = async (caminho, metodo = 'GET', corpo, token) => {
    const r = await fetch(base + caminho, { method: metodo, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    const texto = await r.text();
    let dados; try { dados = JSON.parse(texto); } catch { dados = texto; }
    return { status: r.status, dados, headers: r.headers };
  };
  const tokens = {};
  const login = async l => {
    const r = await req('/api/login', 'POST', { evento: 'demo', login: l, pin: LOGIN_PIN[l] ?? PIN_EXTRA });
    if (r.status !== 200) throw Error('login ' + l + ': ' + JSON.stringify(r.dados));
    return (tokens[l] = r.dados.token);
  };
  for (const l of ['coord', 'a1', 'a2', 'h1', 'i1', 'i2', 'i3', 'i4', 'i5', 'musica', 'entrada', 'saida', 'indumentaria', 'rev-interpretacao', 'rev-correcao', 'rev-harmonia']) await login(l);
  return { db, dir, app, f2, base, req, tokens, login };
}

export const ROSTER = { correcao: ['a1', 'a2'], interpretacao: ['i1', 'i2', 'i3', 'i4', 'i5'], harmonia: ['h1'], musica: ['musica'], indumentaria: ['indumentaria'], entrada: ['entrada'], saida: ['saida'] };

// Cria grupo e apresentação (manifesto) pela rota da fase 1.
export async function novaApresentacao(env, nome, { roster = ROSTER, etapa = 'Final', categoria = 'adulta', dancas } = {}) {
  const { req, tokens } = env;
  const prep = (await req('/api/preparacao', 'GET', null, tokens.coord)).dados;
  const g = await req('/api/preparacao/grupos', 'POST', { nome, cidade: 'Cidade fictícia', regiao: 'Região', estado: 'RS', categoria, requisicao: randomBytes(16).toString('hex') }, tokens.coord);
  if (g.status !== 201) throw Error(JSON.stringify(g.dados));
  const m = await req('/api/preparacao/apresentacoes', 'POST', { grupo_origem_id: g.dados.id, etapa, dancas: (dancas ? dancas.map(n => prep.dancas.find(d => d.nome === n)) : prep.dancas.slice(0, 3)).map(x => x.id), avaliadores: roster }, tokens.coord);
  if (m.status !== 201) throw Error(JSON.stringify(m.dados));
  return m.dados;
}

// Cronômetro com duração conhecida, gravado direto no banco (as rotas usam o relógio do servidor). Devolve o id do encerramento.
export function dancou(db, m, segundos, { ciclo = 1, inicio = '2026-12-05T20:00:00.000Z' } = {}) {
  const encerramento = randomBytes(16).toString('hex'), coord = db.prepare("SELECT id FROM usuario WHERE evento_id='demo' AND login='coord'").get().id;
  transaction(db, () => {
    const ins = db.prepare('INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,justificativa,usuario_id,em) VALUES(?,?,?,?,?,?,?,?)');
    ins.run(randomBytes(16).toString('hex'), 'demo', m.id, ciclo, 'iniciar', null, coord, inicio);
    ins.run(encerramento, 'demo', m.id, ciclo, 'encerrar', null, coord, new Date(Date.parse(inicio) + segundos * 1000).toISOString());
  });
  return encerramento;
}

// O que a tela 09 mostra do cronômetro em curso e devolve ao encerrar ou cancelar: o ciclo e o tempo na hora do toque.
export async function cronometroVisto(env) {
  const p = (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados;
  return { ciclo: p.tablado.ciclo, tempoMs: Date.parse(p.servidorEm) - Date.parse(p.tablado.inicio) };
}

const zero = { estado: 'zero', ocorrencias: [], descritivo: '' };
// Dados de ficha válidos para o motor de demonstração da fase 1.
export function dados(q, o = {}) {
  const parecer = 'Parecer sintético';
  if (q === 'correcao') return { itens: [o.descontoCorrecao ? { estado: 'desconto', ocorrencias: [{ valor: .1, quem: 'par' }], descritivo: 'Erro de figura' } : zero], parecer };
  if (q === 'harmonia') return { itens: [zero], parecer, valorizacao: o.valorizacao ?? 0, justificativaValorizacao: o.valorizacao ? 'Valorização sintética' : '' };
  if (q === 'interpretacao') {
    const v = o.interp ?? 3.9;
    return { itens: Array.from({ length: 9 }, (_, i) => ({ valor: Array.isArray(v) ? v[i] : v, descritivo: o.semDescritivo?.includes(i + 1) ? '' : 'Descritivo ' + (i + 1) })), parecer, tradicionalidade: o.tradicionalidade ?? 0, descritivoTradicionalidade: o.tradicionalidade ? 'Lenço fora do padrão' : '' };
  }
  if (q === 'musica') return { itens: regrasDemo.musica.itens.map(() => zero), parecer };
  if (q === 'indumentaria') return { itens: [3, 2, 3, 2].map(valor => ({ valor, descritivo: '' })), parecer, estadoFiscalizacao: 'desconto', fiscalizacao: [{ valor: .1, participante: '14', descritivo: 'Fiscalização sintética' }] };
  return { itens: Array.from({ length: 4 }, () => ({ valor: 9, descritivo: 'Ok' })), parecer };
}

// Envia (assina) a ficha pela rota da fase 1 como o avaliador designado.
export async function enviar(env, m, s, o = {}) {
  const r = await env.req('/api/planilhas/' + s.id + '/enviar', 'POST', { versao: 0, dados: dados(s.quesito, o), manifesto_hash: m.hash, requisicao: randomBytes(16).toString('hex') }, env.tokens[s.usuario_id]);
  if (r.status !== 200) throw Error('envio ' + s.quesito + ': ' + JSON.stringify(r.dados));
  return r.dados;
}
export async function enviarTodas(env, m, porFicha = () => ({})) {
  for (const s of m.esperado) await enviar(env, m, s, porFicha(s, m));
}

// Configuração de rodeio sintética (tela 16) usada pelos testes.
export const configRodeio = () => ({
  esquema: 1, tipo: 'rodeio',
  modalidades: [{ id: 'dancas_tradicionais', categorias: ['mirim', 'adulta', 'juvenil'], gruposPrevistos: 14 }, { id: 'entrada_saida', categorias: ['adulta'], gruposPrevistos: 6 }],
  quesitos: {
    correcao: { avaliadores: 2, revisor: true, limiteDesvio: null }, interpretacao: { avaliadores: 5, revisor: true, limiteDesvio: 0.1 },
    harmonia: { avaliadores: 1, revisor: true, limiteDesvio: null }, musica: { avaliadores: 1, revisor: false, limiteDesvio: null },
    indumentaria: { avaliadores: 1, revisor: false, limiteDesvio: null }, entrada: { avaliadores: 1, revisor: false, limiteDesvio: null }, saida: { avaliadores: 1, revisor: false, limiteDesvio: null },
  },
  regras: { tempoMinutos: 20, notasCegas: true, telao: true, recurso: false, sorteioDancas: 'livre' },
});
