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

// Um avaliador com a ficha de Correção de uma apresentação aberta, pronta para preencher.
async function abrirCorrecao(t, { ditado = false } = {}) {
  const env = await iniciar(t, { banco: criarBanco(t, { fecharAoFinal: false, dancas }) });
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  await novaApresentacao(env, 'CTG Primeiro (fictício)');
  const ctx = await navegador.newContext({ viewport: { width: 800, height: 1100 }, serviceWorkers: 'block' }), page = await ctx.newPage(), erros = [], dialogos = [];
  t.after(() => ctx.close());
  page.on('pageerror', e => erros.push(e.message));
  page.on('dialog', d => { dialogos.push(d.message()); d.accept(); });
  if (ditado) await page.addInitScript(() => { window.SpeechRecognition = class { start() {} stop() {} }; });
  const entrar = async () => {
    for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await page.fill(`#login input[name=${n}]`, v);
    await page.click('#login form button');
    await page.locator('#lista button').first().waitFor();
  };
  const abrir = async () => { await page.locator('#lista button').first().click(); await page.locator('#ficha:not([hidden])').waitFor(); };
  await page.goto(env.base + '/');
  await entrar();
  await abrir();
  const enviadas = () => env.db.prepare('SELECT count(*) n FROM registro_enviado').get().n;
  return { env, ctx, page, erros, dialogos, entrar, abrir, enviadas, itens: page.locator('#campos article') };
}
const preencherSemErro = async page => { await page.click('#zerarFaltantes'); await page.fill('#parecer', 'Sem ressalvas.'); };
const derrubarEnvio = page => page.route('**/api/planilhas/*/enviar', r => r.abort());

test('TA-01: o envio que esperava a internet segue depois de fechar a página', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await page.waitForFunction(() => /será feito sozinho quando a internet voltar/.test(document.querySelector('#msg').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  assert.equal(enviadas(), 0);
  await entrar();
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-01: ficha alterada depois de entrar na fila não é enviada sozinha', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await page.waitForFunction(() => /será feito sozinho quando a internet voltar/.test(document.querySelector('#msg').textContent));
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.waitForFunction(() => /Salvo neste aparelho/.test(document.querySelector('#estadoLocal').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-01: a rede que cai no envio final também não perde o envio ao fechar a página', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : r.abort());
  await page.click('#enviar');
  await page.waitForFunction(() => /ele segue quando você entrar de novo/.test(document.querySelector('#msg').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

const esperarFila = page => page.waitForFunction(() => /será feito sozinho quando a internet voltar/.test(document.querySelector('#msg').textContent), null, { timeout: 45000 });

test('TA-05: salvar rascunho sem rede não tira da fila o envio confirmado', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.route('**/api/planilhas/*', r => r.request().method() === 'PUT' ? r.abort() : r.continue());
  await page.click('#enviar');
  await esperarFila(page);
  await page.click('#salvar');
  assert.match(await page.locator('#msg').textContent(), /já está esperando a internet/);
  await page.unroute('**/api/planilhas/*/enviar');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-06: o zero em bloco não passa por cima de item com texto escrito', async t => {
  const { page, erros, itens } = await abrirCorrecao(t);
  await itens.nth(0).locator('textarea').fill('Prenda perdeu o passo no final');
  await page.click('#zerarFaltantes');
  assert.deepEqual(await page.locator('#campos .estado').evaluateAll(x => x.map(s => s.value)), ['pendente', 'zero', 'zero']);
  assert.match(await page.locator('#msg').textContent(), /O item 1 tem texto escrito/);
  assert.equal(await page.locator('#zerarFaltantes').isVisible(), false);
  assert.deepEqual(erros, []);
});

test('TA-07: rede que não responde não trava a tela nem as outras fichas', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  const soltos = [];
  await page.route('**/api/**', r => { soltos.push(r); });
  await page.click('#enviar');
  const antes = Date.now();
  await esperarFila(page);
  assert.ok(Date.now() - antes < 25000, 'a resposta chega no prazo do envio');
  // O reenvio fica preso: a ficha que está indo espera, as outras abrem.
  await page.unroute('**/api/**');
  await page.route('**/api/planilhas/*/enviar', r => { soltos.push(r); });
  const tentativas = soltos.length;
  // A mensagem aparece antes de a tela terminar o envio que falhou: só depois o reenvio pode começar.
  await page.waitForFunction(() => !document.querySelector('#campos').disabled);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  for (const fim = Date.now() + 10000; soltos.length === tentativas && Date.now() < fim;) await page.waitForTimeout(50);
  assert.ok(soltos.length > tentativas, 'o reenvio começou e está preso');
  assert.equal(await page.evaluate(() => document.querySelector('#campos').disabled), true, 'a ficha que está indo fica parada');
  const outra = page.locator('#lista button').nth(1), titulo = await page.locator('#grupoFicha').textContent(), cab = await page.locator('#tituloFicha').textContent();
  const idOutra = await outra.getAttribute('data-ficha');
  await outra.click();
  await page.waitForFunction(id => document.querySelector(`#lista button[data-ficha="${id}"]`)?.getAttribute('aria-current') && !document.querySelector('#campos').disabled, idOutra, { timeout: 5000 });
  assert.equal(enviadas(), 0, titulo + cab);
  assert.deepEqual(erros, []);
});

test('TA-09: trocar de ficha com o ditado ligado não joga a fala fora', async t => {
  const { page } = await abrirCorrecao(t, { ditado: true });
  await page.evaluate(() => { window.SpeechRecognition.prototype.stop = function () { this.onresult({ resultIndex: 0, results: [[{ transcript: 'fala guardada' }]] }); this.onend(); }; });
  const aberta = await page.locator('#lista button[aria-current=true]').getAttribute('data-ficha');
  await page.locator('#parecer + .frases .falar').click();
  await page.locator('#lista button').nth(1).click();
  assert.match(await page.locator('#msg').textContent(), /ditado/);
  assert.equal(await page.locator('#lista button[aria-current=true]').getAttribute('data-ficha'), aberta);
  assert.equal(await page.locator('#parecer').inputValue(), 'fala guardada');
});

test('TA-02: o aviso de que o ditado precisa de internet aparece na tela', async t => {
  const { page } = await abrirCorrecao(t, { ditado: true });
  assert.equal(await page.getByText(/Falar.*precisa de internet/).isVisible(), true);
});

test('TA-03 e TA-04: dá para desfazer o toque a mais e os descontos apagados', async t => {
  const { page, erros, itens } = await abrirCorrecao(t);
  const item = itens.nth(0), linhas = item.locator('.ocorrencias > div'), estado = item.locator('.estado');
  const toque = item.getByRole('button', { name: 'Descontar 0,1' });
  await toque.click();
  await toque.click();
  await item.getByRole('button', { name: /^Desfazer/ }).click();
  assert.equal(await linhas.count(), 1);
  assert.equal(await estado.inputValue(), 'desconto');
  await toque.click();
  await estado.selectOption('zero');
  assert.equal(await linhas.count(), 0);
  await item.getByRole('button', { name: /^Desfazer/ }).click();
  assert.equal(await linhas.count(), 2);
  assert.equal(await estado.inputValue(), 'desconto');
  assert.equal(await item.getByRole('button', { name: /^Desfazer/ }).count(), 0);
  await page.screenshot({ path: join(EVID, 'desfazer.png') });
  await toque.click();
  await page.screenshot({ path: join(EVID, 'desfazer-botao.png') });
  // Um único toque desfeito volta ao item por avaliar.
  const outro = itens.nth(1);
  await outro.getByRole('button', { name: 'Descontar 0,1' }).click();
  await outro.getByRole('button', { name: /^Desfazer/ }).click();
  assert.equal(await outro.locator('.estado').inputValue(), 'pendente');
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
