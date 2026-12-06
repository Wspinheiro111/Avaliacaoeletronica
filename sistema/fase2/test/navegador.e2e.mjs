// Testes reais em navegador (Chromium via Playwright) das telas 08, 09 e 16.
// Fora de "npm test" porque dependem de um navegador instalado: rode com "npm run test:navegador".
// Evidências (capturas e log) vão para W9_EVIDENCIAS ou para um diretório temporário.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iniciar, novaApresentacao, enviarTodas, configRodeio, PIN_EXTRA, pins } from './apoio.js';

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

async function abrir(env, tela, login, pin) {
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => registro(`[${tela}] erro de página: ${e.message}`));
  await page.goto(env.base + '/fase2/' + tela);
  await page.fill('input[name=evento]', 'demo');
  await page.fill('input[name=login]', login);
  await page.fill('input[name=pin]', pin);
  await page.click('#login button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('#login') && document.querySelector('#conteudo')?.children.length > 0);
  return { ctx, page, token: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('w9-fase2-sessao'))?.token) };
}
const foto = (page, nome) => page.screenshot({ path: join(EVID, nome + '.png'), fullPage: true });

async function cenario(t) {
  const env = await iniciar(t, { intervaloMs: 500 });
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

test('Tela 08: rascunho sobrevive à atualização automática; versão velha recebe 409 na tela', async t => {
  const { env, a } = await cenario(t);
  const { ctx, page } = await abrir(env, 'revisor', 'rev-interpretacao', PIN_EXTRA);
  t.after(() => ctx.close());
  await page.locator('tr.celula', { hasText: 'CTG Alfa' }).click();
  await page.waitForSelector('text=Revisão · Interpretação');
  await page.locator('#conteudo tr.celula', { hasText: 'Av.' }).first().click().catch(() => {});
  await page.getByRole('button', { name: 'Comentar', exact: true }).click();
  const area = page.locator('textarea[data-chave*="|comentar|"]');
  await area.fill('Conferir item 4 com o vídeo');
  await espera(6000); // atualização automática a cada 5 s redesenha a tela
  assert.equal(await area.inputValue(), 'Conferir item 4 com o vídeo');
  assert.equal(await area.isVisible(), true);
  assert.equal(await area.evaluate(el => document.activeElement === el), true, 'foco restaurado');
  registro('[08] rascunho preservado após atualização automática');
  await foto(page, '08-rascunho-preservado');

  // Outra sessão do revisor age; a tela ainda não atualizou (consultas GET retidas) e tenta comentar com a versão velha.
  const outro = (await env.req('/api/login', 'POST', { evento: 'demo', login: 'rev-interpretacao', pin: PIN_EXTRA })).dados.token;
  await page.route('**/api/fase2/revisao**', r => r.request().method() === 'GET' ? r.abort() : r.continue());
  const v = (await env.req('/api/fase2/revisao/' + a.id, 'GET', null, outro)).dados.versao;
  assert.equal((await env.req('/api/fase2/revisao/' + a.id + '/acoes', 'POST', { acao: 'comentar', texto: 'Outra sessão', versao: v }, outro)).status, 201);
  const alerta = new Promise(r => page.once('dialog', async d => { r(d.message()); await d.dismiss(); }));
  await page.locator('textarea[data-chave*="|comentar|"] + button').click();
  const msg = await alerta;
  registro('[08] ação com versão velha: ' + msg);
  assert.match(msg, /painel mudou/);
  await page.unroute('**/api/fase2/revisao**');
  const hist = env.db.prepare("SELECT count(*) n FROM f2_revisao_acao WHERE acao='comentar'").get().n;
  assert.equal(hist, 1, 'só o comentário da outra sessão foi gravado');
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
  await n.page.waitForSelector('#login');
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
  const env = await iniciar(t, { intervaloMs: 500 });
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
  const env = await iniciar(t, { intervaloMs: 500 });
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
