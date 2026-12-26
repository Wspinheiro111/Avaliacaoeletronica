// Ficha rápida no navegador de verdade: dançando agora, zero erro, botões de peso, trechos, o que falta, nota sozinha,
// próxima ficha e envio que espera a internet voltar. Dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iniciar, novaApresentacao, criarBanco, configRodeio, pins } from './apoio.js';
import { BLOCOS } from '../../../src/dancas.js';

const exigir = createRequire(import.meta.url);
const { chromium } = (() => { try { return exigir('playwright'); } catch { return exigir('playwright-core'); } })();
const EVID = process.env.W9_EVIDENCIAS || mkdtempSync(join(tmpdir(), 'w9-ficha-rapida-'));
mkdirSync(EVID, { recursive: true });
let navegador;
test.before(async () => { navegador = await chromium.launch(process.env.W9_CHROMIUM ? { executablePath: process.env.W9_CHROMIUM } : {}); });
test.after(() => navegador?.close());

const ficha = {
  correcao: [{ item: '1ª figura incorreta conforme transcrição: ( ) peão ( ) prenda.', pesos: [.05, .1, .2] }, { item: 'Coreografia incorreta', pesos: [.1, .5] }, { item: 'Outros', pesos: [] }],
  harmonia: [{ item: 'Outros', pesos: [.02] }], interpretacao: Array.from({ length: 9 }, (_, i) => 'Item ' + (i + 1)),
};
const dancas = Object.fromEntries(Object.values(BLOCOS).flat().map(n => [n, ficha]));

test('Avaliador preenche, envia sem internet e segue para a próxima ficha', async t => {
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas }) });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  await novaApresentacao(env, 'CTG Primeiro (fictício)');
  const b = await novaApresentacao(env, 'CTG Segundo (fictício)');
  assert.equal((await env.req('/api/fase2/tablado/' + b.id, 'POST', { acao: 'iniciar' }, env.tokens.coord)).status, 201);

  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), page = await ctx.newPage(), erros = [], dialogos = [];
  t.after(() => ctx.close());
  page.on('pageerror', e => erros.push(e.message));
  page.on('dialog', d => { dialogos.push(d.message()); d.accept(); });
  // Ditado de mentira: como o do navegador, entrega o fim da fala quando é mandado parar.
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() { window.__ditado = this; }
      fala(t) { this.onresult({ resultIndex: 0, results: [[{ transcript: t }]] }); }
      stop() { setTimeout(() => { this.fala('no final da dança'); this.onend(); }, 50); }
    };
  });
  await page.goto(env.base + '/');
  for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await page.fill(`#login input[name=${n}]`, v);
  await page.click('#login form button');
  await page.locator('#lista h3[data-secao=dancando]').waitFor();
  assert.match(await page.locator('#lista button').first().textContent(), /CTG Segundo/);
  await page.locator('#lista button').first().click();
  await page.locator('#ficha:not([hidden])').waitFor();
  const itens = page.locator('#campos article');

  // Enviar sem preencher: nada vai ao servidor e a tela diz o que falta, no lugar.
  await page.click('#enviar');
  assert.match(await page.locator('#msg').textContent(), /Falta completar os itens 1, 2, 3\. Falta o parecer\./);
  assert.equal(await page.locator('#campos .falta').count(), 4);
  assert.deepEqual(dialogos, []);

  // Um toque no peso lança o desconto; os trechos vêm do próprio item.
  await itens.nth(0).getByRole('button', { name: 'Descontar 0,1' }).click();
  await itens.nth(0).getByRole('button', { name: 'Descontar 0,05' }).click();
  await itens.nth(0).getByRole('button', { name: 'Descontar 0,05' }).click();
  assert.equal(await itens.nth(0).locator('.estado').inputValue(), 'desconto');
  assert.equal(await itens.nth(0).locator('.ocorrencias > div').count(), 3);
  assert.equal(await itens.nth(0).getByRole('button', { name: 'Descontar 0,05' }).getAttribute('data-vezes'), '2');
  await itens.nth(0).getByRole('button', { name: 'prenda', exact: true }).click();
  assert.equal(await itens.nth(0).locator('textarea').inputValue(), 'Prenda');
  assert.match(await itens.nth(2).textContent(), /não tem peso na planilha oficial/);
  // O resto, de uma vez.
  await page.click('#zerarFaltantes');
  assert.deepEqual(await page.locator('#campos .estado').evaluateAll(x => x.map(s => s.value)), ['desconto', 'zero', 'zero']);
  await page.getByRole('button', { name: 'Erros pontuais, descritos nos itens.' }).click();
  // A nota aparece sozinha, coberta.
  await page.waitForFunction(() => document.querySelector('#nota .valor-nota')?.textContent === '2,800');
  assert.equal(await page.locator('#nota').getAttribute('class'), 'coberta');
  await page.screenshot({ path: join(EVID, 'ficha-rapida.png') });

  // Enviar no meio do ditado: nada vai; o resto da fala entra no texto e a pessoa confere antes.
  const parecer = page.locator('#parecer');
  await page.locator('#parecer + .frases .falar').click();
  await page.click('#enviar');
  assert.match(await page.locator('#msg').textContent(), /ditado/);
  assert.deepEqual(dialogos, []);
  await page.waitForFunction(() => /no final da dança/.test(document.querySelector('#parecer').value));
  const ditado = await parecer.inputValue();

  // Sem internet: a pessoa confirma uma vez; o envio espera e sai sozinho quando a rede volta.
  await ctx.setOffline(true);
  await page.click('#enviar');
  await page.waitForFunction(() => /será feito sozinho quando a internet voltar/.test(document.querySelector('#msg').textContent));
  assert.equal(await page.locator('#proxima').isVisible(), true);
  // Enquanto o reenvio está em curso, a ficha aberta não aceita alteração: o que vai é o que foi confirmado.
  let soltar; const preso = new Promise(r => { soltar = r; });
  await page.route('**/api/planilhas/*/enviar', async r => { await preso; await r.continue(); });
  await ctx.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#campos').disabled, null, { timeout: 10000 });
  // Fala que chega com a ficha travada não muda o texto que está indo.
  await page.evaluate(() => window.__ditado.fala('atrasada'));
  assert.equal(await parecer.inputValue(), ditado);
  soltar();
  await page.waitForFunction(() => /enviada/.test(document.querySelector('#msg').textContent) || /Nota enviada|conferida/.test(document.body.textContent), null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#enviar').hidden, null, { timeout: 30000 });
  assert.equal(dialogos.length, 1, dialogos.join(' | '));
  const s = b.esperado.find(x => x.usuario_id === 'a1');
  assert.equal(env.db.prepare('SELECT count(*) n FROM registro_enviado WHERE escala_id IN (SELECT id FROM escala WHERE usuario_id=?)').get(s.usuario_id).n, 1);

  // Próxima ficha a um toque, sem voltar para a lista.
  const titulo = await page.locator('#grupoFicha').textContent();
  await page.click('#proxima');
  await page.waitForFunction(t => document.querySelector('#grupoFicha').textContent !== t, titulo);
  assert.match(await page.locator('#grupoFicha').textContent(), /CTG Segundo/);
  assert.equal(await page.locator('#zerarFaltantes').isVisible(), true, 'zero erro continua à mão na ficha seguinte');
  assert.deepEqual(erros, []);
});

test('Menu da coordenação: um login só, e cada etapa na sua tela', async t => {
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas }) });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  await novaApresentacao(env, 'CTG Primeiro (fictício)');
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' }), page = await ctx.newPage(), erros = [];
  t.after(() => ctx.close());
  page.on('pageerror', e => erros.push(e.message));
  const entrar = async (login, pin) => { for (const [n, v] of [['evento', 'demo'], ['login', login], ['pin', pin]]) await page.fill(`#login input[name=${n}]`, v); await page.click('#login form button'); };
  await page.goto(env.base + '/');
  await entrar('coord', pins[2]);
  await page.locator('#menu').waitFor();
  // Este servidor não tem a fase 3: as telas de inscrição não aparecem no menu.
  assert.equal(await page.locator('#menu a[href^="/fase3/"]').count(), 0);
  await page.locator('#menu a', { hasText: 'Revisão' }).click();
  await page.locator('#quesitos').waitFor();
  assert.equal(await page.locator('#login').count(), 0, 'sem pedir o código de novo');
  await page.locator('#menu a', { hasText: 'Escala' }).click();
  await page.locator('#formPreparar:not([hidden])').waitFor();
  assert.equal(await page.locator('#painel').isHidden(), true);
  assert.equal(await page.locator('#apuracao').isHidden(), true);
  await page.locator('#menu a', { hasText: 'Resultado' }).click();
  await page.waitForFunction(() => document.querySelector('#apresentacoes').options.length === 1);
  assert.match(await page.locator('#apresentacoes option').textContent(), /CTG Primeiro/, 'nome do grupo, não o código');
  assert.equal(await page.locator('#preparacao').isHidden(), true);

  // Sair encerra para todas as telas; o avaliador não recebe o menu.
  await page.click('#sair');
  await page.goto(env.base + '/fase2/coordenacao');
  await page.locator('#login').waitFor();
  await page.goto(env.base + '/');
  await entrar('a1', pins[0]);
  await page.locator('#lista button').first().waitFor();
  assert.equal(await page.locator('#menu').count(), 0);
  assert.equal(await page.locator('#inicioCoordenacao').isHidden(), true);
  assert.deepEqual(erros, []);
});
