// Confere, no servidor publicado, QUAL endereço o proxy (Traefik) entrega ao limite de logins (auditoria da23173, achado 02).
// Faz UMA tentativa de login de uma conta que não existe pelo endereço público, com um X-Forwarded-For inventado, e lê no
// banco em qual contador ela caiu. Não usa conta real, não muda configuração e a contagem expira sozinha em 10 minutos.
// Uso, na própria máquina do proxy: node conferir-proxy.mjs DIRETORIO_DE_DADOS https://endereco-publico
// Saída: OK (código 0), FALHA (código 1) ou INCONCLUSIVO (código 2). Nunca imprime senhas, PINs nem a conexão do banco.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import http from 'node:http';
import https from 'node:https';
import { digest, openConfiguredDb } from '../../fase1/src/fase1-db.js';
import { enderecoCliente } from '../../fase1/src/rede-local.js';

const [dir, publico] = process.argv.slice(2);
const sair = (codigo, texto) => { console.log(['OK   ', 'FALHA', 'INCONCLUSIVO'][codigo] + ' limite de logins atrás do proxy: ' + texto); process.exit(codigo); };
let url; try { url = new URL('/api/login', publico); } catch { sair(2, 'informe o endereço público (https://...)'); }
const env = {};
for (const linha of readFileSync(join(dir, 'runtime.env'), 'utf8').split('\n')) { const i = linha.indexOf('='); if (i > 0) env[linha.slice(0, i)] = linha.slice(i + 1); }

const chave = ip => 'ip:' + digest(enderecoCliente({ socket: { remoteAddress: ip }, headers: {} }));
const contagens = db => new Map(db.prepare("SELECT chave,quantidade FROM tentativa_login WHERE chave LIKE 'ip:%'").all().map(l => [l.chave, Number(l.quantidade)]));
const inventado = '203.0.113.' + randomInt(1, 255); // faixa reservada para documentação: nunca é um cliente de verdade
const tentar = () => new Promise((resolve, reject) => {
  const corpo = JSON.stringify({ evento: 'demo', login: 'conferir-proxy-' + randomBytes(6).toString('hex'), pin: '000000' });
  const req = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', agent: false, timeout: 10000,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo), 'x-forwarded-for': inventado } }, res => {
    // O endereço desta ponta da conexão é o que o proxy vê como cliente quando os dois estão na mesma máquina.
    const local = res.socket.localAddress; let texto = '';
    res.setEncoding('utf8'); res.on('data', d => { texto += d; }); res.on('error', reject);
    res.on('end', () => { let json = null; try { json = JSON.parse(texto); } catch { /* página do proxy */ } resolve({ status: res.statusCode, json, local }); });
  });
  req.on('timeout', () => req.destroy(Object.assign(new Error('sem resposta'), { code: 'ETIMEDOUT' }))); req.on('error', reject); req.end(corpo);
});

let db; try { db = openConfiguredDb(env); } catch (e) { sair(2, 'banco não abriu (' + (e.code ?? e.name) + ')'); }
let antes, r, ultimo = '';
// O proxy leva alguns segundos para enxergar o serviço recém-criado: só a resposta do próprio sistema (JSON) conta.
for (let i = 0; i < 20; i++) {
  antes = contagens(db);
  try { r = await tentar(); ultimo = 'status ' + r.status; } catch (e) { r = null; ultimo = e.code ?? e.name; }
  if (r?.json?.erro) break;
  r = null; if (i < 19) await new Promise(f => setTimeout(f, 3000));
}
if (!r) { db.close(); sair(2, 'o sistema não respondeu pelo endereço público (' + ultimo + ')'); }
if (r.status !== 401) { db.close(); sair(2, 'resposta inesperada à tentativa de login (status ' + r.status + (r.status === 429 ? '; aguarde 10 minutos e repita' : '') + ')'); }
const depois = contagens(db); db.close();
const subiu = ip => (depois.get(chave(ip)) ?? 0) > (antes.get(chave(ip)) ?? 0);
const internos = Object.values(networkInterfaces()).flat().map(x => x.address);
if (subiu(inventado)) sair(1, 'vale o endereço inventado pelo cliente; o proxy não acrescenta o endereço da conexão');
if (['127.0.0.1', '::1'].includes(r.local) || r.local.startsWith('::ffff:127.')) sair(2, 'o endereço público resolve para a própria máquina (loopback); repita usando o endereço real');
if (subiu('127.0.0.1') || subiu('::1')) sair(1, 'o endereço de quem acessa não chega ao sistema (W9_PROXY_CONFIAVEL ou o proxy): todos contam juntos');
if (subiu(r.local)) sair(0, 'conta pelo endereço de quem acessa e ignora endereço inventado');
if (internos.some(subiu)) sair(1, 'conta por um endereço interno da máquina, não pelo de quem acessa: todos contam juntos');
sair(2, 'contou por um endereço que não é o desta máquina; se há outro proxy ou CDN na frente, o limite é compartilhado por ele');
