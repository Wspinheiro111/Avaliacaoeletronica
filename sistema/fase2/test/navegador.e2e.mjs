// Testes reais em navegador (Chromium via Playwright) das telas 08, 09 e 16.
// Fora de "npm test" porque dependem de um navegador instalado: rode com "npm run test:navegador".
// Evidências (capturas e log) vão para W9_EVIDENCIAS ou para um diretório temporário.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { hashChave } from '../../fase1/src/assinatura-individual.js';
import { iniciar, novaApresentacao, enviarTodas, configRodeio, PIN_EXTRA, pins, dados, dancou, cronometroVisto, criarBanco, catalogo } from './apoio.js';
import { transaction } from '../../fase1/src/fase1-db.js';
import { vincularChave } from '../../fase1/src/vincular-chave.js';
import { salvarConfiguracao } from '../src/rodeio.js';

// Playwright vem do ambiente ("playwright" ou "playwright-core"); W9_CHROMIUM aponta outro Chromium (ex.: CI).
const exigir = createRequire(import.meta.url);
const { chromium } = (() => { try { return exigir('playwright'); } catch { return exigir('playwright-core'); } })();
const EVID = process.env.W9_EVIDENCIAS || mkdtempSync(join(tmpdir(), 'w9-fase2-navegador-'));
mkdirSync(EVID, { recursive: true });
const registro = t => { const l = new Date().toISOString() + ' ' + t; console.log(l); appendFileSync(join(EVID, 'navegador.log'), l + '\n'); };
const espera = ms => new Promise(r => setTimeout(r, ms));
const PIN_COORD = pins[2];

let navegador;
test.before(async () => { navegador = await chromium.launch(process.env.W9_CHROMIUM ? { executablePath: process.env.W9_CHROMIUM } : {}); registro('chromium ' + navegador.version() + ' · evidências em ' + EVID); });
test.after(() => navegador?.close());

// ajustes: encurta tempos da tela no navegador de teste (globalThis.W9_FASE2_AJUSTES); esperar:false só envia o login.
async function abrir(env, tela, login, pin, { ajustes, esperar = true, pronto, base = env.base } = {}) {
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 900 } });
  if (ajustes) await ctx.addInitScript(a => { globalThis.W9_FASE2_AJUSTES = a; }, ajustes);
  const page = await ctx.newPage();
  page.on('pageerror', e => registro(`[${tela}] erro de página: ${e.message}`));
  const erros = []; page.on('pageerror', e => erros.push(e.message));
  if (pronto) await pronto(page);
  await page.goto(base + '/fase2/' + tela);
  await page.fill('input[name=evento]', 'demo');
  await page.fill('input[name=login]', login);
  await page.fill('input[name=pin]', pin);
  await page.click('#login button[type=submit]');
  if (esperar) await page.waitForFunction(() => !document.querySelector('#login') && document.querySelector('#conteudo')?.children.length > 0);
  return { ctx, page, erros, token: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('w9-fase2-sessao'))?.token) };
}
const foto = (page, nome) => page.screenshot({ path: join(EVID, nome + '.png'), fullPage: true });

async function cenario(t, opcoes = {}) {
  const env = await iniciar(t, { intervaloMs: 500, ...opcoes });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const a = await novaApresentacao(env, 'CTG Alfa (fictício)');
  const b = await novaApresentacao(env, 'CTG Beta (fictício)');
  // Alfa: uma ficha de Interpretação com nota 4 (justificada) para diferenciar as notas; Beta: padrão.
  await enviarTodas(env, a, s => s.usuario_id === 'i1' ? { interp: 4 } : {});
  await enviarTodas(env, b);
  return { env, a, b };
}

test('Tela 08: troca rápida de grupo descarta resposta atrasada e nunca mistura apresentações', async t => {
  const { env, a, b } = await cenario(t);
  const { ctx, page } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
  t.after(() => ctx.close());
  // A resposta da apresentação Beta chega 1,5 s depois; nesse meio-tempo o revisor volta para Alfa.
  await page.route('**/api/fase2/revisao/' + b.id, async r => { await espera(1500); await r.continue().catch(() => {}); });
  await page.locator('tr.celula', { hasText: 'CTG Beta' }).click();
  await page.locator('tr.celula', { hasText: 'CTG Alfa' }).click();
  await espera(2500);
  const titulo = await page.locator('#conteudo .card h2').nth(1).textContent();
  registro('[08] após troca rápida o cabeçalho mostra: ' + titulo);
  assert.match(titulo, /CTG Alfa/);
  assert.doesNotMatch(await page.locator('#conteudo').textContent(), /CTG Beta \(fictício\) ·/);
  assert.equal(await page.locator('tr.sel.celula', { hasText: 'CTG Alfa' }).count(), 1);
  await foto(page, '08-troca-rapida');
  await page.unroute('**/api/fase2/revisao/' + b.id);
});

// Segura a PRIMEIRA resposta que casa: busca no servidor na hora (dados válidos) e só entrega à página em liberar().
// Serve para provar que uma resposta atrasada, chegando depois do fim da sessão, não repovoa a tela.
async function reter(page, casa) {
  let liberar; const portao = new Promise(r => { liberar = r; });
  let pegou; const pronto = new Promise(r => { pegou = r; });
  let usada = false;
  const tratador = async route => {
    const req = route.request();
    if (usada || !casa(new URL(req.url()), req)) return route.fallback();
    usada = true;
    const resp = await route.fetch();
    pegou(resp.status());
    await portao;
    await route.fulfill({ response: resp }).catch(() => {});
  };
  await page.route('**/api/**', tratador);
  return { pronto, liberar, desligar: () => page.unroute('**/api/**', tratador) };
}
// Chama a API pelo mesmo módulo da tela (mesma sessão, mesma época): usado para provocar 401/403 sem esperar o ciclo de atualização.
const chamarApi = (page, caminho) => page.evaluate(c => import('/fase2/comum.js').then(m => m.api(c).then(() => 'ok', e => e.status)), caminho);
const soLogin = page => page.locator('#conteudo').evaluate(el => [...el.children].map(c => c.id));
const semDadosNaTela = async (page, ...proibidos) => {
  assert.deepEqual(await soLogin(page), ['login'], 'só o formulário de login');
  const texto = await page.locator('body').textContent();
  for (const p of proibidos) assert.doesNotMatch(texto, p, 'dado da sessão encerrada reapareceu: ' + p);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('w9-fase2-sessao')), null);
};

test('Tela 08 (P2-F2-05): atualização automática sem bloquear GET mantém o rascunho; mudança relevante exige reconferência', async t => {
  const { env, a } = await cenario(t);
  const { ctx, page, erros } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
  t.after(() => ctx.close());
  const posts = [], dialogos = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/revisao/')) posts.push(r.url()); });
  page.on('dialog', async d => { dialogos.push(d.message()); await d.dismiss(); });
  await page.locator('tr.celula', { hasText: 'CTG Alfa' }).click();
  await page.waitForSelector('text=Revisão · Interpretação');
  await page.locator('#conteudo tr.celula', { hasText: 'Av.' }).first().click().catch(() => {});
  await page.getByRole('button', { name: 'Comentar', exact: true }).click();
  const area = page.locator('textarea[data-chave*="|comentar|"]');
  const confirmar = page.locator('textarea[data-chave*="|comentar|"] ~ button');
  const aviso = page.locator('[data-reconferir*="|comentar|"]');
  const marca = page.locator('[data-reconferir-marca*="|comentar|"]');
  await area.fill('Conferir item 4 com o vídeo');
  const outro = (await env.req('/api/login', 'POST', { evento: 'demo', login: 'rev-interpretacao', pin: PIN_EXTRA })).dados.token;
  const url = '/api/fase2/revisao/' + a.id;
  const p0 = (await env.req(url, 'GET', null, outro)).dados;
  const fichas = p0.unidades.flatMap(u => u.fichas).filter(f => f.estado === 'verificado');
  const comentarios = () => env.db.prepare("SELECT count(*) n FROM f2_revisao_acao WHERE acao='comentar'").get().n;

  // 1) Outra sessão só COMENTA: o painel muda (versão), a decisão não. A atualização automática chega livre (sem bloquear GET).
  assert.equal((await env.req(url + '/acoes', 'POST', { acao: 'comentar', escala_id: fichas[0].escala_id, texto: 'Outra sessão', versao: p0.versao }, outro)).status, 201);
  await page.waitForFunction(() => document.body.textContent.includes('Outra sessão'), null, { timeout: 12000 });
  assert.equal(await area.inputValue(), 'Conferir item 4 com o vídeo', 'texto mantido após a atualização');
  assert.equal(await aviso.evaluate(el => el.classList.contains('oculto')), true, 'sem aviso: a decisão não mudou');
  assert.equal(await confirmar.isDisabled(), false);
  await confirmar.click();
  await page.waitForFunction(t => [...document.querySelectorAll('td')].some(td => td.textContent === t), 'Conferir item 4 com o vídeo', { timeout: 8000 });
  assert.equal(comentarios(), 2, 'comentário gravado sem falso conflito');
  assert.equal(posts.length, 1);
  registro('[08] atualização automática livre: rascunho mantido e confirmação aceita (decisão inalterada)');

  // 2) Outra sessão DEVOLVE uma ficha enquanto o revisor digita outra decisão: o texto fica, a confirmação exige reconferência.
  await page.getByRole('button', { name: 'Comentar', exact: true }).click();
  await area.fill('Segunda decisão do revisor');
  const p1 = (await env.req(url, 'GET', null, outro)).dados;
  const alvo = fichas.find(f => f.estado === 'verificado').escala_id;
  assert.equal((await env.req(url + '/acoes', 'POST', { acao: 'devolver', escala_id: alvo, texto: 'Rever ficha', versao: p1.versao }, outro)).status, 201);
  await page.waitForSelector('[data-reconferir*="|comentar|"]:not(.oculto)', { timeout: 12000 });
  await foto(page, '08-reconferencia-exigida');
  assert.equal(await area.inputValue(), 'Segunda decisão do revisor', 'texto não é apagado nem bloqueado');
  assert.equal(await confirmar.isDisabled(), true, 'confirmar bloqueado até reconferir');
  await confirmar.click({ force: true, timeout: 2000 }).catch(() => {});
  assert.equal(posts.length, 1, 'nenhuma requisição de gravação foi enviada');
  assert.equal(comentarios(), 2);
  // A decisão antiga, enviada com a versão antiga, é recusada pelo servidor (e nada é gravado).
  const velha = await env.req(url + '/acoes', 'POST', { acao: 'comentar', escala_id: alvo, texto: 'Segunda decisão do revisor', versao: p1.versao }, outro);
  assert.equal(velha.status, 409); assert.equal(velha.dados.codigo, 'W9_FASE2_PAINEL_DESATUALIZADO');
  assert.equal(comentarios(), 2);
  await marca.check();
  assert.equal(await confirmar.isDisabled(), false, 'reconferido: confirmação liberada');
  await confirmar.click();
  await page.waitForFunction(t => [...document.querySelectorAll('td')].some(td => td.textContent === t), 'Segunda decisão do revisor', { timeout: 8000 });
  assert.equal(comentarios(), 3);
  assert.equal(posts.length, 2);
  assert.deepEqual(dialogos, [], 'nenhum alerta de erro durante todo o fluxo');
  assert.deepEqual(erros, []);
  registro('[08] mudança relevante: aviso, texto preservado, confirmação bloqueada até reconferir; versão velha recusada 409');
});

// Resultados possíveis do logout remoto (P2-F2-07). A tela e os dados locais saem na hora em todos os casos.
const CASOS_LOGOUT = [
  { nome: 'HTTP 200', rota: r => r.continue(), aviso: /revogada no servidor/, confirmada: true, botao: false },
  { nome: 'HTTP 401', rota: r => r.fulfill({ status: 401, contentType: 'application/json', body: '{"erro":"Sessão inválida"}' }), aviso: /já não a reconhecia/, confirmada: false, botao: false },
  { nome: 'HTTP 403', rota: r => r.fulfill({ status: 403, contentType: 'application/json', body: '{"erro":"Proibido"}' }), aviso: /NÃO foi confirmada.*HTTP 403/, confirmada: false, botao: true },
  { nome: 'HTTP 500', rota: r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"erro":"Erro interno"}' }), aviso: /NÃO foi confirmada.*HTTP 500/, confirmada: false, botao: true },
  { nome: 'desconexão', rota: r => r.abort('connectionreset'), aviso: /NÃO foi confirmada.*sem comunicação/, confirmada: false, botao: true },
  { nome: 'sem resposta (prazo)', rota: () => new Promise(() => {}), aviso: /NÃO foi confirmada.*sem resposta em 5 s/, confirmada: false, botao: true, lento: true },
];
for (const c of CASOS_LOGOUT) {
  test('Tela 08 (P2-F2-07): logout com ' + c.nome + ' limpa a tela na hora e informa o estado real da revogação', async t => {
    const { env } = await cenario(t);
    const { ctx, page, token } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
    t.after(() => ctx.close());
    const tk = await token();
    await page.locator('tr.celula', { hasText: 'CTG Alfa' }).click();
    await page.waitForSelector('text=Revisão · Interpretação');
    let pedidos = 0;
    const tratador = async r => { pedidos++; return c.rota(r); };
    await page.route('**/api/logout', tratador);
    await page.click('#sair');
    // Imediatamente (com a revogação ainda pendente no caso "sem resposta"): nada da sessão fica na tela nem no armazenamento.
    await page.waitForSelector('#login');
    await semDadosNaTela(page, /CTG Alfa/, /CTG Beta/, /Revisor interpretacao/i);
    assert.equal(await page.locator('#usuario').textContent(), '');
    const area = page.locator('#login-aviso');
    await area.waitFor();
    await page.waitForFunction(re => new RegExp(re).test(document.querySelector('#login-aviso')?.textContent ?? ''), c.aviso.source, { timeout: c.lento ? 9000 : 4000 });
    registro(`[08] logout ${c.nome}: ` + (await area.textContent()));
    assert.equal(await page.locator('#revogar-de-novo').count(), c.botao ? 1 : 0);
    assert.equal(pedidos, 1);
    const noServidor = (await env.req('/api/fase2/revisao', 'GET', null, tk)).status;
    // Só o 200 chega ao servidor de verdade: nos demais a sessão continua válida lá, e a mensagem diz isso (não presume).
    assert.equal(noServidor, c.confirmada ? 401 : 200, 'estado real no servidor');
    await foto(page, '08-logout-' + c.nome.replace(/\W+/g, '-'));
    if (c.botao) {
      await page.unroute('**/api/logout', tratador);
      await page.click('#revogar-de-novo');
      await page.waitForFunction(() => /revogada no servidor/.test(document.querySelector('#login-aviso')?.textContent ?? ''), null, { timeout: 4000 });
      assert.equal((await env.req('/api/fase2/revisao', 'GET', null, tk)).status, 401, 'nova tentativa revogou de fato');
    }
  });
}

test('Telas 08, 09 e 16 (P2-F2-08): resposta atrasada após logout, revogação, 401 ou 403 não repovoa a tela', async t => {
  const { env, a } = await cenario(t);
  const casos = [
    ['logout', async (page) => { await page.click('#sair'); }],
    ['revogação', async (page, tk) => { assert.equal((await env.req('/api/logout', 'POST', null, tk)).status, 200); assert.equal(await chamarApi(page, 'fase2/revisao'), 401); }],
    ['403', async (page) => { await page.route(u => u.pathname === '/api/fase2/revisao', r => r.fulfill({ status: 403, contentType: 'application/json', body: '{"erro":"Sem autorização"}' })); assert.equal(await chamarApi(page, 'fase2/revisao'), 403); }],
  ];
  // Duas camadas: (1) a perda da sessão cancela as requisições em voo; (2) se o cancelamento falhar, a resposta que
  // chegar mesmo assim é descartada pela época da sessão. O 2º modo neutraliza AbortController.abort para provar a camada 2.
  for (const semCancelamento of [false, true]) for (const [nome, gatilho] of casos) {
    const rotulo = nome + (semCancelamento ? ' (cancelamento neutralizado)' : '');
    const { ctx, page, token, erros } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA, { pronto: semCancelamento ? pg => pg.addInitScript(() => { AbortController.prototype.abort = function () {}; }) : undefined });
    const ret = await reter(page, (u, r) => r.method() === 'GET' && u.pathname === '/api/fase2/revisao/' + a.id);
    const entregues = [], canceladas = [];
    page.on('response', r => { if (new URL(r.url()).pathname === '/api/fase2/revisao/' + a.id) entregues.push(r.status()); });
    page.on('requestfailed', r => { if (new URL(r.url()).pathname === '/api/fase2/revisao/' + a.id) canceladas.push(r.failure()?.errorText); });
    await page.locator('tr.celula', { hasText: 'CTG Alfa' }).click();
    assert.equal(await ret.pronto, 200, 'o servidor respondeu 200 com dados da apresentação');
    const tk = await token();
    await gatilho(page, tk);
    await page.waitForSelector('#login');
    await semDadosNaTela(page, /CTG Alfa/, /CTG Beta/);
    ret.liberar();
    await espera(1200);
    if (semCancelamento) assert.deepEqual(entregues, [200], 'sem cancelamento a resposta chega à página e é descartada pela época');
    else assert.ok(entregues.length + canceladas.length >= 1, 'a requisição foi cancelada ou a resposta chegou');
    await semDadosNaTela(page, /CTG Alfa/, /CTG Beta/, /Revisão · Interpretação/);
    if (!semCancelamento) assert.equal(await page.evaluate(() => globalThis.w9Diag().controles), 0, 'nenhuma requisição pendente');
    assert.deepEqual(erros, []);
    registro(`[08] resposta atrasada após ${rotulo}: entregues=${JSON.stringify(entregues)} canceladas=${JSON.stringify(canceladas)}; tela só com o login`);
    await ctx.close();
  }

  // Tela 16: leitura da configuração segurada; sai-se antes de ela chegar.
  let ret16;
  const r16 = await abrir(env, 'rodeio', 'coord', PIN_COORD, { esperar: false, pronto: async pg => { ret16 = await reter(pg, (u, r) => r.method() === 'GET' && u.pathname === '/api/fase2/configuracao'); } });
  t.after(() => r16.ctx.close());
  assert.equal(await ret16.pronto, 200);
  await r16.page.click('#sair');
  await r16.page.waitForSelector('#login');
  ret16.liberar(); await espera(1000);
  await semDadosNaTela(r16.page, /Organização do evento/, /Quesitos/);
  assert.equal(await r16.page.evaluate(() => globalThis.w9Diag().controles), 0);
  registro('[16] leitura atrasada após logout descartada');

  // Tela 09: fluxo ao vivo indisponível; a consulta de reserva é segurada e a pessoa sai antes de ela chegar.
  let ret09;
  const r09 = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { esperar: false, pronto: async pg => {
    await pg.route('**/api/fase2/coordenacao/ao-vivo', r => r.abort('connectionreset'));
    ret09 = await reter(pg, (u, r) => r.method() === 'GET' && u.pathname === '/api/fase2/coordenacao');
  } });
  t.after(() => r09.ctx.close());
  assert.equal(await ret09.pronto, 200);
  const depois = []; let saiu = false;
  r09.page.on('request', r => { if (saiu && new URL(r.url()).pathname.startsWith('/api/') && !r.url().endsWith('/api/logout')) depois.push(r.url()); });
  await r09.page.click('#sair'); saiu = true;
  await r09.page.waitForSelector('#login');
  ret09.liberar(); await espera(3000);
  await semDadosNaTela(r09.page, /CTG Alfa/, /CTG Beta/);
  assert.deepEqual(depois, [], 'nenhuma requisição autenticada depois do logout (sem reconexão)');
  registro('[09] consulta atrasada após logout descartada e sem reconexão');
});

test('Tela 16 (P2-F2-08): sessão perdida é detectada sem ação do usuário (verificação periódica) com 401 e 403', async t => {
  const env = await iniciar(t, { intervaloMs: 500 });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  for (const [nome, motivo] of [['401 (sessão revogada)', /Sessão inválida ou revogada/], ['403', /Sem autorização/]]) {
    const { ctx, page, token, erros } = await abrir(env, 'rodeio', 'coord', PIN_COORD, { ajustes: { vigiaMs: 500 } });
    t.after(() => ctx.close());
    assert.match(await page.locator('#conteudo').textContent(), /Organização do evento/);
    if (nome.startsWith('401')) assert.equal((await env.req('/api/logout', 'POST', null, await token())).status, 200);
    else await page.route(u => u.pathname === '/api/fase2/configuracao', r => r.fulfill({ status: 403, contentType: 'application/json', body: '{"erro":"Sem autorização"}' }));
    await page.waitForSelector('#login', { timeout: 6000 });
    await semDadosNaTela(page, /Organização do evento/, /Quesitos/);
    assert.match(await page.locator('#login .erro').textContent(), motivo);
    assert.deepEqual(await page.evaluate(() => { const d = globalThis.w9Diag(); return [d.timers, d.controles, d.sessaoPerdida]; }), [0, 0, true]);
    assert.deepEqual(erros, []);
    registro('[16] sessão perdida detectada pela verificação periódica: ' + nome);
    await foto(page, '16-sessao-perdida-' + nome.slice(0, 3));
  }
});

test('Tela 16 (P3-F2-17): formulário com versão de origem imutável, operação única, edições preservadas e leitura antiga descartada', async t => {
  const env = await iniciar(t, { intervaloMs: 500 });
  const { ctx, page, erros } = await abrir(env, 'rodeio', 'coord', PIN_COORD, { ajustes: { vigiaMs: 600000 } });
  t.after(() => ctx.close());
  const tempo = page.getByLabel('Tempo por grupo (min)');
  const versoes = () => env.db.prepare('SELECT versao FROM f2_config_evento ORDER BY versao').all().map(x => x.versao);
  await tempo.fill('20'); await tempo.dispatchEvent('change');
  await page.getByRole('button', { name: 'Criar configuração →' }).click();
  await page.waitForSelector('text=Versão 1 salva.');
  assert.deepEqual(versoes(), [1]);
  // Edição local (não salva) a partir da versão 1; outra sessão salva a versão 2 por baixo.
  await tempo.fill('25'); await tempo.dispatchEvent('change');
  const cfg1 = (await env.req('/api/fase2/configuracao', 'GET', null, env.tokens.coord)).dados;
  const outra = structuredClone(cfg1.config); outra.regras.tempoMinutos = 30;
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 1, config: outra }, env.tokens.coord)).status, 200);
  assert.deepEqual(versoes(), [1, 2]);
  // Salvar: a requisição fica pendente; durante ela o botão está desabilitado e um segundo clique não envia nada.
  const puts = []; let soltar; const porta = new Promise(r => { soltar = r; });
  await page.route('**/api/fase2/configuracao', async r => { if (r.request().method() === 'PUT') { puts.push(JSON.parse(r.request().postData())); await porta; } await r.continue(); });
  await page.click('#salvar');
  await page.waitForFunction(() => document.querySelector('#salvar')?.disabled === true);
  await page.click('#salvar', { force: true, timeout: 1500 }).catch(() => {});
  await espera(300);
  assert.equal(puts.length, 1, 'uma única gravação em andamento');
  assert.equal(puts[0].versao, 1, 'usa a versão que originou o formulário, não a global');
  soltar();
  await page.waitForSelector('#conflito');
  assert.match(await page.locator('#mensagem').textContent(), /Outra sessão salvou/);
  assert.equal(await tempo.inputValue(), '25', 'edições do usuário mantidas');
  assert.equal(await page.locator('#salvar').isDisabled(), true, 'salvar recusado até descartar');
  assert.deepEqual(versoes(), [1, 2], 'nada foi gravado pelo conflito');
  await foto(page, '16-conflito');
  await page.unroute('**/api/fase2/configuracao');

  // Leitura antiga: a 1ª leitura (versão 2) fica retida; a outra sessão salva a 3; um segundo "descartar" lê a 3 primeiro.
  const ret = await reter(page, (u, r) => r.method() === 'GET' && u.pathname === '/api/fase2/configuracao');
  await page.click('#descartar');
  assert.equal(await ret.pronto, 200);
  const outra3 = structuredClone(outra); outra3.regras.tempoMinutos = 35;
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 2, config: outra3 }, env.tokens.coord)).status, 200);
  await page.click('#descartar');
  await page.waitForFunction(() => /versão 3/.test(document.body.textContent), null, { timeout: 6000 });
  ret.liberar(); await espera(800);
  assert.match(await page.locator('#conteudo').textContent(), /versão 3/);
  assert.equal(await tempo.inputValue(), '35', 'a leitura antiga (versão 2) foi descartada');
  assert.equal(await page.locator('#conflito').count(), 0);
  assert.deepEqual(erros, []);
  registro('[16] formulário: versão de origem imutável, conflito sem perda, leitura antiga descartada');
});

// Indicador do topo da tela 09 registrado a cada mudança, para provar o que a pessoa chegou a ver.
const registrarIndicador = page => page.addInitScript(() => {
  globalThis.__ind = [];
  const reg = () => { const t = document.querySelector('#conexao')?.textContent; if (t && globalThis.__ind.at(-1) !== t) globalThis.__ind.push(t); };
  new MutationObserver(reg).observe(document, { subtree: true, childList: true, characterData: true });
});

test('Tela 09 (P3-F2-12): silêncio sem fechar a conexão derruba e reconecta; "ao vivo" só com painel válido', async t => {
  const { env, a } = await cenario(t, { batidaMs: 1000 });
  assert.equal((await env.req('/api/fase2/tablado/' + a.id, 'POST', { acao: 'iniciar' }, env.tokens.coord)).status, 201);
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: { semSinalMs: 2000, silencioMs: 4000 }, pronto: registrarIndicador });
  t.after(() => ctx.close());
  await page.waitForSelector('text=ao vivo');
  const indicador = () => page.locator('#conexao').textContent();
  assert.equal(env.f2.fluxos.size, 1);
  const antigo = [...env.f2.fluxos][0];
  // O servidor para de enviar, mas a conexão TCP continua aberta (nem batida nem painel).
  clearInterval(antigo.timer);
  await page.waitForFunction(() => /sem contato do servidor/.test(document.querySelector('#conexao')?.textContent ?? ''), null, { timeout: 8000 });
  registro('[09] silêncio: ' + await indicador());
  assert.equal(await page.locator('#relogio').evaluate(el => el.classList.contains('desatualizado')), true, 'relógio marcado como estimado');
  // O vigia (4 s) derruba a conexão pendurada; o servidor vê o cliente sair e há uma conexão nova.
  await page.waitForFunction(() => /ao vivo/.test(document.querySelector('#conexao')?.textContent ?? ''), null, { timeout: 20000 });
  assert.equal(env.f2.fluxos.size, 1);
  assert.notEqual([...env.f2.fluxos][0], antigo, 'a conexão antiga foi encerrada e outra foi aberta');
  assert.equal(antigo.motivo, 'cliente desconectou');
  assert.equal(await page.locator('#relogio').evaluate(el => el.classList.contains('desatualizado')), false, 'relógio volta a ser oficial após o painel novo');
  const vistos = await page.evaluate(() => globalThis.__ind);
  registro('[09] indicadores vistos: ' + JSON.stringify(vistos));
  assert.ok(vistos.some(x => /sem contato do servidor/.test(x)) && vistos.some(x => /reconectando|conectando/.test(x)));
  assert.deepEqual(erros, []);
  await foto(page, '09-recuperado');
});

test('Tela 09 (P3-F2-12 e P3-F2-18): conexão sem painel válido nunca mostra "ao vivo"; reconexões não acumulam controles', async t => {
  const { env } = await cenario(t, { batidaMs: 1000 });
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: { semSinalMs: 2000, silencioMs: 4000 }, esperar: false, pronto: async pg => {
    await registrarIndicador(pg);
    // Cabeçalhos 200 e batida, depois um "painel" inválido: a conexão foi estabelecida, mas não há painel de verdade.
    await pg.route('**/api/fase2/coordenacao/ao-vivo', r => r.fulfill({ status: 200, contentType: 'text/event-stream', body: ': ativo\n\nevent: painel\ndata: {"versao":"x"}\n\n' }));
  } });
  t.after(() => ctx.close());
  let conexoes = 0; page.on('request', r => { if (r.url().endsWith('/ao-vivo')) conexoes++; });
  await page.waitForFunction(() => document.querySelector('#conexao'));
  const amostras = [];
  for (let i = 0; i < 12; i++) { await espera(500); amostras.push(await page.evaluate(() => globalThis.w9Diag().controles)); }
  const vistos = await page.evaluate(() => globalThis.__ind);
  registro('[09] sem painel válido, indicadores: ' + JSON.stringify(vistos) + ' · conexões: ' + conexoes + ' · controles: ' + amostras);
  assert.ok(conexoes >= 3, 'houve reconexões repetidas: ' + conexoes);
  assert.ok(!vistos.some(x => /ao vivo/.test(x)), 'nunca mostrou "ao vivo" sem painel válido');
  assert.ok(vistos.some(x => /aguardando painel/.test(x)), 'mostrou "conectado · aguardando painel"');
  assert.ok(Math.max(...amostras) <= 3, 'controles não acumulam: ' + amostras);
  await page.unroute('**/api/fase2/coordenacao/ao-vivo');
  await page.waitForFunction(() => /ao vivo/.test(document.querySelector('#conexao')?.textContent ?? ''), null, { timeout: 20000 });

  // Reconexões reais repetidas (o servidor derruba cada fluxo): sem crescimento de controles nem de fluxos.
  const base = await page.evaluate(() => globalThis.w9Diag().controles);
  const serie = [base];
  for (let i = 0; i < 6; i++) {
    const antes = [...env.f2.fluxos][0];
    antes.fim('teste de reconexão');
    await page.waitForFunction(() => /ao vivo/.test(document.querySelector('#conexao')?.textContent ?? ''), null, { timeout: 15000 });
    for (let k = 0; k < 40 && ([...env.f2.fluxos][0] === antes || !env.f2.fluxos.size); k++) await espera(100);
    serie.push(await page.evaluate(() => globalThis.w9Diag().controles));
    assert.equal(env.f2.fluxos.size, 1, 'no servidor há um único fluxo');
  }
  registro('[09] controles durante 6 reconexões reais: ' + serie);
  assert.ok(Math.max(...serie) <= base + 1 && serie.at(-1) === base, 'sem crescimento: ' + serie);
  assert.deepEqual(erros, []);
});

test('Tela 08: sessão revogada limpa a tela; "Sair" revoga o token no servidor', async t => {
  const { env } = await cenario(t);
  const { ctx, page, token } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
  t.after(() => ctx.close());
  const tk = await token();
  assert.equal((await env.req('/api/logout', 'POST', null, tk)).status, 200); // revogada por fora (outro dispositivo/admin)
  await page.waitForSelector('#login', { timeout: 8000 });
  assert.deepEqual(await page.locator('#conteudo').evaluate(el => [...el.children].map(c => c.id)), ['login'], 'só o formulário de login');
  assert.equal(await page.locator('#usuario').textContent(), '');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('w9-fase2-sessao')), null);
  registro('[08] sessão revogada: tela limpa e login exibido');
  await foto(page, '08-sessao-revogada');

  const n = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
  t.after(() => n.ctx.close());
  const tk2 = await n.token();
  assert.equal((await env.req('/api/fase2/revisao', 'GET', null, tk2)).status, 200);
  await n.page.click('#sair');
  await n.page.waitForFunction(() => /revogada no servidor/.test(document.querySelector('#login-aviso')?.textContent ?? '')); // o login aparece antes: a revogação é confirmada depois
  assert.equal((await env.req('/api/fase2/revisao', 'GET', null, tk2)).status, 401);
  registro('[08] botão Sair: token antigo recebe 401');
});

test('Tela 09: painel ao vivo, classificação demonstrativa e relógio desatualizado sem contato', async t => {
  const { env, a } = await cenario(t);
  const { ctx, page } = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  await page.waitForSelector('text=ao vivo');
  assert.equal((await env.req('/api/fase2/tablado/' + a.id, 'POST', { acao: 'iniciar' }, env.tokens.coord)).status, 201);
  await page.waitForSelector('#relogio');
  await espera(1500);
  assert.equal(await page.locator('#relogio').evaluate(el => el.classList.contains('desatualizado')), false);
  const texto = await page.locator('#conteudo').textContent();
  assert.match(texto, /demonstrativ/i); assert.match(texto, /REG não registrado/); assert.match(texto, /0 prontas para homologar/);
  assert.equal(await page.getByRole('button', { name: 'Homologar →' }).isDisabled(), true);
  await foto(page, '09-ao-vivo');
  // O servidor para de enviar (sem fechar a conexão): depois de 20 s o relógio vira "estimado".
  for (const f of env.f2.fluxos) clearInterval(f.timer);
  await page.waitForFunction(() => document.querySelector('#relogio')?.classList.contains('desatualizado'), null, { timeout: 30000 });
  const aviso = await page.locator('#relogio-aviso').textContent();
  registro('[09] sem contato: ' + aviso);
  assert.match(aviso, /sem confirmação do servidor/);
  assert.match(await page.locator('#conexao').textContent(), /sem contato do servidor/);
  await foto(page, '09-relogio-desatualizado');
});

test('Tela 09 (auditoria da23173, 01): o TPO é sugestão; só desconta depois que a coordenação confirma, e pode ser afastado com motivo', async t => {
  const { env, a, b } = await cenario(t, { intervaloMs: 300 });
  dancou(env.db, a, 1265); dancou(env.db, b, 1190);
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  await page.waitForSelector('text=ao vivo');
  const cartao = page.locator(`#tpo [data-tpo="${a.id}"]`), dialogo = page.locator('#dialogo');
  const linhaAlfa = () => page.locator('#conteudo table').nth(1).locator('tr', { hasText: 'CTG Alfa' });
  const total = async () => Number((await linhaAlfa().locator('td').nth(2).textContent()).replace(',', '.'));
  const cheia = await total();
  assert.equal(await page.locator('#tpo [data-tpo]').count(), 1, 'quem dançou dentro do tempo não aparece');
  assert.match(await cartao.textContent(), /Dançou 21:05 para um limite de 20:00: sugestão de −2,000/);
  assert.match(await linhaAlfa().textContent(), /TPO sugerido −2,000, não descontado/);
  assert.match(await page.locator('#tpo').textContent(), /sem confirmação da coordenação, nada é descontado/);
  await foto(page, '09-tpo-sugerido');

  // Voltar não grava nada.
  await cartao.getByRole('button', { name: 'Confirmar desconto' }).click();
  assert.match(await dialogo.textContent(), /Descontar 2,000 de CTG Alfa/);
  await page.click('#dialogo-voltar');
  assert.equal(await dialogo.count(), 0);
  // O que está sendo digitado sobrevive às atualizações do painel.
  await cartao.getByRole('button', { name: 'Confirmar desconto' }).click();
  await dialogo.locator('textarea').fill('Conferido no vídeo');
  const antes = env.db.prepare("SELECT count(*) n FROM f2_tpo_decisao").get().n;
  assert.equal((await env.req('/api/fase2/tablado/' + (await novaApresentacao(env, 'CTG Gama (fictício)')).id, 'POST', { acao: 'iniciar' }, env.tokens.coord)).status, 201);
  await page.waitForSelector('#relogio');
  assert.equal(await dialogo.locator('textarea').inputValue(), 'Conferido no vídeo'); assert.equal(antes, 0);
  await foto(page, '09-tpo-dialogo');
  await page.click('#dialogo-confirmar');
  await page.waitForFunction(id => document.querySelector(`#tpo [data-tpo="${id}"]`)?.textContent.includes('Desconto confirmado por'), a.id);
  assert.equal(await dialogo.count(), 0);
  assert.equal(Math.round((cheia - await total()) * 1000), 2000);
  assert.match(await cartao.textContent(), /Motivo: Conferido no vídeo/);

  // Afastar exige motivo (o navegador não envia vazio) e devolve os pontos.
  await cartao.getByRole('button', { name: 'Afastar desconto' }).click();
  await page.click('#dialogo-confirmar');
  assert.equal(await dialogo.count(), 1, 'sem motivo não envia');
  await dialogo.locator('textarea').fill('Falha no som parou o grupo');
  await page.click('#dialogo-confirmar');
  await page.waitForFunction(id => document.querySelector(`#tpo [data-tpo="${id}"]`)?.textContent.includes('Desconto afastado por'), a.id);
  assert.equal(await total(), cheia);
  await foto(page, '09-tpo-afastado');

  // Decisão concorrente: a tela mostra a recusa do servidor, sem fechar a caixa nem perder o texto.
  await cartao.getByRole('button', { name: 'Confirmar desconto' }).click();
  await dialogo.locator('textarea').fill('Vídeo revisto');
  await page.route('**/tpo', r => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ erro: 'O tempo ou a decisão desta apresentação mudou' }) }));
  await page.click('#dialogo-confirmar');
  await page.waitForFunction(() => /mudou/.test(document.querySelector('#dialogo .erro')?.textContent ?? ''));
  assert.equal(await dialogo.locator('textarea').inputValue(), 'Vídeo revisto');
  // Sessão perdida fecha a caixa junto com a tela.
  await page.evaluate(() => import('/fase2/comum.js').then(m => m.perderSessao('teste')));
  await page.waitForSelector('#login');
  assert.equal(await dialogo.count(), 0); assert.deepEqual(erros, []);
});

test('Tela 09 (auditoria da23173, 05): encerrar pede confirmação com o tempo do toque, e o tempo encerrado pode ser corrigido, retomado ou anulado', async t => {
  const { env, a } = await cenario(t, { intervaloMs: 300 });
  const acoes = () => env.db.prepare('SELECT acao FROM f2_tablado WHERE apresentacao_id=? ORDER BY ciclo, rowid').all(a.id).map(x => x.acao).join(' ');
  env.db.prepare("INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,usuario_id,em) VALUES('i','demo',?,1,'iniciar','coord',?)").run(a.id, new Date(Date.now() - 1190e3).toISOString());
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  const dialogos = []; page.on('dialog', d => { dialogos.push(d.message()); d.dismiss(); });
  await page.waitForSelector('#relogio');
  const dialogo = page.locator('#dialogo'), encerrar = page.locator('main, #conteudo').getByRole('button', { name: 'Encerrar apresentação' }).first();
  // Um clique só abre a caixa, com o foco em "Voltar": Enter por engano não encerra.
  await encerrar.click();
  assert.match(await dialogo.textContent(), /Encerrar CTG Alfa \(fictício\) em 19:5\d\?/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'dialogo-voltar');
  await foto(page, '09-encerrar-confirmacao');
  await page.keyboard.press('Enter');
  assert.equal(await dialogo.count(), 0); assert.equal(acoes(), 'iniciar', 'o cronômetro continua');
  // Confirmação demorada: vale o toque (antes de 20:00), não os 12 s seguintes.
  await encerrar.click();
  const visto = (await dialogo.locator('h2').textContent()).match(/em (\d+):(\d+)/), segundosVistos = Number(visto[1]) * 60 + Number(visto[2]);
  await espera(12000);
  await page.click('#dialogo-confirmar');
  await page.waitForFunction(() => !document.querySelector('#dialogo') && !document.querySelector('#relogio'));
  const linha = async () => (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados.mapa.find(x => x.apresentacao_id === a.id).tablado;
  let l = await linha();
  assert.equal(l.segundos, segundosVistos, 'grava exatamente o tempo mostrado na caixa'); assert.equal(l.tpoSugerido, 0);
  // O toque foi avisado na hora: os 12 s de leitura da caixa não geram ressalva.
  assert.equal(l.ressalva, undefined); assert.equal(await page.locator('.t-conferir').count(), 0);

  // Corrigir: tempo inválido não sai do navegador; o válido vira novo registro com motivo.
  await page.locator('#conteudo td.celula', { hasText: 'CTG Alfa' }).first().click();
  const cartao = page.locator('#correcao');
  await cartao.getByRole('button', { name: 'Corrigir tempo' }).click();
  await dialogo.locator('input[name=tempo]').fill('21:75'); await dialogo.locator('textarea').fill('Vídeo oficial');
  await page.click('#dialogo-confirmar');
  assert.equal(await dialogo.count(), 1); assert.equal(acoes(), 'iniciar encerrar');
  await dialogo.locator('input[name=tempo]').fill('21:05');
  await foto(page, '09-corrigir-tempo');
  await page.click('#dialogo-confirmar');
  await page.waitForFunction(() => /encerrado em 21:05/.test(document.querySelector('#correcao')?.textContent ?? ''));
  assert.match(await cartao.textContent(), /Tempo corrigido\. Motivo: Vídeo oficial/);
  assert.match(await page.locator('#tpo').textContent(), /Dançou 21:05/);
  l = await linha(); assert.equal(l.segundos, 1265); assert.equal(l.tpo.estado, 'pendente');

  await cartao.getByRole('button', { name: 'Retomar cronômetro' }).click();
  await dialogo.locator('textarea').fill('Encerrado antes da hora'); await page.click('#dialogo-confirmar');
  await page.waitForSelector('#relogio');
  assert.equal((await linha()).estado, 'em_curso');
  await encerrar.click(); await page.click('#dialogo-confirmar');
  await page.waitForSelector('#correcao');
  await cartao.getByRole('button', { name: 'Anular tempo' }).click();
  await dialogo.locator('textarea').fill('Era outro grupo'); await page.click('#dialogo-confirmar');
  await page.waitForSelector('text=Iniciar CTG Alfa');
  assert.equal((await linha()).estado, 'cancelado');
  assert.equal(acoes(), 'iniciar encerrar cancelar iniciar encerrar cancelar iniciar encerrar cancelar');
  assert.deepEqual(dialogos, [], 'sem prompt() nem alert()'); assert.deepEqual(erros, []);
});

// Reauditoria do PR 24 (05): duas telas da coordenação abertas ao mesmo tempo e rede lenta.
test('Tela 09 (reauditoria do PR 24, 05): confirmação aberta antes da retomada é recusada, e o atraso da rede não entra no tempo', async t => {
  const { env, a } = await cenario(t, { intervaloMs: 300 });
  const acoes = () => env.db.prepare('SELECT ciclo, acao FROM f2_tablado WHERE apresentacao_id=? ORDER BY ciclo, rowid').all(a.id).map(x => x.ciclo + x.acao).join(' ');
  env.db.prepare("INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,usuario_id,em) VALUES('i','demo',?,1,'iniciar','coord',?)").run(a.id, new Date(Date.now() - 1100e3).toISOString());
  const telas = await Promise.all([1, 2].map(() => abrir(env, 'coordenacao', 'coord', PIN_COORD)));
  t.after(() => Promise.all(telas.map(x => x.ctx.close())));
  const [p1, p2] = telas.map(x => x.page), botao = (p, nome) => p.locator('#conteudo').getByRole('button', { name: nome }).first();
  const recusada = async () => { await p1.click('#dialogo-confirmar'); await p1.waitForFunction(() => /Outra tela mudou o cronômetro/.test(document.querySelector('#dialogo .erro')?.textContent ?? '')); };
  for (const p of [p1, p2]) await p.waitForSelector('#relogio');

  await botao(p1, 'Encerrar apresentação').click();
  await botao(p2, 'Encerrar apresentação').click(); await p2.click('#dialogo-confirmar');
  await p2.waitForFunction(() => !document.querySelector('#relogio'));
  await p2.locator('#conteudo td.celula', { hasText: 'CTG Alfa' }).first().click();
  await p2.locator('#correcao').getByRole('button', { name: 'Retomar cronômetro' }).click();
  await p2.locator('#dialogo textarea').fill('Encerrado antes da hora'); await p2.click('#dialogo-confirmar');
  await p2.waitForSelector('#relogio');
  await recusada();
  await foto(p1, '09-confirmacao-antiga-recusada');
  assert.equal(acoes(), '1iniciar 1encerrar 1cancelar 2iniciar', 'o ciclo retomado continua');

  // O mesmo com "Cancelar cronômetro": a caixa do ciclo 2 não descarta o ciclo 3.
  await p1.click('#dialogo-voltar');
  await botao(p1, 'Cancelar cronômetro').click(); await p1.locator('#dialogo textarea').fill('Grupo errado');
  const visto = await cronometroVisto(env), tab = b => env.req('/api/fase2/tablado/' + a.id, 'POST', b, env.tokens.coord), fim = await tab({ acao: 'encerrar', ...visto });
  assert.equal(fim.status, 201); assert.equal((await tab({ acao: 'retomar', encerramento: fim.dados.id, justificativa: 'Ainda dançando' })).status, 201);
  await recusada();
  assert.equal(await p1.locator('#dialogo textarea').inputValue(), 'Grupo errado', 'o motivo digitado não se perde');
  assert.equal(acoes(), '1iniciar 1encerrar 1cancelar 2iniciar 2encerrar 2cancelar 3iniciar');
  await p1.click('#dialogo-voltar');

  // Rede lenta: o pedido leva 8 s para chegar. Vale o tempo mostrado na caixa, sem somar a espera.
  await p1.route('**/api/fase2/tablado/*', async r => { await espera(8000); await r.continue(); });
  await botao(p1, 'Encerrar apresentação').click();
  const h2 = (await p1.locator('#dialogo h2').textContent()).match(/em (\d+):(\d+)/), segundos = Number(h2[1]) * 60 + Number(h2[2]);
  await p1.click('#dialogo-confirmar');
  await p1.waitForFunction(() => !document.querySelector('#dialogo') && !document.querySelector('#relogio'));
  const l = (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados.mapa.find(x => x.apresentacao_id === a.id).tablado;
  assert.equal(l.estado, 'encerrado'); assert.equal(l.segundos, segundos, 'o atraso de 8 s não entrou');
  // Terceira rodada (05): o aviso do toque também levou 8 s, então o servidor não pôde conferir. O tempo vale e a tela diz isso.
  assert.match(l.ressalva, /o aviso do toque chegou (9|1\d) s depois/);
  await p1.unroute('**/api/fase2/tablado/*');
  assert.equal(await p1.locator('#conteudo .t-conferir').count(), 1);
  await p1.locator('#conteudo td.celula', { hasText: 'CTG Alfa' }).first().click();
  assert.match(await p1.locator('#correcao .ressalva').textContent(), /não conferido pelo servidor.*Confira por outro registro/);
  await foto(p1, '09-tempo-com-ressalva');
  // A pessoa conferiu e assume o mesmo tempo: a ressalva sai e o motivo fica.
  await p1.locator('#correcao').getByRole('button', { name: 'Corrigir tempo' }).click();
  await p1.locator('#dialogo input[name=tempo]').fill(`${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`);
  await p1.locator('#dialogo textarea').fill('Conferido com a mesa'); await p1.click('#dialogo-confirmar');
  await p1.waitForFunction(() => /Motivo: Conferido com a mesa/.test(document.querySelector('#correcao')?.textContent ?? ''));
  assert.equal(await p1.locator('.ressalva').count(), 0); assert.equal(await p1.locator('.t-conferir').count(), 0);
  for (const x of telas) assert.deepEqual(x.erros, []);
});

// Quarta rodada do PR 24 (05): sem o aviso do toque o servidor não confere o tempo. A tela não deixa a confirmação passar na frente dele.
test('Tela 09 (quarta rodada, 05): a confirmação espera o aviso do toque; sem ele o tempo sai com ressalva; voltar durante a espera não encerra', async t => {
  const { env, a } = await cenario(t, { intervaloMs: 300 });
  const acoes = () => env.db.prepare('SELECT acao FROM f2_tablado WHERE apresentacao_id=? ORDER BY ciclo, rowid').all(a.id).map(x => x.acao).join(' ');
  const linha = async () => (await env.req('/api/fase2/coordenacao', 'GET', null, env.tokens.coord)).dados.mapa.find(x => x.apresentacao_id === a.id).tablado;
  const auditoria = () => JSON.parse(env.db.prepare("SELECT depois FROM auditoria WHERE acao='f2_tablado_encerrar' ORDER BY id DESC LIMIT 1").get().depois);
  env.db.prepare("INSERT INTO f2_tablado(id,evento_id,apresentacao_id,ciclo,acao,usuario_id,em) VALUES('i','demo',?,1,'iniciar','coord',?)").run(a.id, new Date(Date.now() - 600e3).toISOString());
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  const botao = nome => page.locator('#conteudo').getByRole('button', { name: nome }).first(), entregues = [];
  let aviso = 'lento';
  await page.route('**/api/fase2/tablado/*', async r => {
    const { acao } = r.request().postDataJSON();
    if (acao === 'tocar' && aviso === 'perdido') return r.abort();
    if (acao === 'tocar' && aviso === 'mudo') return; // nunca é respondido
    if (acao === 'tocar') await espera(1500);
    entregues.push(acao); await r.continue();
  });
  const confirmar = async () => { await botao('Encerrar apresentação').click(); const t0 = Date.now(); await page.click('#dialogo-confirmar'); return t0; };
  const encerrou = () => page.waitForFunction(() => !document.querySelector('#dialogo') && !document.querySelector('#relogio'));
  const retomar = async () => {
    await page.locator('#conteudo td.celula', { hasText: 'CTG Alfa' }).first().click();
    await page.locator('#correcao').getByRole('button', { name: 'Retomar cronômetro' }).click();
    await page.locator('#dialogo textarea').fill('Teste'); await page.click('#dialogo-confirmar'); await page.waitForSelector('#relogio');
  };
  await page.waitForSelector('#relogio');

  // Aviso lento e a pessoa volta durante a espera: nada é enviado e o cronômetro segue.
  await confirmar(); assert.equal(await page.locator('#dialogo-confirmar').isDisabled(), true, 'um envio por vez'); await page.click('#dialogo-voltar');
  await espera(2500);
  assert.deepEqual(entregues, ['tocar']); assert.equal(acoes(), 'iniciar'); assert.equal(await page.locator('#relogio').count(), 1);

  // Aviso lento e confirmação imediata: a confirmação sai depois do aviso, e o tempo sai conferido.
  await confirmar(); await encerrou();
  assert.deepEqual(entregues.splice(0), ['tocar', 'tocar', 'encerrar'], 'o aviso chega antes da confirmação');
  let l = await linha(), aud = auditoria();
  assert.equal(l.estado, 'encerrado'); assert.equal(l.ressalva, undefined); assert.equal(aud.conferido, true); assert.ok(aud.toqueAposMs >= 1400 && aud.toqueAposMs < 3000, JSON.stringify(aud));
  assert.equal(await page.locator('#conteudo .t-conferir').count(), 0);

  // Aviso perdido e confirmação imediata (menos de 3 s): vale o tempo, com a ressalva na tela.
  await retomar(); entregues.length = 0; aviso = 'perdido'; await confirmar(); await encerrou();
  l = await linha(); aud = auditoria();
  assert.deepEqual(entregues, ['encerrar']); assert.ok(aud.recebidoAposMs < 3000, JSON.stringify(aud)); assert.equal(aud.conferido, false); assert.equal(aud.toqueAposMs, null);
  assert.match(l.ressalva, /o aviso do toque não chegou e a confirmação veio [1-3] s depois\./); assert.equal(l.segundos, Math.floor(aud.tempoMs / 1000)); assert.equal(l.tpoSugerido, 0);
  await page.waitForSelector('#conteudo .t-conferir'); await foto(page, '09-aviso-perdido');

  // Aviso sem resposta nenhuma: a espera tem limite (4 s depois do toque) e a pessoa não fica presa.
  await retomar(); entregues.length = 0; aviso = 'mudo'; const t0 = await confirmar(); await encerrou(); const levou = Date.now() - t0;
  assert.ok(levou >= 3500 && levou < 9000, 'a espera acaba sozinha: ' + levou + ' ms'); assert.deepEqual(entregues, ['encerrar']);
  l = await linha(); assert.match(l.ressalva, /o aviso do toque não chegou e a confirmação veio [4-7] s depois\./);
  assert.deepEqual(erros, []);
});

// Achado 03: quando o PostgreSQL cai o processo sai e volta; nesse intervalo quem responde é o proxy, com uma página e não JSON.
test('Telas das fases 1 e 2 (auditoria da23173, 03): resposta do proxy enquanto o servidor reinicia vira aviso claro, e a seguinte funciona', async t => {
  const { env } = await cenario(t);
  for (const { rotulo, caminho, aviso, dentro } of [
    { rotulo: 'fase 1', caminho: '/', aviso: /Servidor indisponível no momento\. Preserve a cópia local/, dentro: '#painel' },
    { rotulo: 'fase 2', caminho: '/fase2/coordenacao', aviso: /Servidor indisponível no momento\. Aguarde/, dentro: '#conteudo' },
  ]) {
    const ctx = await navegador.newContext({ serviceWorkers: 'block' }), page = await ctx.newPage();
    t.after(() => ctx.close());
    // O Traefik responde 404 enquanto o container está parado (some a rota) e 502 enquanto o processo ainda não escuta.
    const doProxy = [{ status: 404, body: '404 page not found\n' }, { status: 502, body: 'Bad Gateway' }]; let fora = 0;
    await page.route('**/api/login', r => fora < doProxy.length ? r.fulfill({ contentType: 'text/plain; charset=utf-8', ...doProxy[fora] }) : r.continue());
    await page.goto(env.base + caminho);
    const entrar = async () => { for (const [n, v] of [['evento', 'demo'], ['login', 'coord'], ['pin', PIN_COORD]]) await page.fill(`#login input[name=${n}]`, v); await page.click('#login button[type=submit], #login form button'); };
    for (; fora < doProxy.length; fora++) {
      await page.evaluate(() => document.querySelectorAll('.erro, #erro, #mensagem').forEach(e => { e.textContent = ''; }));
      await entrar();
      await page.getByText(aviso).waitFor({ timeout: 5000 });
      assert.doesNotMatch(await page.locator('body').innerText(), /JSON|Unexpected|Bad Gateway|not found|Falha 4/, rotulo);
    }
    await entrar();
    await page.waitForSelector(dentro + ':not([hidden])', { timeout: 10000 });
    await page.waitForFunction(() => { const l = document.querySelector('#login'); return !l || l.hidden; });
  }
});

// Foto só da parte visível: a de página inteira mexe na janela do Chromium, a rolagem volta sozinha no desenho seguinte e o próximo toque erra o botão.
const fotoVisivel = async (page, alvo, nome) => { await alvo.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(EVID, nome + '.png') }); };
// A tela da fase 1 (/) com a ficha de um avaliador aberta, como ele chega nela: entra e toca na ficha da lista.
async function abrirFicha(t, env, login, pin, grupo) {
  const ctx = await navegador.newContext({ viewport: { width: 1024, height: 900 } }), page = await ctx.newPage(), erros = [];
  t.after(() => ctx.close());
  page.on('pageerror', e => erros.push(e.message)); page.on('dialog', d => d.accept());
  await page.goto(env.base + '/');
  for (const [n, v] of [['evento', 'demo'], ['login', login], ['pin', pin]]) await page.fill(`#login input[name=${n}]`, v);
  await page.click('#login form button');
  await page.locator('#lista button', { hasText: grupo }).first().click();
  await page.waitForSelector('#ficha:not([hidden])');
  return { page, erros };
}
// Toca de novo na ficha que já está aberta. A tela ignora o toque enquanto a ação anterior não termina, e tudo o que a ficha mostra já estava
// lá antes: a espera é por um texto que só a ficha recarregada escreve.
async function reabrirFicha(page, grupo, onde, texto) {
  await page.waitForSelector('#salvar:not([disabled])', { state: 'attached' });
  await page.locator('#lista button', { hasText: grupo }).first().click();
  await page.waitForFunction(([o, t]) => document.querySelector(o).textContent.startsWith(t), [onde, texto]);
}

// Achado 12: pelo painel oficial de Harmonia não há ganho por formações propostas quando a mesma ficha desconta má disposição. A tela
// lembra disso enquanto a ficha é preenchida; quem recusa é o servidor, e o valor só muda se quem avalia mudar.
test('Tela da fase 1 (auditoria da23173, 12): na Harmonia o limite da valorização aparece na hora e o servidor não aceita valor acima dele', async t => {
  const itens = ['Má disposição do grupo de dança na sala', 'Erro de Par', 'Outros'].map(item => ({ item, pesos: [.02] }));
  const dancas = Object.fromEntries(Object.entries(catalogo).map(([n, f]) => [n, { ...f, harmonia: itens }]));
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas }) });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  await novaApresentacao(env, 'CTG Alfa (fictício)');
  const { page, erros } = await abrirFicha(t, env, 'h1', pins[3], 'CTG Alfa');
  const aviso = page.locator('#campos .aviso'), estado = i => page.locator('#campos article').nth(i).locator('.estado');
  const descontar = async i => { await page.locator('#campos article').nth(i).locator('.pesos button').first().click(); await page.locator('#campos article').nth(i).locator('textarea').fill('Descrição do desconto'); };
  assert.equal(await aviso.textContent(), '');
  await page.fill('.valorizacao', '0.03');
  await page.fill('.justBonus', 'Evolução clara das figuras');
  await page.fill('#parecer', 'Parecer sintético');
  assert.equal(await aviso.textContent(), '', 'sem desconto não há o que avisar');

  await descontar(1);
  assert.match(await aviso.textContent(), /^Há desconto por erro individual ou de par: se foi nas figuras valorizadas/);
  await descontar(0);
  assert.match(await aviso.textContent(), /^Com desconto em “Má disposição do grupo de dança na sala”, a valorização vai só até 0,015.*Há desconto por erro individual/);
  await estado(2).selectOption('zero');
  await fotoVisivel(page, aviso, '12-harmonia-aviso');
  assert.equal(await page.inputValue('.valorizacao'), '0.03', 'a tela não mexe no valor de quem avalia');

  // O servidor recusa com o motivo, e a cópia do aparelho continua guardada.
  await page.click('#enviar');
  await page.waitForFunction(() => /até 0,015/.test(document.querySelector('#msg').textContent));
  assert.match(await page.locator('#msg').textContent(), /Reduza a valorização ou reveja o desconto\. A ficha continua guardada neste aparelho\./);
  assert.equal(env.db.prepare('SELECT count(*) AS n FROM registro_enviado').get().n, 0);
  await fotoVisivel(page, page.locator('#msg'), '12-harmonia-recusa');

  // Reaberta, a ficha volta com o aviso; tirar o desconto apaga o aviso daquele item; dentro do limite o envio passa.
  await page.fill('.valorizacao', '0.015');
  await estado(1).selectOption('zero');
  assert.match(await aviso.textContent(), /até 0,015/); assert.doesNotMatch(await aviso.textContent(), /erro individual/);
  await page.click('#salvar');
  await page.waitForFunction(() => document.querySelector('#msg').textContent === 'Rascunho salvo.');
  await reabrirFicha(page, 'CTG Alfa', '#nota', 'Prévia do rascunho');
  assert.match(await aviso.textContent(), /até 0,015/);
  await page.click('#enviar');
  await page.waitForFunction(() => document.querySelector('#msg').textContent === 'Ficha enviada.');
  assert.match(await page.locator('#nota').textContent(), /^Nota enviada: 1,995$/);
  assert.deepEqual(erros, []);
});

// Achado 13: para a pilcha o regulamento só dá o teto de 2 pontos, e os resultados oficiais trazem descontos como 0,002 e 0,030. A lista fixa
// do protótipo (0,050 a 2,000) não deixava lançar nenhum deles e já vinha com 0,050 escolhido.
test('Tela da fase 1 (auditoria da23173, 13): na Indumentária o desconto da pilcha é digitado, começa em branco e aceita milésimos', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  await novaApresentacao(env, 'CTG Alfa (fictício)');
  const { page, erros } = await abrirFicha(t, env, 'indumentaria', pins[8], 'CTG Alfa');
  const pilcha = page.locator('#fiscalizacao'), valor = pilcha.locator('.peso'), nota = page.locator('#nota');
  // A mensagem do toque anterior sai antes: a espera vale para a resposta deste toque.
  const tocar = async (botao, texto) => {
    await page.evaluate(() => { document.querySelector('#msg').textContent = ''; });
    await page.click(botao); await page.waitForFunction(t => document.querySelector('#msg').textContent.startsWith(t), texto);
  };
  for (const [i, v] of ['3', '2', '3', '2'].entries()) await page.locator('.criterio-complementar .valor').nth(i).fill(v);
  await page.fill('#parecer', 'Parecer sintético');
  await pilcha.getByRole('button', { name: 'Adicionar ocorrência' }).click();
  assert.equal(await valor.inputValue(), '', 'nenhum desconto vem escolhido');
  assert.equal(await pilcha.getByLabel('Desconto (0,001 a 2,000)').count(), 1);
  await pilcha.locator('.participante').fill('14');
  await pilcha.locator('.descritivo').fill('Lenço fora do padrão');

  // Sem o valor a ficha fica pendente: o rascunho guarda o que há e o envio diz o que falta.
  await page.click('#calcular');
  await page.waitForFunction(() => document.querySelector('#nota').textContent === 'Prévia (não válida): Pendente · IND: Pendente');
  await tocar('#salvar', 'Rascunho salvo.');
  await tocar('#enviar', 'Informe o desconto de cada ocorrência da fiscalização: de 0,001 a 2,000');
  assert.equal(env.db.prepare('SELECT count(*) AS n FROM registro_enviado').get().n, 0);
  await valor.fill('2.5');
  await tocar('#calcular', 'Informe o desconto de cada ocorrência da fiscalização: de 0,001 a 2,000');

  await valor.fill('0.002');
  await fotoVisivel(page, valor, '13-pilcha-milesimos');
  await tocar('#enviar', 'Ficha enviada.');
  assert.equal(await nota.textContent(), 'Nota enviada: 10,000 · IND: −0,002');
  assert.deepEqual(JSON.parse(env.db.prepare('SELECT payload FROM registro_enviado').get().payload).dados.fiscalizacao, [{ valor: 0.002, participante: '14', descritivo: 'Lenço fora do padrão' }]);
  // Reaberta só para leitura, a ficha mostra o valor lançado.
  // A ficha enviada saiu do começo da lista: está em "Enviadas".
  await reabrirFicha(page, 'enviada', '#msg', 'Ficha enviada e conferida pelo servidor');
  assert.equal(await valor.inputValue(), '0.002'); assert.equal(await valor.isDisabled(), true);
  assert.deepEqual(erros, []);
});

test('Tela 09: sessão revogada encerra o fluxo ao vivo e limpa a tela', async t => {
  const { env } = await cenario(t);
  const { ctx, page, token } = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  await page.waitForSelector('text=ao vivo');
  await env.req('/api/logout', 'POST', null, await token());
  await page.waitForSelector('#login', { timeout: 8000 });
  assert.deepEqual(await page.locator('#conteudo').evaluate(el => [...el.children].map(c => c.id)), ['login'], 'só o formulário de login');
  for (let i = 0; i < 40 && env.f2.fluxos.size; i++) await espera(100);
  assert.equal(env.f2.fluxos.size, 0, 'servidor encerrou o fluxo');
  registro('[09] sessão revogada: fluxo encerrado no servidor e tela limpa');
});

test('Tela 16: danças de salão não selecionáveis; cadastro antes do manifesto; travada depois', async t => {
  const env = await iniciar(t, { intervaloMs: 500, semGuarda: true });
  const { ctx, page } = await abrir(env, 'rodeio', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  const salao = page.locator('label', { hasText: 'Danças de salão' }).locator('input[type=checkbox]');
  assert.equal(await salao.isDisabled(), true);
  // Sem tempo por grupo o servidor recusa e a tela mostra o motivo; com tempo, cria a versão 1.
  await page.getByRole('button', { name: 'Criar configuração →' }).click();
  await page.waitForSelector('.erro:has-text("Tempo por grupo")');
  await page.getByLabel('Tempo por grupo (min)').fill('20');
  await page.getByLabel('Tempo por grupo (min)').dispatchEvent('change');
  await page.getByRole('button', { name: 'Criar configuração →' }).click();
  await page.waitForSelector('text=Versão 1 salva.');
  await foto(page, '16-configuracao-criada');
  await novaApresentacao(env, 'CTG Gama (fictício)');
  await page.reload();
  await page.waitForSelector('text=Configuração travada');
  assert.equal(await page.getByRole('button', { name: 'Salvar nova versão →' }).isDisabled(), true);
  registro('[16] salão desabilitado; versão 1 criada; travada após o primeiro manifesto');
  await foto(page, '16-travada');
});

test('Telas 16 e 09: evento com manifesto e sem configuração aparece impedido', async t => {
  const env = await iniciar(t, { intervaloMs: 500, semGuarda: true });
  await novaApresentacao(env, 'CTG Delta (fictício)');
  const r = await abrir(env, 'rodeio', 'coord', PIN_COORD);
  t.after(() => r.ctx.close());
  assert.match(await r.page.locator('#impedimento').textContent(), /Evento impedido/);
  assert.equal(await r.page.getByRole('button', { name: 'Cadastro bloqueado' }).isDisabled(), true);
  await foto(r.page, '16-impedido');
  const c = await abrir(env, 'coordenacao', 'coord', PIN_COORD);
  t.after(() => c.ctx.close());
  await c.page.waitForSelector('#impedimento');
  assert.match(await c.page.locator('#impedimento').textContent(), /configura/i);
  registro('[16/09] impedimento exibido nas duas telas');
  await foto(c.page, '09-impedido');
});

// ===== Rodada 4 =====

// Proxy de mesma origem para a página: repassa tudo ao servidor real, exceto o fluxo ao vivo, que pode ser
// mantido sem cabeçalhos, com cabeçalhos e sem painel, ou com painel incompleto (falhas de rede e de servidor).
async function criarProxy(t, env) {
  const alvo = new URL(env.base);
  // Rodada 5: "recusar" corta o fluxo na hora; reserva "pendurada" segura a consulta GET /api/fase2/coordenacao sem
  // responder; "adulterar" entrega (no fluxo e na consulta) o painel real do servidor modificado por uma função.
  const est = { modo: 'normal', conexoes: 0, pendentes: new Set(), reserva: 'normal', reservas: 0, reservasPendentes: new Set(), reservasCanceladas: 0, fluxos: new Set(), adulterar: null };
  const segurar = (req, res) => { est.pendentes.add(res); res.on('close', () => est.pendentes.delete(res)); };
  const painelReal = req => new Promise((ok, falha) => http.get({ host: alvo.hostname, port: alvo.port, path: '/api/fase2/coordenacao', headers: { authorization: req.headers.authorization ?? '' } },
    r => { let b = ''; r.setEncoding('utf8'); r.on('data', d => { b += d; }); r.on('end', () => ok({ status: r.statusCode, corpo: b })); }).on('error', falha));
  est.cortar = () => { for (const r of est.fluxos) r.destroy(); };
  const srv = http.createServer(async (req, res) => {
    const caminho = req.url.split('?')[0];
    if (caminho === '/api/fase2/coordenacao/ao-vivo') {
      est.conexoes++;
      const cab = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' };
      if (est.modo === 'recusar') return res.destroy();
      if (est.modo === 'sem-cabecalhos') return segurar(req, res);
      if (est.modo === 'sem-painel') { res.writeHead(200, cab); res.flushHeaders(); return segurar(req, res); }
      if (est.modo === 'painel-incompleto') { res.writeHead(200, cab); res.write('event: painel\ndata: ' + JSON.stringify({ versao: 'x', mapa: [], classificacao: [], alertas: [], numeros: {} }) + '\n\n'); return segurar(req, res); }
      if (est.adulterar) {
        const real = await painelReal(req).catch(() => null);
        if (!real || real.status !== 200) return res.destroy();
        res.writeHead(200, cab); res.write('event: painel\ndata: ' + JSON.stringify(est.adulterar(JSON.parse(real.corpo))) + '\n\n');
        est.fluxos.add(res); res.on('close', () => est.fluxos.delete(res));
        return segurar(req, res);
      }
      est.fluxos.add(res); res.on('close', () => est.fluxos.delete(res));
    }
    if (caminho === '/api/fase2/coordenacao' && req.method === 'GET') {
      est.reservas++;
      if (est.reserva === 'pendurada') { est.reservasPendentes.add(res); res.on('close', () => { if (est.reservasPendentes.delete(res)) est.reservasCanceladas++; }); return; }
      if (est.adulterar) {
        const real = await painelReal(req).catch(() => null);
        if (!real) return res.destroy();
        res.writeHead(real.status, { 'Content-Type': 'application/json' });
        return res.end(real.status === 200 ? JSON.stringify(est.adulterar(JSON.parse(real.corpo))) : real.corpo);
      }
    }
    const up = http.request({ host: alvo.hostname, port: alvo.port, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up); up.on('error', () => res.destroy()); res.on('close', () => up.destroy());
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => { for (const r of [...est.pendentes, ...est.reservasPendentes, ...est.fluxos]) r.destroy(); srv.closeAllConnections?.(); srv.close(); });
  est.base = 'http://127.0.0.1:' + srv.address().port;
  return est;
}
const AJ09 = { cabecalhosMs: 1500, primeiroPainelMs: 2000, silencioMs: 4000, semSinalMs: 2000 };
const aoVivo = page => page.waitForFunction(() => /ao vivo/.test(document.querySelector('#conexao')?.textContent ?? ''), null, { timeout: 25000 });
const diag = page => page.evaluate(() => globalThis.w9Diag());

for (const [modo, rotulo, esperado, minimo] of [['sem-cabecalhos', 'conexão pendurada antes dos cabeçalhos', /conectando|reconectando/, 3], ['sem-painel', 'conexão aberta sem primeiro painel', /aguardando painel|reconectando/, 2]]) {
  test(`Tela 09 (P2-F2-19): ${rotulo} é derrubada pelo vigia, reconecta sem acumular e recupera`, async t => {
    const { env } = await cenario(t, { batidaMs: 1000 });
    const px = await criarProxy(t, env);
    px.modo = modo;
    const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: AJ09, esperar: false, base: px.base, pronto: registrarIndicador });
    t.after(() => ctx.close());
    // Sem nenhum painel recebido: o vigia precisa agir mesmo assim.
    // Amostra a cada 500 ms por no mínimo 7 s e segue até o proxy ver "minimo" conexões (teto de 30 s).
    // Antes era uma janela fixa de 7 s: a 3ª conexão chega por volta de 7-8 s depois do login (prazo de 1,5 s,
    // vigia que confere a cada 1 s e espera de 1 s e depois 2 s entre tentativas), então o resultado dependia
    // da velocidade do runner (CI de 07/12: 2 conexões). As garantias continuam as mesmas, agora sem corrida.
    const amostras = [];
    for (const limite = Date.now() + 30000; amostras.length < 14 || (px.conexoes < minimo && Date.now() < limite);) { await espera(500); amostras.push(await diag(page)); }
    const vistos = await page.evaluate(() => globalThis.__ind);
    registro(`[09] ${rotulo}: conexões=${px.conexoes} indicadores=${JSON.stringify(vistos)} controles=${amostras.map(a => a.controles)} timers=${amostras.map(a => a.timers)}`);
    assert.ok(px.conexoes >= minimo, 'o vigia derrubou e refez a conexão repetidamente: ' + px.conexoes);
    assert.ok(!vistos.some(x => /ao vivo/.test(x)), 'nunca "ao vivo" sem painel');
    assert.ok(vistos.some(x => esperado.test(x)));
    assert.ok(Math.max(...amostras.map(a => a.controles)) <= 3, 'controles não acumulam');
    assert.equal(new Set(amostras.map(a => a.timers)).size, 1, 'timers constantes');
    assert.equal(await page.locator('#conteudo .card').count() > 0, true, 'a consulta de reserva já mostra os dados (sem dizer "ao vivo")');
    px.modo = 'normal';
    await aoVivo(page);
    assert.deepEqual(erros, []);
    registro('[09] recuperação posterior: ao vivo');
    await foto(page, '09-recuperacao-' + modo);
  });
}

test('Tela 09 (P2-F2-19): logout durante a reconexão (conectando e em espera) cancela tudo, sem novas conexões', async t => {
  const { env } = await cenario(t, { batidaMs: 1000 });
  const px = await criarProxy(t, env);
  px.modo = 'sem-cabecalhos';
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: AJ09, esperar: false, base: px.base });
  t.after(() => ctx.close());
  await page.waitForFunction(() => document.querySelector('#conexao'));
  for (let i = 0; i < 80 && px.conexoes < 2; i++) await espera(100);
  assert.ok(px.conexoes >= 2, 'já reconectou ao menos uma vez');
  await page.click('#sair');
  await page.waitForSelector('#login');
  const aposLogout = px.conexoes;
  await espera(5000); // maior que a espera de reconexão pendente
  assert.equal(px.conexoes, aposLogout, 'nenhuma nova conexão depois do logout');
  assert.deepEqual(await page.evaluate(() => { const d = globalThis.w9Diag(); return [d.controles, d.timers]; }), [0, 0]);
  await semDadosNaTela(page, /CTG Alfa/, /CTG Beta/);
  assert.deepEqual(erros, []);
});

test('Tela 09 (P3-F2-21): painel incompleto (só os campos antigos) não vale "ao vivo" nem quebra a tela', async t => {
  const { env } = await cenario(t, { batidaMs: 1000 });
  const px = await criarProxy(t, env);
  px.modo = 'painel-incompleto';
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: AJ09, esperar: false, base: px.base, pronto: registrarIndicador });
  t.after(() => ctx.close());
  await espera(5000);
  const vistos = await page.evaluate(() => globalThis.__ind);
  registro('[09] painel incompleto, indicadores: ' + JSON.stringify(vistos));
  assert.ok(!vistos.some(x => /ao vivo/.test(x)), 'nunca "ao vivo" com painel incompleto');
  assert.deepEqual(erros, [], 'nenhum erro de renderização na página');
  px.modo = 'normal';
  await aoVivo(page);
  assert.deepEqual(erros, []);
});

test('Tela 16 (P2-F2-20): campos congelados durante o salvamento; edição posterior nunca é perdida', async t => {
  const env = await iniciar(t, { intervaloMs: 500 });
  const { ctx, page, erros } = await abrir(env, 'rodeio', 'coord', PIN_COORD, { ajustes: { vigiaMs: 600000 } });
  t.after(() => ctx.close());
  const tempo = page.getByLabel('Tempo por grupo (min)');
  const tempoBanco = () => env.db.prepare('SELECT payload FROM f2_config_evento ORDER BY versao').all().map(x => JSON.parse(x.payload).regras?.tempoMinutos ?? JSON.parse(x.payload).config?.regras?.tempoMinutos);
  const habilitados = () => page.locator('#conteudo input:not([disabled]), #conteudo select:not([disabled])').count();
  await tempo.fill('20'); await tempo.dispatchEvent('change');
  assert.ok(await habilitados() > 0, 'antes de salvar há campos editáveis');
  let soltar; const porta = new Promise(r => { soltar = r; });
  const puts = [];
  const tratador = async r => { if (r.request().method() === 'PUT') { puts.push(JSON.parse(r.request().postData())); await porta; } await r.continue(); };
  await page.route('**/api/fase2/configuracao', tratador);
  await page.click('#salvar');
  await page.waitForFunction(() => document.querySelector('#salvar')?.disabled === true);
  // 1) Congelamento: nenhum campo aceita edição enquanto a gravação está pendente.
  assert.equal(await habilitados(), 0, 'todos os campos desabilitados durante o salvamento');
  await assert.rejects(tempo.fill('25', { timeout: 800 }));
  assert.equal(await tempo.inputValue(), '20');
  assert.equal(puts.length, 1); assert.equal(puts[0].config.regras.tempoMinutos, 20, 'snapshot enviado');
  soltar();
  await page.waitForSelector('text=Versão 1 salva.');
  assert.equal(await tempo.inputValue(), '20', 'o que foi gravado é o que aparece');
  assert.equal(await habilitados() > 0, true, 'campos voltam a ser editáveis');
  assert.deepEqual(tempoBanco(), [20]);
  await page.unroute('**/api/fase2/configuracao', tratador);

  // 2) Defesa em profundidade: mesmo que algo seja editado por fora do congelamento, a edição é mantida e não é descartada.
  let soltar2; const porta2 = new Promise(r => { soltar2 = r; });
  const tratador2 = async r => { if (r.request().method() === 'PUT') await porta2; await r.continue(); };
  await tempo.fill('22'); await tempo.dispatchEvent('change');
  await page.route('**/api/fase2/configuracao', tratador2);
  await page.click('#salvar');
  await page.waitForFunction(() => document.querySelector('#salvar')?.disabled === true);
  await page.evaluate(() => { const i = [...document.querySelectorAll('input[type=number]')].find(x => x.min === '5'); i.disabled = false; i.value = '25'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  soltar2();
  await page.waitForSelector('text=Versão 2 salva.');
  assert.match(await page.locator('#mensagem').textContent(), /foram mantidas e ainda não foram salvas/);
  assert.equal(await tempo.inputValue(), '25', 'edição posterior preservada na tela');
  assert.deepEqual(tempoBanco(), [20, 22], 'o servidor tem só o que foi enviado');
  assert.equal(await page.locator('#conflito').count(), 0);
  await page.unroute('**/api/fase2/configuracao', tratador2);
  await page.click('#salvar');
  await page.waitForSelector('text=Versão 3 salva.');
  assert.deepEqual(tempoBanco(), [20, 22, 25], 'a edição preservada pode ser salva depois');
  assert.deepEqual(erros, []);
  registro('[16] congelamento durante o salvamento e preservação de edição posterior');
  await foto(page, '16-salvamento-congelado');
});

// ===== Rodada 5 =====

const AJ5 = { ...AJ09, reservaMs: 1500 };
const indicador = page => page.locator('#conexao').textContent();

test('Tela 09 (P2-F2-19, rodada 5): fluxo interrompido com a consulta de reserva pendurada continua reconectando e recupera', async t => {
  const { env } = await cenario(t, { batidaMs: 1000 });
  const px = await criarProxy(t, env);
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: AJ5, esperar: false, base: px.base, pronto: registrarIndicador });
  t.after(() => ctx.close());
  await aoVivo(page);
  const base = await diag(page);
  // Falha: o fluxo é cortado, as novas tentativas são recusadas e a consulta de reserva NUNCA responde.
  px.reserva = 'pendurada'; px.modo = 'recusar';
  const c0 = px.conexoes, r0 = px.reservas;
  await page.evaluate(() => { globalThis.__ind.length = 0; });
  px.cortar();
  const amostras = [];
  for (let i = 0; i < 18; i++) { await espera(500); amostras.push({ ...(await diag(page)), pend: px.reservasPendentes.size }); }
  const vistos = await page.evaluate(() => [...globalThis.__ind]);
  registro(`[09] reserva pendurada: novas conexões=${px.conexoes - c0} consultas=${px.reservas - r0} canceladas pelo prazo=${px.reservasCanceladas} indicadores=${JSON.stringify(vistos)} controles=${amostras.map(a => a.controles)} timers=${amostras.map(a => a.timers)}`);
  assert.ok(px.reservas - r0 >= 2, 'a consulta de reserva foi tentada mais de uma vez: ' + (px.reservas - r0));
  assert.ok(px.reservasCanceladas >= 2, 'cada consulta pendurada foi cancelada pelo prazo: ' + px.reservasCanceladas);
  assert.ok(px.conexoes - c0 >= 2, 'a reconexão continuou mesmo sem resposta da consulta de reserva: ' + (px.conexoes - c0));
  assert.ok(!vistos.some(x => /ao vivo/.test(x)), 'nunca "ao vivo" durante a falha: ' + JSON.stringify(vistos));
  assert.ok(vistos.some(x => /reconectando|conectando/.test(x)));
  assert.ok(Math.max(...amostras.map(a => a.controles)) <= 2, 'controles não acumulam (no máximo a conexão ou a consulta, mais uma chamada)');
  assert.ok(Math.max(...amostras.map(a => a.pend)) <= 1, 'nunca há duas consultas de reserva penduradas ao mesmo tempo');
  assert.equal(new Set(amostras.map(a => a.timers)).size, 1, 'timers constantes');
  assert.equal(amostras[0].timers, base.timers);
  await foto(page, '09-reserva-pendurada');
  // Recuperação 1: o fluxo volta, a consulta de reserva continua pendurada. A tela volta a "ao vivo" assim mesmo.
  px.modo = 'normal';
  await aoVivo(page);
  registro('[09] reserva pendurada: fluxo recuperado com a consulta ainda sem resposta → ao vivo');
  // Recuperação 2: tudo volta; novo corte usa a consulta de reserva normalmente e retorna a "ao vivo".
  px.reserva = 'normal';
  const r1 = px.reservas; px.cortar();
  for (let i = 0; i < 80 && px.reservas === r1; i++) await espera(100);
  assert.ok(px.reservas > r1, 'a consulta de reserva volta a ser usada');
  await aoVivo(page);
  await espera(1200);
  const fim = await diag(page);
  assert.ok(fim.controles <= 1, 'só o controle da conexão ao vivo permanece: ' + fim.controles);
  assert.equal(fim.timers, base.timers);
  assert.equal(px.reservasPendentes.size, 0);
  assert.deepEqual(erros, []);
  await foto(page, '09-reserva-recuperada');
});

for (const [caso, acao] of [['logout', page => page.click('#sair')], ['sessão removida do aparelho', page => page.evaluate(() => sessionStorage.removeItem('w9-fase2-sessao'))]]) {
  test(`Tela 09 (P2-F2-19, rodada 5): ${caso} com a consulta de reserva pendurada cancela tudo, sem espera nem nova conexão`, async t => {
    const { env } = await cenario(t, { batidaMs: 1000 });
    const px = await criarProxy(t, env);
    // Prazo longo de propósito no logout: o cancelamento tem de vir do logout, não do prazo.
    const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: { ...AJ09, reservaMs: caso === 'logout' ? 60000 : 1500 }, esperar: false, base: px.base });
    t.after(() => ctx.close());
    await aoVivo(page);
    px.reserva = 'pendurada'; px.modo = 'recusar';
    px.cortar();
    for (let i = 0; i < 80 && px.reservasPendentes.size === 0; i++) await espera(100);
    assert.equal(px.reservasPendentes.size, 1, 'a consulta de reserva está pendurada');
    const conexoes = px.conexoes, reservas = px.reservas;
    await acao(page);
    await page.waitForSelector('#login', { timeout: 5000 });
    for (let i = 0; i < 30 && px.reservasPendentes.size; i++) await espera(100);
    assert.equal(px.reservasPendentes.size, 0, 'a consulta pendurada foi cancelada');
    assert.deepEqual(await page.evaluate(() => { const d = globalThis.w9Diag(); return [d.controles, d.timers, d.sessaoPerdida]; }), [0, 0, true]);
    await espera(5000); // maior que qualquer espera de reconexão pendente
    assert.equal(px.conexoes, conexoes, 'nenhuma nova conexão');
    assert.equal(px.reservas, reservas, 'nenhuma nova consulta de reserva');
    await semDadosNaTela(page, /CTG Alfa/, /CTG Beta/);
    assert.deepEqual(erros, []);
    registro(`[09] ${caso} com a consulta de reserva pendurada: tudo cancelado, sem novas conexões`);
  });
}

test('Tela 09 (P3-F2-21, rodada 5): painéis com campos lidos pela tela ausentes (configuracao: {} e outros) nunca são aceitos', async t => {
  const { env, a } = await cenario(t, { batidaMs: 1000 });
  assert.equal((await env.req('/api/fase2/tablado/' + a.id, 'POST', { acao: 'iniciar' }, env.tokens.coord)).status, 201);
  const px = await criarProxy(t, env);
  const { ctx, page, erros } = await abrir(env, 'coordenacao', 'coord', PIN_COORD, { ajustes: AJ09, esperar: false, base: px.base, pronto: registrarIndicador });
  t.after(() => ctx.close());
  await aoVivo(page);
  const linhas = () => page.locator('#conteudo table').nth(1).locator('tr').evaluateAll(trs => trs.slice(1).map(tr => [...tr.children].map(td => td.textContent)));
  const antes = await linhas();
  assert.ok(antes.length >= 2, 'há classificação com pelo menos dois grupos');
  const subtitulo = await page.locator('#subtitulo').textContent();
  assert.match(subtitulo, /Configuração v1 · rodeio · \d+ min por grupo/);
  // Todos os painéis adulterados também invertem a classificação: se algum fosse aceito, apareceriam setas de movimento.
  const inverter = p => { for (const c of p.classificacao) { const n = c.ranking.length; c.ranking.forEach((r, i) => { r.posicao = n - i; }); } return p; };
  const casos = [
    ['configuracao: {}', p => { p.configuracao = {}; }],
    ['configuração sem tempo', p => { delete p.configuracao.tempoMinutos; }],
    ['alerta sem gravidade', p => { p.alertas.push({ tipo: 'x', texto: 'alerta adulterado' }); }],
    ['revisor sem contadores', p => { delete p.revisores[0].abertas; delete p.revisores[0].aguardandoLiberacao; }],
    ['classificação sem indicadores de TPO e REG', p => { for (const c of p.classificacao) for (const r of c.ranking) { delete r.tpoApurado; delete r.regRegistrado; } }],
    ['classificação sem a situação do TPO sugerido', p => { for (const c of p.classificacao) for (const r of c.ranking) delete r.tpoSituacao; }],
    ['cronômetro sem limite', p => { delete p.tablado.limiteSegundos; }],
    ['cronômetro do mapa sem tempo medido', p => { for (const x of p.mapa) if (x.tablado.estado === 'em_curso') delete x.tablado.segundos; }],
  ];
  for (const [nome, mudar] of casos) {
    let aplicados = 0;
    px.adulterar = p => { mudar(p); aplicados++; return inverter(p); };
    await page.evaluate(() => { globalThis.__ind.length = 0; });
    px.cortar();
    for (let i = 0; i < 200 && aplicados < 2; i++) await espera(100); // consulta de reserva + nova conexão do fluxo
    await espera(800);
    const vistos = await page.evaluate(() => [...globalThis.__ind]);
    assert.ok(aplicados >= 2, nome + ': o painel adulterado chegou pela consulta de reserva e pelo fluxo');
    assert.ok(!vistos.some(x => /ao vivo/.test(x)), nome + ': nunca "ao vivo": ' + JSON.stringify(vistos));
    assert.equal(await page.locator('#subtitulo').textContent(), subtitulo, nome + ': o cabeçalho não mudou');
    assert.deepEqual(await linhas(), antes, nome + ': a classificação exibida continua a do último painel válido');
    assert.equal(await page.locator('text=alerta adulterado').count(), 0);
    assert.doesNotMatch(await page.locator('#conteudo').textContent(), /undefined|NaN|null min/);
    registro(`[09] painel adulterado recusado (${nome}): ${JSON.stringify(vistos)}`);
  }
  await foto(page, '09-painel-adulterado-recusado');
  px.adulterar = null; px.cortar();
  await aoVivo(page);
  const depois = await linhas();
  assert.deepEqual(depois.map(l => l.slice(0, 2)), antes.map(l => l.slice(0, 2)), 'mesma classificação real');
  assert.ok(depois.every(l => l.at(-1) === '—'), 'nenhum movimento registrado a partir dos painéis recusados: ' + JSON.stringify(depois.map(l => l.at(-1))));
  assert.deepEqual(erros, []);
});

test('Tela 16 (P3-F2-22): outra sessão salva entre o PUT e a leitura seguinte; a edição mantida acusa conflito e não sobrescreve', async t => {
  const env = await iniciar(t, { intervaloMs: 500 });
  const { ctx, page, erros } = await abrir(env, 'rodeio', 'coord', PIN_COORD, { ajustes: { vigiaMs: 600000 } });
  t.after(() => ctx.close());
  const tempo = page.getByLabel('Tempo por grupo (min)');
  const banco = () => env.db.prepare('SELECT versao, payload FROM f2_config_evento ORDER BY versao').all().map(x => { const c = JSON.parse(x.payload); return (c.regras ?? c.config.regras).tempoMinutos; });
  await tempo.fill('20'); await tempo.dispatchEvent('change');
  await page.click('#salvar');
  await page.waitForSelector('text=Versão 1 salva.');
  // Sessão A (navegador) salva 22 → versão 2. Enquanto o PUT está pendente, uma edição escapa do congelamento (25).
  // Sessão B (outro login, token próprio) salva 30 → versão 3 DEPOIS do PUT de A e ANTES da leitura de atualização de A.
  let soltar; const porta = new Promise(r => { soltar = r; });
  let fase = 'put', concorrente = null; const pedidos = [];
  const tratador = async r => {
    const m = r.request().method(); pedidos.push(m);
    if (m === 'PUT' && fase === 'put') { await porta; fase = 'get'; return r.continue(); }
    if (m === 'GET' && fase === 'get') {
      fase = 'fim';
      concorrente = await env.req('/api/fase2/configuracao', 'PUT', { versao: 2, config: { ...configRodeio(), regras: { ...configRodeio().regras, tempoMinutos: 30 } } }, env.tokens.coord);
    }
    return r.continue();
  };
  await tempo.fill('22'); await tempo.dispatchEvent('change');
  await page.route('**/api/fase2/configuracao', tratador);
  await page.click('#salvar');
  await page.waitForFunction(() => document.querySelector('#salvar')?.disabled === true);
  await page.evaluate(() => { const i = [...document.querySelectorAll('input[type=number]')].find(x => x.min === '5'); i.disabled = false; i.value = '25'; i.dispatchEvent(new Event('change', { bubbles: true })); });
  soltar();
  await page.waitForSelector('#conflito', { timeout: 10000 });
  assert.equal(concorrente?.status, 200, 'a outra sessão salvou a versão 3 entre o PUT e a leitura');
  assert.equal(concorrente.dados.versao, 3);
  assert.deepEqual(banco(), [20, 22, 30]);
  // Conflito explícito, com a versão do PUT (2) como referência da edição mantida, nunca a versão lida depois (3).
  const texto = await page.locator('#conflito').textContent();
  assert.match(texto, /Outra sessão salvou a versão 3/); assert.match(texto, /a partir da versão 2/);
  assert.equal(await tempo.inputValue(), '25', 'a edição local foi preservada');
  assert.equal(await page.locator('#salvar').isDisabled(), true, 'salvar bloqueado sobre a configuração concorrente');
  assert.match(await page.locator('#mensagem').textContent(), /Versão 2 salva\..*foram mantidas e ainda não foram salvas/);
  await foto(page, '16-conflito-entre-put-e-leitura');
  // Mesmo forçando o clique, nada é enviado e a versão 3 da outra sessão permanece intacta.
  const antes = pedidos.filter(m => m === 'PUT').length;
  await page.evaluate(() => document.querySelector('#salvar').click());
  await page.locator('#salvar').click({ force: true, timeout: 1000 }).catch(() => {});
  await espera(700);
  assert.equal(pedidos.filter(m => m === 'PUT').length, antes, 'nenhum PUT sobre a versão concorrente');
  assert.deepEqual(banco(), [20, 22, 30], 'a alteração da outra sessão não foi sobrescrita');
  // E se a tela enviasse a edição com a versão do PUT, o servidor também recusaria (versão 2 já não é a atual).
  const direto = await env.req('/api/fase2/configuracao', 'PUT', { versao: 2, config: { ...configRodeio(), regras: { ...configRodeio().regras, tempoMinutos: 25 } } }, env.tokens.coord);
  assert.equal(direto.status, 409);
  // Saída explícita: descartar as edições e recarregar mostra a versão 3 da outra sessão.
  await page.click('#descartar');
  await page.waitForFunction(() => !document.querySelector('#conflito'));
  assert.equal(await tempo.inputValue(), '30');
  assert.equal(await page.locator('#salvar').isDisabled(), false);
  assert.deepEqual(banco(), [20, 22, 30]);
  assert.deepEqual(erros, []);
  registro('[16] P3-F2-22: gravação concorrente entre o PUT e a leitura → conflito explícito, edição preservada, salvar bloqueado');
});

test('Tela 16 (P2-F2-20, rodada 5): duplicar de um segundo evento configurado congela os campos durante a operação', async t => {
  const env = await iniciar(t, { intervaloMs: 500 });
  // Segundo evento (fictício) da mesma organização, com configuração própria (15 min).
  env.db.exec(`INSERT INTO evento VALUES('ev2','org-demo','reg-demo','Rodeio anterior (fictício)','Promotora fictícia','Cidade fictícia','RT','RS','truncar');
    INSERT INTO usuario VALUES('coord2','ev2','Coord 2 (fictício)','coord2','x','coordenador',NULL);`);
  const origem = { ...configRodeio(), regras: { ...configRodeio().regras, tempoMinutos: 15 } };
  transaction(env.db, () => salvarConfiguracao(env.db, env.db.prepare("SELECT * FROM usuario WHERE id='coord2'").get(), origem, { versaoEsperada: 0 }));
  const { ctx, page, erros } = await abrir(env, 'rodeio', 'coord', PIN_COORD, { ajustes: { vigiaMs: 600000 } });
  t.after(() => ctx.close());
  const tempo = page.getByLabel('Tempo por grupo (min)');
  const habilitados = () => page.locator('#conteudo input:not([disabled]), #conteudo select:not([disabled]), #conteudo button:not([disabled])').count();
  const registros = () => env.db.prepare("SELECT versao, origem_evento_id, payload FROM f2_config_evento WHERE evento_id='demo' ORDER BY versao").all();
  await page.waitForSelector('#duplicar');
  assert.match(await page.locator('#conteudo select').last().textContent(), /Rodeio anterior \(fictício\) · Cidade fictícia \(v1\)/);
  await tempo.fill('33'); await tempo.dispatchEvent('change'); // edição local antes de duplicar
  assert.ok(await habilitados() > 0);
  let soltar; const porta = new Promise(r => { soltar = r; });
  const envios = [];
  const tratador = async r => { envios.push(JSON.parse(r.request().postData())); await porta; await r.continue(); };
  await page.route('**/api/fase2/configuracao/duplicar', tratador);
  await page.click('#duplicar');
  await page.waitForFunction(() => document.querySelector('#salvar')?.disabled === true && document.querySelector('#duplicar')?.disabled === true);
  // Congelamento: campos, seletor do evento de origem, salvar e duplicar ficam todos desabilitados.
  assert.equal(await habilitados(), 0, 'nada é editável nem acionável durante a duplicação');
  await assert.rejects(tempo.fill('40', { timeout: 800 }));
  await page.evaluate(() => { document.querySelector('#duplicar').click(); document.querySelector('#salvar').click(); });
  await espera(500);
  assert.equal(envios.length, 1, 'uma única duplicação enviada');
  assert.deepEqual(envios[0], { origem_evento_id: 'ev2', versao: 0 });
  assert.deepEqual(registros(), [], 'nada gravado enquanto a operação está pendente');
  await foto(page, '16-duplicacao-congelada');
  soltar();
  await page.waitForSelector('text=Configuração duplicada.');
  assert.equal(await tempo.inputValue(), '15', 'a tela mostra a configuração duplicada do segundo evento');
  assert.ok(await habilitados() > 0, 'campos voltam a ser editáveis');
  const r = registros();
  assert.equal(r.length, 1); assert.equal(r[0].versao, 1); assert.equal(r[0].origem_evento_id, 'ev2');
  assert.equal(await page.locator('#conflito').count(), 0);
  // A configuração do evento de origem não foi tocada.
  assert.equal(env.db.prepare("SELECT count(*) n FROM f2_config_evento WHERE evento_id='ev2'").get().n, 1);
  assert.deepEqual(erros, []);
  registro('[16] duplicação de segundo evento configurado: campos congelados, envio único, origem intacta');
});

test('Tela de reabertura (D3): a coordenação reabre uma ficha devolvida, com fundamento e motivo, e vê o histórico', async t => {
  const { env, a } = await cenario(t);
  const alvo = a.esperado.find(s => s.quesito === 'interpretacao' && s.usuario_id === 'i2' && s.danca_id === a.dancas[0].id);
  const ri = env.tokens['rev-interpretacao'], base = '/api/fase2/revisao/' + a.id;
  const versao = async () => (await env.req(base + '?quesito=interpretacao', 'GET', null, ri)).dados.versao;
  assert.equal((await env.req(base + '/acoes', 'POST', { quesito: 'interpretacao', acao: 'devolver', escala_id: alvo.id, texto: 'Rever o item 2', versao: await versao() }, ri)).status, 201);
  const { ctx, page, erros } = await abrir(env, 'reabertura', 'coord', PIN_COORD);
  t.after(() => ctx.close());
  await page.waitForSelector(`[data-ficha="${alvo.id}"] form`);
  await foto(page, 'reabertura-antes');
  const form = page.locator(`[data-ficha="${alvo.id}"] form`);
  // Sem fundamento nem motivo o navegador não envia o formulário.
  await form.locator('button[type=submit]').click();
  assert.equal(await page.locator('[data-reabertura]').count(), 0);
  await form.locator('select[name=fundamento]').selectOption('erro_formal_preenchimento');
  await form.locator('textarea[name=motivo]').fill('Descritivo do item 2 lançado no quesito errado');
  await form.locator('button[type=submit]').click();
  await page.waitForSelector('[data-reabertura]');
  assert.match(await page.locator('[data-reabertura]').first().innerText(), /aguarda reassinatura/);
  assert.equal(await page.locator(`[data-ficha="${alvo.id}"]`).count(), 0, 'a ficha sai da fila de devolvidas');
  await foto(page, 'reabertura-depois');
  assert.deepEqual(erros, []);
  // O avaliador não tem acesso à tela.
  const outro = await abrir(env, 'reabertura', 'i2', PIN_EXTRA, { esperar: false });
  t.after(() => outro.ctx.close());
  await outro.page.waitForSelector('#login .erro:not(.oculto)');
  assert.match(await outro.page.locator('#login .erro').innerText(), /sem acesso/i);
});

// D3 · tela do avaliador para reconfirmar a ficha reaberta (reenvia os mesmos dados; o servidor recalcula a nota).
async function prepararReaberta(env, a, idx = 0, texto = 'Rever o item 2') {
  const alvo = a.esperado.find(x => x.quesito === 'interpretacao' && x.usuario_id === 'i2' && x.danca_id === a.dancas[idx].id);
  const ri = env.tokens['rev-interpretacao'], base = '/api/fase2/revisao/' + a.id;
  const versao = async () => (await env.req(base + '?quesito=interpretacao', 'GET', null, ri)).dados.versao;
  assert.equal((await env.req(base + '/acoes', 'POST', { quesito: 'interpretacao', acao: 'devolver', escala_id: alvo.id, texto, versao: await versao() }, ri)).status, 201);
  return alvo;
}
const reabrirPorApi = async (env, a, alvo) => {
  const r = await env.req('/api/fase2/apresentacoes/' + a.id + '/reabrir', 'POST', { escala_id: alvo.id, fundamento: 'erro_formal_preenchimento', motivo: 'Descritivo do item 2 lançado no quesito errado' }, env.tokens.coord);
  assert.equal(r.status, 201); return r.dados;
};

test('Tela de reconfirmação (D3): o avaliador vê o motivo e os dados, só assina depois de conferir, e a nota segue a calculada pelo servidor', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const antes = (await env.req('/api/planilhas/' + alvo.id, 'GET', null, env.tokens.i2)).dados.planilha.nota;
  const r = await reabrirPorApi(env, a, alvo);
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  await page.waitForSelector(`[data-reabertura="${r.id}"]`);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  assert.match(await cartao.innerText(), /Descritivo do item 2 lançado no quesito errado/);
  assert.match(await cartao.innerText(), /Rever o item 2/);
  assert.match(await cartao.innerText(), /Critério \/ ocorrência/);
  assert.equal(await cartao.locator('[data-ficha-completa] tbody tr').count() > 0, true);
  assert.match(await cartao.locator('h2').innerText(), /versão 1/);
  assert.equal(await cartao.locator('button').isDisabled(), true, 'sem conferir, o botão fica desabilitado');
  await foto(page, 'reconfirmar-antes');
  await cartao.locator('input[name=conferi]').check();
  await cartao.locator('button').click();
  await page.waitForSelector(`[data-assinada="${r.id}"]`);
  assert.match(await page.locator(`[data-assinada="${r.id}"]`).innerText(), new RegExp('versão 2 · nota ' + antes.toFixed(3).replace('.', ',')));
  await foto(page, 'reconfirmar-depois');
  assert.deepEqual(erros, []);
  const lista = (await env.req('/api/fase2/reaberturas', 'GET', null, env.tokens.i2)).dados.reaberturas;
  assert.deepEqual(lista.map(x => x.situacao), ['reassinada']);
  // Outro avaliador não vê a ficha; a coordenação não entra nesta tela.
  const outro = await abrir(env, 'reconfirmar', 'coord', PIN_COORD, { esperar: false });
  t.after(() => outro.ctx.close());
  await outro.page.waitForSelector('#login .erro:not(.oculto)');
  assert.match(await outro.page.locator('#login .erro').innerText(), /sem acesso/i);
});

test('Tela de reconfirmação (D3): com chave individual vinculada, o navegador assina o desafio sem pedir nada além da conferência', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  // A chave nasce neste navegador (não exportável) e a coordenação a vincula conferindo o fingerprint.
  const par = await page.evaluate(async () => {
    const m = await import('/assinatura-local.js');
    const escopo = JSON.parse(sessionStorage.getItem('w9-fase2-sessao')).escopo;
    const p = await m.obterOuCriarPar(escopo);
    return { spki: p.spki, fingerprint: p.fingerprint };
  });
  vincularChave(env.db, 'demo', 'i2', par.spki, par.fingerprint);
  const r = await reabrirPorApi(env, a, alvo);
  await page.waitForSelector(`[data-reabertura="${r.id}"]`);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  await cartao.locator('input[name=conferi]').check();
  await cartao.locator('button').click();
  await page.waitForSelector(`[data-assinada="${r.id}"]`);
  assert.deepEqual(erros, []);
  const snap = JSON.parse(env.db.prepare('SELECT payload FROM f2_ficha_versao WHERE reabertura_id=?').get(r.id).payload);
  assert.equal(snap.assinatura_individual.fingerprint, par.fingerprint);
});

// ---- Rodada 2 do PR #9 (auditoria 8,0): P1-009-01, P2-009-02, P2-009-03, P2-009-04, P3-009-05 ----
const reabrirOutra = (env, a, alvo, motivo) => env.req('/api/fase2/apresentacoes/' + a.id + '/reabrir', 'POST', { escala_id: alvo.id, fundamento: 'erro_formal_preenchimento', motivo }, env.tokens.coord);
const versoes = (env, escalaId) => env.db.prepare('SELECT versao, payload FROM f2_ficha_versao WHERE escala_id=? ORDER BY versao').all(escalaId);

test('Tela de reconfirmação (P1-009-01): em segunda reabertura a tela mostra e reenvia a versão 2 corrigida, não a original', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const original = (await env.req('/api/planilhas/' + alvo.id, 'GET', null, env.tokens.i2)).dados;
  const r1 = await reabrirPorApi(env, a, alvo);
  // Ciclo 1: o avaliador corrige para 3,400 por API (a tela não edita valores) e a ficha é reassinada (versão 2).
  const dadosCorrigidos = dados('interpretacao', { interp: 3.4 });
  const v2 = await env.req(`/api/fase2/reaberturas/${r1.id}/enviar`, 'POST', { versao: 1, manifesto_hash: a.hash, dados: dadosCorrigidos, requisicao: 'c1'.padEnd(20, 'x') }, env.tokens.i2);
  assert.equal(v2.status, 200, JSON.stringify(v2.dados)); assert.equal(v2.dados.versao, 2);
  assert.notEqual(v2.dados.nota, original.planilha.nota);
  assert.equal((await env.req('/api/fase2/revisao/' + a.id + '/acoes', 'POST', { quesito: 'interpretacao', acao: 'devolver', escala_id: alvo.id, texto: 'Conferir de novo', versao: (await env.req('/api/fase2/revisao/' + a.id + '?quesito=interpretacao', 'GET', null, env.tokens['rev-interpretacao'])).dados.versao }, env.tokens['rev-interpretacao'])).status, 201);
  const r2 = (await reabrirOutra(env, a, alvo, 'Segunda conferência no vídeo oficial')).dados;
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  const cartao = page.locator(`[data-reabertura="${r2.id}"]`);
  await cartao.waitFor();
  assert.match(await cartao.innerText(), new RegExp('nota ' + v2.dados.nota.toFixed(3).replace('.', ',')));
  assert.match(await cartao.locator('h2').innerText(), /versão 2/);
  await cartao.locator('input[name=conferi]').check();
  await cartao.locator('button').click();
  await page.waitForSelector(`[data-assinada="${r2.id}"]`);
  assert.deepEqual(erros, []);
  const vs = versoes(env, alvo.id);
  assert.deepEqual(vs.map(x => x.versao), [2, 3]);
  assert.deepEqual(JSON.parse(vs[1].payload).dados, JSON.parse(vs[0].payload).dados, 'a versão 3 repete a 2, não a original');
  assert.equal(JSON.parse(vs[1].payload).nota, v2.dados.nota);
  await foto(page, 'reconfirmar-segundo-ciclo');
});

test('Tela de reconfirmação (P2-009-02 e P3-009-05): mostra todos os campos da ficha e identifica a dança quando há duas reabertas do mesmo quesito', async t => {
  const { env, a } = await cenario(t);
  const alvo0 = await prepararReaberta(env, a, 0, 'Rever a dança 1');
  const alvo1 = await prepararReaberta(env, a, 1, 'Rever a dança 2');
  const r0 = await reabrirPorApi(env, a, alvo0);
  const r1 = (await reabrirOutra(env, a, alvo1, 'Equívoco na segunda dança, conferido no vídeo')).dados;
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  await page.waitForSelector(`[data-reabertura="${r1.id}"]`);
  const titulos = await page.locator('[data-reabertura] h2').allInnerTexts();
  assert.equal(titulos.length, 2); assert.notEqual(titulos[0], titulos[1], 'dois cartões do mesmo quesito precisam ser distinguíveis');
  for (const [r, alvo] of [[r0, alvo0], [r1, alvo1]]) {
    const nomeDanca = a.dancas.find(d => d.id === alvo.danca_id).nome;
    assert.match(await page.locator(`[data-reabertura="${r.id}"] h2`).innerText(), new RegExp(nomeDanca));
  }
  // Mesmas linhas do comprovante (A · / B · da Interpretação, C · Tradicionalidade) e o parecer, em modo somente leitura.
  const c0 = page.locator(`[data-reabertura="${r0.id}"]`);
  const txt = await c0.innerText();
  assert.match(txt, /A · /); assert.match(txt, /B · /); assert.match(txt, /C · Tradicionalidade/); assert.match(txt, /Parecer:/);
  assert.equal(await c0.locator('[data-ficha-completa] input, [data-ficha-completa] textarea, [data-ficha-completa] select').count(), 0);
  assert.deepEqual(erros, []);
  await foto(page, 'reconfirmar-ficha-completa');
});

test('Tela de reconfirmação (P2-009-03): resposta perdida após a gravação — o reenvio com o mesmo identificador conclui sem nova versão (assinatura interna e individual)', async t => {
  for (const modo of ['interno', 'individual']) {
    const { env, a } = await cenario(t);
    const alvo = await prepararReaberta(env, a);
    const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
    t.after(() => ctx.close());
    if (modo === 'individual') {
      const par = await page.evaluate(async () => { const m = await import('/assinatura-local.js'); const e = JSON.parse(sessionStorage.getItem('w9-fase2-sessao')).escopo; const p = await m.obterOuCriarPar(e); return { spki: p.spki, fingerprint: p.fingerprint }; });
      vincularChave(env.db, 'demo', 'i2', par.spki, par.fingerprint);
    }
    const r = await reabrirPorApi(env, a, alvo);
    const cartao = page.locator(`[data-reabertura="${r.id}"]`);
    await cartao.waitFor();
    let perdida = 0;
    await page.route('**/api/fase2/reaberturas/*/enviar', async rota => {
      const corpo = JSON.parse(rota.request().postData() ?? '{}');
      if (corpo.preparar_assinatura || perdida) return rota.continue();
      perdida++; await rota.fetch(); await rota.abort('connectionreset'); // o servidor grava, mas a resposta nunca chega
    });
    await cartao.locator('input[name=conferi]').check();
    await cartao.locator('button').click();
    await page.waitForSelector(`[data-erro-reabertura="${r.id}"]`);
    assert.equal(versoes(env, alvo.id).length, 1, modo + ': o servidor gravou uma vez');
    await cartao.locator('button').click(); // nova tentativa com o mesmo identificador
    await page.waitForSelector(`[data-assinada="${r.id}"]`);
    assert.equal(versoes(env, alvo.id).length, 1, modo + ': a repetição não cria nova versão');
    assert.doesNotMatch(await page.locator('#conteudo').innerText(), /Modo de assinatura desconhecido/);
    assert.deepEqual(erros.filter(e => !/Failed to load resource/.test(e)), []);
  }
});

test('Tela de reconfirmação (P2-009-04): a mensagem de erro continua na tela depois das atualizações periódicas (chave ausente, chave incompatível, falha de comunicação, recusa do servidor)', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const { ctx, page } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  const alheia = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = alheia.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  vincularChave(env.db, 'demo', 'i2', spki, hashChave(spki)); // chave vinculada que NÃO existe neste aparelho
  const r = await reabrirPorApi(env, a, alvo);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  await cartao.waitFor();
  const clicar = async () => { await cartao.locator('button').click(); await page.waitForSelector(`[data-erro-reabertura="${r.id}"]`); };
  const persiste = async rx => { await page.waitForTimeout(5800); assert.match(await page.locator(`[data-erro-reabertura="${r.id}"]`).innerText(), rx, 'o erro sobrevive à atualização de 5 s'); };
  await cartao.locator('input[name=conferi]').check();
  // 1) chave individual vinculada, ausente neste aparelho
  await clicar(); await persiste(/Chave individual deste aparelho não encontrada.*coordenação/);
  // 2) aparelho com outra chave (incompatível com a vinculada)
  await page.evaluate(async () => { const m = await import('/assinatura-local.js'); await m.obterOuCriarPar(JSON.parse(sessionStorage.getItem('w9-fase2-sessao')).escopo); });
  await clicar(); await persiste(/não corresponde à vinculada.*coordenação/);
  // 3) falha de comunicação
  await page.route('**/api/fase2/reaberturas/*/enviar', rota => rota.abort('connectionreset'));
  await clicar(); await persiste(/.+/);
  // 4) recusa do servidor
  await page.unroute('**/api/fase2/reaberturas/*/enviar');
  await page.route('**/api/fase2/reaberturas/*/enviar', rota => rota.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ erro: 'Versão desatualizada; recarregue' }) }));
  await clicar(); await persiste(/Versão desatualizada/);
  assert.equal(versoes(env, alvo.id).length, 0, 'nenhuma versão foi gravada');
  await foto(page, 'reconfirmar-erro-persistente');
});

test('Tela de reconfirmação (P2-009-04): atualização periódica durante a assinatura não derruba o estado da operação', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  const r = await reabrirPorApi(env, a, alvo);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  await cartao.waitFor();
  await page.route('**/api/fase2/reaberturas/*/enviar', async rota => {
    const corpo = JSON.parse(rota.request().postData() ?? '{}');
    if (!corpo.preparar_assinatura) await new Promise(ok => setTimeout(ok, 6500)); // uma atualização de 5 s acontece no meio
    await rota.continue();
  });
  await cartao.locator('input[name=conferi]').check();
  await cartao.locator('button').click();
  await page.waitForTimeout(5800);
  assert.equal(await cartao.locator('button').isDisabled(), true, 'durante a assinatura o botão continua bloqueado');
  await page.waitForSelector(`[data-assinada="${r.id}"]`);
  assert.equal(versoes(env, alvo.id).length, 1);
  assert.deepEqual(erros, []);
});

// ---- Rodada 3 do PR #9 (reauditoria 8,9): residuais P2-009-02, P2-009-03 e P2-009-04 ----
test('Tela de reconfirmação (P2-009-02 r3): ficha que não pôde ser exibida por completo bloqueia a conferência e a assinatura, mesmo com o módulo carregado', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const { ctx, page } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA, {
    // O módulo de apresentação carrega, mas linhasComprovante() lança exceção.
    pronto: p => p.route('**/comprovante-layout.js', rota => rota.fulfill({ status: 200, contentType: 'text/javascript', body: 'export function linhasComprovante(){ throw new Error("formato quebrado"); } export function matrizDescontos(){ return null; }' })),
  });
  t.after(() => ctx.close());
  const r = await reabrirPorApi(env, a, alvo);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  await cartao.waitFor();
  assert.match(await cartao.locator('[data-ficha-ilegivel]').innerText(), /não pôde ser exibida por completo/);
  assert.equal(await cartao.locator('input[name=conferi]').isDisabled(), true);
  assert.equal(await cartao.locator('button').isDisabled(), true);
  // Mesmo forçando a habilitação pela página, o manipulador revalida e não envia nada.
  let envios = 0; await page.route('**/api/fase2/reaberturas/*/enviar', rota => { envios++; rota.continue(); });
  await cartao.locator('button').evaluate(b => { b.disabled = false; b.click(); });
  await page.waitForSelector(`[data-erro-reabertura="${r.id}"]`);
  assert.match(await page.locator(`[data-erro-reabertura="${r.id}"]`).innerText(), /não pôde ser exibida por completo/);
  assert.equal(envios, 0, 'nenhuma requisição de assinatura');
  assert.equal(versoes(env, alvo.id).length, 0);
});

test('Tela de reconfirmação (P2-009-03 r3): resposta perdida e nenhuma nova tentativa — a atualização periódica reconcilia com a versão gravada (interna e individual)', async t => {
  for (const modo of ['interno', 'individual']) {
    const { env, a } = await cenario(t);
    const alvo = await prepararReaberta(env, a);
    const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
    t.after(() => ctx.close());
    if (modo === 'individual') {
      const par = await page.evaluate(async () => { const m = await import('/assinatura-local.js'); const e = JSON.parse(sessionStorage.getItem('w9-fase2-sessao')).escopo; const p = await m.obterOuCriarPar(e); return { spki: p.spki, fingerprint: p.fingerprint }; });
      vincularChave(env.db, 'demo', 'i2', par.spki, par.fingerprint);
    }
    const r = await reabrirPorApi(env, a, alvo);
    const cartao = page.locator(`[data-reabertura="${r.id}"]`);
    await cartao.waitFor();
    let perdida = 0;
    await page.route('**/api/fase2/reaberturas/*/enviar', async rota => {
      const corpo = JSON.parse(rota.request().postData() ?? '{}');
      if (corpo.preparar_assinatura || perdida) return rota.continue();
      perdida++; await rota.fetch(); await rota.abort('connectionreset');
    });
    await cartao.locator('input[name=conferi]').check();
    await cartao.locator('button').click();
    await page.waitForSelector(`[data-erro-reabertura="${r.id}"]`);
    assert.equal(versoes(env, alvo.id).length, 1, modo + ': gravada uma vez');
    // Sem clicar de novo: ao menos duas atualizações periódicas depois, a operação termina de forma inequívoca.
    await page.waitForSelector(`[data-assinada="${r.id}"]`, { timeout: 15000 });
    assert.match(await page.locator(`[data-assinada="${r.id}"]`).innerText(), /versão 2 · nota/);
    assert.equal(await page.locator(`[data-erro-reabertura="${r.id}"]`).count(), 0, 'a mensagem de erro da tentativa some ao concluir');
    await page.waitForTimeout(5600);
    assert.equal(versoes(env, alvo.id).length, 1, modo + ': nenhuma segunda versão');
    assert.equal(await page.locator(`[data-assinada="${r.id}"]`).count(), 1);
    assert.deepEqual(erros.filter(e => !/Failed to load resource/.test(e)), []);
  }
});

test('Tela de reconfirmação (P2-009-03 r4): reconciliação que falha aparece como confirmação pendente (não como reassinada confirmada) e some ao concluir', async t => {
  const { env, a } = await cenario(t);
  const alvo = await prepararReaberta(env, a);
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  const r = await reabrirPorApi(env, a, alvo);
  const cartao = page.locator(`[data-reabertura="${r.id}"]`);
  await cartao.waitFor();
  let perdida = 0, bloquear = false;
  await page.route('**/api/fase2/reaberturas/*/enviar', async rota => {
    const corpo = JSON.parse(rota.request().postData() ?? '{}');
    if (!perdida && !corpo.preparar_assinatura) { perdida++; bloquear = true; await rota.fetch(); return rota.abort('connectionreset'); }
    if (bloquear) return rota.abort('connectionreset');
    return rota.continue();
  });
  await cartao.locator('input[name=conferi]').check();
  await cartao.locator('button').click();
  // O servidor gravou, a resposta se perdeu e a reconciliação também falha: estado intermediário explícito, com o motivo.
  const pendente = page.locator(`[data-confirmacao-pendente="${r.id}"]`);
  await pendente.waitFor({ timeout: 20000 });
  assert.match(await pendente.innerText(), /Confirmação pendente/);
  assert.match(await pendente.locator(`[data-erro-reabertura="${r.id}"]`).innerText(), /não pôde ser confirmado/);
  assert.equal(await page.locator(`[data-assinada="${r.id}"]`).count(), 0, 'não aparece como reassinada confirmada');
  assert.doesNotMatch(await page.locator('#conteudo').innerText(), /Já reassinadas/, 'e também não vai para a lista de já reassinadas');
  assert.equal(versoes(env, alvo.id).length, 1, 'gravada uma única vez');
  // A comunicação volta: a recuperação automática conclui, mostra a versão e a nota e remove o aviso.
  bloquear = false;
  await page.waitForSelector(`[data-assinada="${r.id}"]`, { timeout: 20000 });
  assert.match(await page.locator(`[data-assinada="${r.id}"]`).innerText(), /versão 2 · nota/);
  assert.equal(await page.locator(`[data-confirmacao-pendente="${r.id}"]`).count(), 0);
  assert.equal(await page.locator(`[data-erro-reabertura="${r.id}"]`).count(), 0);
  assert.equal(versoes(env, alvo.id).length, 1, 'nenhuma segunda versão');
  assert.deepEqual(erros.filter(e => !/Failed to load resource/.test(e)), []);
});

test('Tela de reconfirmação (P2-009-04 r3): ficha inválida não impede as demais; erro de atualização atrasada não altera a tela', async t => {
  const { env, a } = await cenario(t);
  const alvo0 = await prepararReaberta(env, a, 0, 'Rever a dança 1');
  const alvo1 = await prepararReaberta(env, a, 1, 'Rever a dança 2');
  const r0 = await reabrirPorApi(env, a, alvo0);
  const r1 = (await reabrirOutra(env, a, alvo1, 'Equívoco na segunda dança, conferido no vídeo')).dados;
  // A versão anterior da 2ª ficha perde a integridade: a leitura dela passa a responder 409.
  env.db.exec('DROP TRIGGER IF EXISTS registro_imutavel');
  env.db.prepare("UPDATE registro_enviado SET payload=replace(payload,'\"status\":\"enviada\"','\"status\":\"enviada \"') WHERE escala_id=?").run(alvo1.id);
  const { ctx, page, erros } = await abrir(env, 'reconfirmar', 'i2', PIN_EXTRA);
  t.after(() => ctx.close());
  const boa = page.locator(`[data-reabertura="${r0.id}"]`), ruim = page.locator(`[data-reabertura="${r1.id}"]`);
  await boa.waitFor();
  await ruim.waitFor();
  assert.equal(await boa.locator('[data-ficha-completa]').count(), 1, 'a ficha válida é exibida');
  assert.equal(await page.locator(`[data-indisponivel="${r1.id}"]`).count(), 1, 'a inválida mostra o erro no próprio cartão');
  assert.equal(await ruim.locator('button, input').count(), 0, 'e não oferece assinatura');
  // Atualização atrasada que termina com erro (500) enquanto a assinatura da ficha válida acontece.
  let listas = 0, avisa; const segundaIniciou = new Promise(ok => { avisa = ok; });
  await page.route('**/api/fase2/reaberturas', async rota => {
    if (rota.request().method() !== 'GET') return rota.continue();
    if (++listas === 1) { avisa(); await new Promise(ok => setTimeout(ok, 4000)); return rota.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'falha simulada' }) }); }
    return rota.continue();
  });
  await segundaIniciou;
  await boa.locator('input[name=conferi]').check();
  await boa.locator('button').click();
  await page.waitForSelector(`[data-assinada="${r0.id}"]`);
  await page.waitForTimeout(4500); // a resposta atrasada com erro chega depois
  assert.doesNotMatch(await page.locator('#conexao').innerText(), /sem conexão/);
  assert.equal(await page.locator(`[data-assinada="${r0.id}"]`).count(), 1);
  assert.equal(versoes(env, alvo0.id).length, 1);
  assert.deepEqual(erros.filter(e => !/Failed to load resource/.test(e)), []);
  await foto(page, 'reconfirmar-ficha-invalida-e-valida');
});
