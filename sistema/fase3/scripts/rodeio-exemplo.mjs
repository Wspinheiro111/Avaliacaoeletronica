// Rodeio de exemplo para demonstração: fases 1, 2 e 3 num banco temporário, já no meio do evento.
// Entidades, pessoas e notas são inventadas. Nunca usar com dados reais nem como banco do evento.
//
// Uso: node scripts/rodeio-exemplo.mjs [porta] [--catalogo caminho.json]
//
// Sem --catalogo, as planilhas são sintéticas (um item de Correção por dança). Para mostrar as planilhas reais,
// passe um catálogo já saneado (fase1/scripts/sanear-catalogo.py). O catálogo real não entra no repositório.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { openDb, seedDemo } from '../../fase1/src/fase1-db.js';
import { catalogoEnart, dados, dancou, pins } from '../../fase2/test/apoio.js';
import { criarAppFase3 } from '../src/servidor.js';
import { configExemplo, dadosValidos, PDF } from '../test/apoio.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { catalogo: { type: 'string' } } });
const porta = Number(positionals[0] ?? 8093);
const catalogo = values.catalogo ? JSON.parse(readFileSync(values.catalogo, 'utf8')) : catalogoEnart;
const dir = mkdtempSync(join(tmpdir(), 'w9-rodeio-exemplo-'));
const db = openDb(join(dir, 'exemplo.sqlite'));
seedDemo(db, catalogo, pins);
// A semente da fase 1 traz um grupo fictício com fichas soltas, fora de qualquer escala: num exemplo de rodeio só confundem.
db.exec("DELETE FROM escala WHERE grupo_id='grupo-demo'; DELETE FROM grupo WHERE id='grupo-demo'");
const { app } = criarAppFase3({ db, secret: randomBytes(32).toString('hex') });
await new Promise(r => app.listen(porta, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + app.address().port;
for (const sinal of ['SIGINT', 'SIGTERM']) process.once(sinal, () => { rmSync(dir, { recursive: true, force: true }); process.exit(0); });

// Tudo passa pelas rotas do sistema, como numa organização de verdade. Qualquer recusa interrompe o exemplo.
async function req(caminho, metodo = 'GET', corpo, token) {
  const r = await fetch(base + caminho, { method: metodo, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Error(`${metodo} ${caminho}: ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const entrar = async (login, pin) => (await req('/api/login', 'POST', { evento: 'demo', login, pin })).token;

const AVALIADORES = { correcao: 'a1', interpretacao: 'i1', harmonia: 'h1', musica: 'musica', indumentaria: 'indumentaria' };
const PINS = { a1: pins[0], coord: pins[2], h1: pins[3], i1: pins[4], musica: pins[5], indumentaria: pins[8] };
const tk = {};
for (const [login, pin] of Object.entries(PINS)) tk[login] = await entrar(login, pin);

const regras = { tempoMinutos: 20, notasCegas: true, telao: true, recurso: false, sorteioDancas: 'livre' };
const um = revisor => ({ avaliadores: 1, revisor, limiteDesvio: null });
await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: {
  esquema: 1, tipo: 'rodeio',
  modalidades: [{ id: 'dancas_tradicionais', categorias: ['adulta'], gruposPrevistos: 6 }],
  quesitos: { correcao: um(false), interpretacao: um(false), harmonia: um(false), musica: um(false), indumentaria: um(false), entrada: { ...um(false), avaliadores: 0 }, saida: { ...um(false), avaliadores: 0 } },
  regras,
} }, tk.coord);
const inscricoes = configExemplo();
inscricoes.prazos.inscricao = '2027-02-01T23:59:00-03:00';
await req('/api/fase3/config', 'PUT', { versao: 0, config: inscricoes }, tk.coord);

// Seis entidades inventadas: cinco aprovadas e uma ainda esperando a organização conferir o pagamento.
// "do Exemplo" em todos os nomes: nenhum pode ser confundido com uma entidade de verdade.
const NOMES = [['CTG Coxilha do Exemplo', 'Vale das Flores'], ['CTG Ronda do Exemplo', 'Campo Belo'], ['CTG Querência do Exemplo', 'Serra Alta'],
  ['CTG Herança do Exemplo', 'Passo do Exemplo'], ['CTG Minuano do Exemplo', 'Coxilha Nova'], ['CTG Lanceiros do Exemplo', 'Arroio Claro']];
const entidades = [];
for (const [n, [nome, cidade]] of NOMES.entries()) {
  const login = 'ctg' + (n + 1);
  const regiao = `${n + 1}ª RT`;
  const e = await req('/api/fase3/entidades', 'POST', { nome, cidade, regiao, estado: 'RS', login }, tk.coord);
  const t = await entrar(login, e.pin);
  let i = await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, t);
  i = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(12, n * 100 + 1), versao: i.versao }, t);
  i = await req(`/api/fase3/inscricoes/${i.id}/anexos`, 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'comprovante.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, t);
  i = await req(`/api/fase3/inscricoes/${i.id}/enviar`, 'POST', { versao: i.versao }, t);
  if (n < 5) {
    i = await req(`/api/fase3/inscricoes/${i.id}/pagamento`, 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, tk.coord);
    await req(`/api/fase3/inscricoes/${i.id}/aprovar`, 'POST', { versao: i.versao }, tk.coord);
  }
  entidades.push({ nome, cidade, regiao, login, pin: e.pin });
}
await req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, tk.coord);

// Ordem de apresentação sorteada e publicada: as escalas abaixo seguem o resultado do sorteio.
let ordem = await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-09T09:00-03:00', tempoMin: 20, trocaMin: 5 }, tk.coord);
for (let n = 0; n < 5; n++) ordem = await req(`/api/fase3/ordens/${ordem.id}/sortear`, 'POST', { versao: ordem.versao }, tk.coord);
ordem = await req(`/api/fase3/ordens/${ordem.id}/publicar`, 'POST', { versao: ordem.versao }, tk.coord);

const preparacao = await req('/api/preparacao', 'GET', null, tk.coord);
const escalas = [];
for (const [n, posicao] of ordem.posicoes.entries()) {
  const e = entidades.find(x => x.nome === posicao.entidade);
  const g = await req('/api/preparacao/grupos', 'POST', { nome: e.nome, cidade: e.cidade, regiao: e.regiao, estado: 'RS', categoria: 'adulta', requisicao: randomBytes(16).toString('hex') }, tk.coord);
  const dancas = [0, 1, 2].map(k => preparacao.dancas[(n * 5 + k * 9 + 2) % preparacao.dancas.length].id);
  // Sem a modalidade de entrada e saída neste exemplo: esses dois quesitos ficam sem avaliador.
  const avaliadores = { entrada: [], saida: [], ...Object.fromEntries(Object.keys(AVALIADORES).map(q => [q, [preparacao.avaliadores.find(a => a.quesito === q).id]])) };
  escalas.push({ entidade: e.nome, manifesto: await req('/api/preparacao/apresentacoes', 'POST', { grupo_origem_id: g.id, etapa: 'Final', dancas, avaliadores }, tk.coord) });
}

// Uma ficha preenchida e enviada pelo próprio avaliador. Os descontos usam os pesos da planilha carregada.
async function enviarFicha(manifesto, escala, n) {
  const login = AVALIADORES[escala.quesito];
  const planilha = await req('/api/planilhas/' + escala.id, 'GET', null, tk[login]);
  let preenchida = dados(escala.quesito, { interp: 3.9 - n * 0.05 });
  if (['correcao', 'harmonia', 'musica'].includes(escala.quesito)) {
    const semTexto = escala.quesito === 'musica';
    const itens = planilha.ficha.map(() => ({ estado: 'zero', ocorrencias: [], ...(semTexto ? {} : { descritivo: '' }) }));
    const com = planilha.ficha.findIndex((f, k) => k >= n && f.pesos?.length);
    if (escala.quesito === 'correcao' && com >= 0) itens[com] = { estado: 'desconto', ocorrencias: [{ valor: planilha.ficha[com].pesos[0], quem: planilha.ficha[com].quem?.[0] ?? 'par' }], descritivo: 'Um par, no início.' };
    preenchida = { ...preenchida, itens, parecer: 'Apresentação segura, com boa integração.' };
  }
  await req(`/api/planilhas/${escala.id}/enviar`, 'POST', { versao: 0, dados: preenchida, manifesto_hash: manifesto.hash, requisicao: randomBytes(16).toString('hex') }, tk[login]);
}
// Os dois primeiros grupos já terminaram, o terceiro está dançando e os dois últimos ainda não entraram.
for (const [n, { manifesto }] of escalas.slice(0, 2).entries()) {
  // O cronômetro dos grupos que já saíram é gravado direto, com um tempo plausível (pela rota ele duraria o que o script leva).
  dancou(db, manifesto, 1110 + n * 45, { inicio: new Date(Date.now() - (2 - n) * 1500000).toISOString() });
  for (const escala of manifesto.esperado) await enviarFicha(manifesto, escala, n);
}
const agora = escalas[2].manifesto;
await req('/api/fase2/tablado/' + agora.id, 'POST', { acao: 'iniciar' }, tk.coord);
for (const escala of agora.esperado.filter(s => ['musica', 'indumentaria'].includes(s.quesito))) await enviarFicha(agora, escala, 2);

console.log(`
Rodeio de exemplo pronto (inventado, sem validade oficial).
Planilhas: ${values.catalogo ? 'do catálogo informado' : 'sintéticas (use --catalogo para mostrar as reais)'}

Endereço: ${base}    evento: demo
  Coordenação:  login coord         código ${pins[2]}
  Correção:     login a1            código ${pins[0]}
  Harmonia:     login h1            código ${pins[3]}
  Música:       login musica        código ${pins[5]}
  Entidades:    ${entidades.map(e => `${e.login} ${e.pin}`).join('  ')}

Tablado agora: ${escalas[2].entidade}
Ctrl+C encerra e apaga o banco temporário.`);
