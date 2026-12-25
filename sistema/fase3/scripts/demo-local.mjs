// Demonstração local da fase 3 (etapas 3A e 3B) com dados 100% sintéticos (banco temporário). Nunca usar com dados reais.
// Uso: node scripts/demo-local.mjs [porta]
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb, seedDemo } from '../../fase1/src/fase1-db.js';
import { catalogo, pins } from '../../fase2/test/apoio.js';
import { criarAppFase3 } from '../src/servidor.js';
import { configExemplo, dadosValidos, PDF } from '../test/apoio.js';

const porta = Number(process.argv[2] ?? 8093);
const dir = mkdtempSync(join(tmpdir(), 'w9-fase3-demo-'));
const db = openDb(join(dir, 'demo.sqlite'));
seedDemo(db, catalogo, pins);
const { app } = criarAppFase3({ db, secret: randomBytes(32).toString('hex') });
await new Promise(r => app.listen(porta, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + porta;
const req = async (p, m = 'GET', b, tk) => (await fetch(base + p, { method: m, headers: { ...(tk ? { Authorization: 'Bearer ' + tk } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) })).json();
const coord = (await req('/api/login', 'POST', { evento: 'demo', login: 'coord', pin: pins[2] })).token;
const cfg = configExemplo(); cfg.prazos.inscricao = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10) + 'T23:59:00-03:00';
await req('/api/fase3/config', 'PUT', { versao: 0, config: cfg }, coord);
const contas = [];
for (const [k, nome] of ['CTG Exemplo da Tradição (fictício)', 'CTG Ronda Charrua (fictício)', 'CTG Herança Farrapa (fictício)'].entries()) {
  const e = await req('/api/fase3/entidades', 'POST', { nome, cidade: 'Cidade ' + (k + 1), regiao: (k * 4 + 3) + 'ª RT', estado: 'RS', login: 'ctg' + (k + 1) }, coord);
  const tk = (await req('/api/login', 'POST', { evento: 'demo', login: 'ctg' + (k + 1), pin: e.pin })).token;
  contas.push({ nome, login: 'ctg' + (k + 1), pin: e.pin });
  let i = await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, tk);
  const d = dadosValidos(12, k * 100 + 1); if (k === 0) d.dancarinos[3].nascimento = '2009-09-19';
  if (k === 2) d.dancarinos[5].documento = 'DOC00006'; // mesmo documento de um dançarino do primeiro CTG
  i = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: d, versao: i.versao }, tk);
  if (k === 1) i = await req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'comprovante_pagamento', referencia: null, nome: 'comprovante.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, tk);
  i = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, tk);
  if (k === 1) { i = await req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, coord); await req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, coord); }
}
// Etapa 3B: mais grupos aprovados (fictícios) para a cerimônia de sorteio da tela 19.
for (const [k, nome] of ['CTG Guapos (fictício)', 'CTG Patrulha (fictício)', 'CTG Querência (fictício)', 'CTG Rancho (fictício)', 'CTG Minuano (fictício)', 'CTG Lanceiros (fictício)'].entries()) {
  const login = 'apr' + (k + 1);
  const e = await req('/api/fase3/entidades', 'POST', { nome, cidade: 'Cidade ' + (k + 4), regiao: [3, 9, 10, 3, 12, 7][k] + 'ª RT', estado: 'RS', login }, coord);
  const tk = (await req('/api/login', 'POST', { evento: 'demo', login, pin: e.pin })).token;
  contas.push({ nome, login, pin: e.pin });
  let i = await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, tk);
  i = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(12, (k + 3) * 100 + 1), versao: i.versao }, tk);
  i = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, tk);
  i = await req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, coord);
  i = await req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, coord);
  // Etapa 3C: alguns documentos do grupo já enviados (arquivo sintético), um deles devolvido.
  if (k < 3) {
    const url = '/api/fase3/inscricoes/' + i.id + '/documentos/';
    let d;
    for (const [n, dan] of i.dados.dancarinos.slice(0, 3).entries())
      d = await req(url + 'cartao_tradicionalista', 'POST', { referencia: dan.documento, numero_mtg: 'MTG-' + (k + 1) + '0' + n, nome: 'cartao.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, tk);
    const c = d.itens[0];
    if (k === 1) await req(url + 'cartao_tradicionalista/devolver', 'POST', { referencia: c.referencia, versao: 1, parecer: 'Cartão vencido (demonstração).' }, coord);
    if (k === 2) await req(url + 'cartao_tradicionalista/aprovar', 'POST', { referencia: c.referencia, versao: 1, documento_id: c.documento_id, parecer: null }, coord);
  }
  // Etapa 3D: pedidos de substituição (um em análise, um aprovado) para a tela 22.
  if (k === 0 || k === 1) {
    const sai = i.dados.dancarinos[k === 0 ? 3 : 5];
    const p = await req('/api/fase3/inscricoes/' + i.id + '/substituicoes', 'POST', { sai: sai.documento, motivo: k === 0 ? 'Lesão no joelho (demonstração)' : 'Mudou de cidade (demonstração)', anexos: [],
      entra: { nome: 'Substituto fictício ' + (k + 1), par: sai.par, nascimento: '2000-04-1' + k, documento: 'SUBDEMO' + (k + 1) } }, tk);
    if (k === 1) await req('/api/fase3/substituicoes/' + p.id + '/aprovar', 'POST', { versao: p.versao, mensagem: null }, coord);
  }
}
// Etapa 3D: crachás emitidos para todos os grupos aprovados (portaria, tela 21).
await req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: null }, coord);
console.log(`W9 fase 3 · etapas 3A a 3D (demonstração sintética): ${base}
  Substituição (tela 22):          ${base}/fase3/substituicoes   (organização)
  Portaria (tela 21):              ${base}/fase3/portaria   (organização) · crachás em /fase3/crachas?inscricao=…
  Documentos do grupo (tela 23):   ${base}/fase3/documentos   (organização)
  Ordem de apresentação (tela 19): ${base}/fase3/ordem   (organização)
  Telão do sorteio:                ${base}/fase3/telao-ordem
  Organização (tela 18): ${base}/fase3/inscricoes   evento demo · login coord · PIN ${pins[2]}
  Entidade (tela 17):    ${base}/fase3/inscricao    evento demo · ${contas.map(c => `login ${c.login} PIN ${c.pin}`).join(' | ')}
  Banco temporário: ${dir}`);
