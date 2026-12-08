// Verificação de fumaça do sistema integrado já em execução (loopback). Só leitura; imprime apenas estados HTTP e contagens.
// Usa a conta sintética `coord` do volume privado; PINs e tokens nunca são impressos.
// Uso: node verificar-no-ar.mjs DIRETORIO_DE_DADOS PORTA_APP
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const [dir, porta] = process.argv.slice(2);
const base = 'http://127.0.0.1:' + porta;
const espera = ms => new Promise(r => setTimeout(r, ms));
async function req(caminho, { metodo = 'GET', corpo, token } = {}) {
  const r = await fetch(base + caminho, { method: metodo, headers: { ...(corpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await r.text(); let json = null; try { json = JSON.parse(texto); } catch { /* não é JSON */ }
  return { status: r.status, json, texto };
}
let ok = 0, total = 0;
const checa = (nome, cond, detalhe = '') => { total++; if (cond) ok++; console.log((cond ? 'OK   ' : 'FALHA') + ' ' + nome + (detalhe ? ' ' + detalhe : '')); };
for (let i = 0; i < 90; i++) { try { if ((await fetch(base + '/')).status === 200) break; } catch { /* ainda subindo */ } await espera(2000); }
const { evento, contas } = JSON.parse(readFileSync(join(dir, 'credenciais-sinteticas.json'), 'utf8'));
const coord = contas.find(c => c.login === 'coord');
const pagina = await req('/');
checa('GET / devolve a página', pagina.status === 200 && /<html/i.test(pagina.texto), 'status ' + pagina.status);
checa('/api/planilhas sem login recusado', (await req('/api/planilhas')).status === 401);
const ruim = await req('/api/login', { metodo: 'POST', corpo: { evento, login: 'coord', pin: coord.pin === '000000' ? '000001' : '000000' } });
checa('PIN errado recusado', ruim.status === 401, 'status ' + ruim.status);
const login = await req('/api/login', { metodo: 'POST', corpo: { evento, login: coord.login, pin: coord.pin } });
const token = login.json?.token;
checa('login do coordenador sintético', login.status === 200 && /^[a-f0-9]{64}$/.test(token ?? ''), 'status ' + login.status);
if (token) {
  const pl = await req('/api/planilhas', { token });
  checa('GET /api/planilhas autenticado', pl.status === 200, 'status ' + pl.status);
  // O coordenador autenticado precisa receber HTTP 200 em todas as rotas da fase 2 (403 indicaria falha de autorização ou de integração).
  for (const c of ['/api/fase2/configuracao', '/api/fase2/configuracao/eventos', '/api/fase2/coordenacao']) {
    const r = await req(c, { token });
    checa('GET ' + c + ' (fase 2 sobre PostgreSQL)', r.status === 200 && r.json !== null && typeof r.json === 'object', 'status ' + r.status);
  }
  // D3: a rota de reaberturas existe, responde ao coordenador e traz o formato esperado (somente leitura).
  const rb = await req('/api/fase2/reaberturas', { token });
  checa('GET /api/fase2/reaberturas (D3)', rb.status === 200 && Array.isArray(rb.json?.reaberturas) && Array.isArray(rb.json?.fundamentos) && Array.isArray(rb.json?.devolvidas_sem_reabertura), 'status ' + rb.status);
  await req('/api/logout', { metodo: 'POST', token });
}
console.log('VERIFICACAO ' + ok + '/' + total);
process.exit(ok === total ? 0 : 1);
