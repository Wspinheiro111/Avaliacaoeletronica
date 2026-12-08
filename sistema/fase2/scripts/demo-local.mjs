// Demonstração local da fase 2 com dados 100% sintéticos (banco temporário, PINs fixos de teste).
// Uso: node scripts/demo-local.mjs [porta]   — nunca usar em produção ou com dados reais.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openDb, seedDemo, passwordHash } from '../../fase1/src/fase1-db.js';
import { createApp } from '../../fase1/src/server.js';
import { montarFase2 } from '../src/rotas.js';
import { catalogo, pins, PIN_EXTRA, ROSTER, dados, configRodeio } from '../test/apoio.js';

const porta = Number(process.argv[2] ?? 8090);
const dir = mkdtempSync(join(tmpdir(), 'w9-fase2-demo-'));
const db = openDb(join(dir, 'demo.sqlite'));
seedDemo(db, catalogo, pins);
const add = db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)');
for (let i = 2; i <= 5; i++) add.run('i' + i, 'demo', 'Avaliador Interpretação ' + i, 'i' + i, passwordHash(PIN_EXTRA), 'avaliador', 'interpretacao');
for (const q of ['interpretacao', 'correcao', 'harmonia']) add.run('rev-' + q, 'demo', 'Revisor ' + q, 'rev-' + q, passwordHash(PIN_EXTRA), 'revisor', q);
const secret = randomBytes(32).toString('hex');
const app = createApp({ db, secret });
montarFase2(app, { db, secret });
await new Promise(r => app.listen(porta, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + porta;
const req = async (p, m = 'GET', b, tk) => (await fetch(base + p, { method: m, headers: { ...(tk ? { Authorization: 'Bearer ' + tk } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) })).json();
const PIN = { a1: pins[0], a2: pins[1], coord: pins[2], h1: pins[3], i1: pins[4], musica: pins[5], entrada: pins[6], saida: pins[7], indumentaria: pins[8] };
const tk = {};
for (const l of [...new Set(Object.values(ROSTER).flat()), 'coord']) tk[l] = (await req('/api/login', 'POST', { evento: 'demo', login: l, pin: PIN[l] ?? PIN_EXTRA })).token;
const cfg = configRodeio(); for (const q of ['musica', 'indumentaria', 'entrada', 'saida']) cfg.quesitos[q].revisor = false;
await req('/api/fase2/configuracao', 'PUT', { versao: 0, config: cfg }, tk.coord);
const prep = await req('/api/preparacao', 'GET', null, tk.coord);
const nomes = ['CTG Rancho da Saudade (fictício)', 'CTG Ronda Charrua (fictício)', 'CTG Querência Amada (fictício)'];
for (const [n, nome] of nomes.entries()) {
  const g = await req('/api/preparacao/grupos', 'POST', { nome, cidade: 'Cidade ' + (n + 1), regiao: (n + 1) + 'ª RT', estado: 'RS', categoria: 'adulta', requisicao: randomBytes(16).toString('hex') }, tk.coord);
  const m = await req('/api/preparacao/apresentacoes', 'POST', { grupo_origem_id: g.id, etapa: 'Final', dancas: prep.dancas.slice(0, 3).map(x => x.id), avaliadores: ROSTER }, tk.coord);
  if (n === 2) continue; // terceiro grupo ainda não dançou
  for (const s of m.esperado) {
    const d = m.dancas.findIndex(x => x.id === s.danca_id);
    const o = s.quesito !== 'interpretacao' ? {} : s.usuario_id === 'i4' && d === 0 ? { interp: 3.5, semDescritivo: [4, 5, 6] } : s.usuario_id === 'i3' && d === 1 ? { tradicionalidade: 0.05 } : { interp: [3.95, 3.9, 3.92, 3.88, 3.91][Number(s.usuario_id.slice(1)) - 1] - n * 0.02 };
    await req('/api/planilhas/' + s.id + '/enviar', 'POST', { versao: 0, dados: dados(s.quesito, o), manifesto_hash: m.hash, requisicao: randomBytes(16).toString('hex') }, tk[s.usuario_id]);
  }
}
console.log(`W9 fase 2 (demonstração sintética): ${base}
  Coordenação:  ${base}/fase2/coordenacao   evento demo · login coord · PIN ${pins[2]}
  Revisor:      ${base}/fase2/revisor       evento demo · login rev-interpretacao · PIN ${PIN_EXTRA}
  Modo rodeio:  ${base}/fase2/rodeio        (coordenação)
  Banco temporário: ${dir}`);
