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
import { vincularChave } from '../../fase1/src/vincular-chave.js';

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
  await page.waitForFunction(() => /Quando a internet voltar, toque em Enviar agora/.test(document.querySelector('#msg').textContent));
  assert.equal(await page.locator('#proxima').isVisible(), true);
  // Enquanto o reenvio está em curso, a ficha aberta não aceita alteração: o que vai é o que foi confirmado.
  let soltar; const preso = new Promise(r => { soltar = r; });
  await page.route('**/api/planilhas/*/enviar', async r => { await preso; await r.continue(); });
  await ctx.setOffline(false);
  // A rede voltar não manda nada: o aviso fica à vista até o toque.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#pendencia').isVisible(), true);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /1 ficha confirmada SEM recebimento do servidor: /);
  assert.equal(await parecer.inputValue(), ditado);
  await page.click('#enviarAgora');
  await page.waitForFunction(() => document.querySelector('#campos').disabled, null, { timeout: 10000 });
  // Fala que chega com a ficha travada não muda o texto que está indo.
  await page.evaluate(() => window.__ditado.fala('atrasada'));
  assert.equal(await parecer.inputValue(), ditado);
  soltar();
  await page.waitForFunction(() => /enviada/.test(document.querySelector('#msg').textContent) || /Nota enviada|conferida/.test(document.body.textContent), null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#enviar').hidden, null, { timeout: 30000 });
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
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
  await page.waitForFunction(() => /Quando a internet voltar, toque em Enviar agora/.test(document.querySelector('#msg').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  assert.equal(enviadas(), 0);
  await entrar();
  await tentarAgora(page);
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('Ficha pendente: nada sai sozinho; a entrada seguinte mostra o aviso e o toque envia', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await page.locator('#pendencia').waitFor();
  await page.screenshot({ path: join(EVID, 'ficha-pendente.png') });
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(300); }
  assert.equal(enviadas(), 0, 'sem toque, nada vai');
  await page.click('#enviarAgora');
  await esperarMsg(page, /Ficha enviada|ficha enviada/);
  assert.equal(enviadas(), 1);
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
  assert.deepEqual(erros, []);
});

test('TA-01: ficha alterada depois de entrar na fila não é enviada sozinha', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await page.waitForFunction(() => /Quando a internet voltar, toque em Enviar agora/.test(document.querySelector('#msg').textContent));
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.waitForFunction(() => /Salvo neste aparelho/.test(document.querySelector('#estadoLocal').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await tentarAgora(page);
  await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-01: a rede que cai no envio final também não perde o envio ao fechar a página', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : r.abort());
  await page.click('#enviar');
  await page.waitForFunction(() => /a ficha continua guardada neste aparelho/.test(document.querySelector('#msg').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await tentarAgora(page);
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

// Toque em "Enviar agora". Primeiro um ciclo automático (cancela e confere); sem ficha pendente, não há o que tocar.
async function tentarAgora(page) {
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const botao = page.locator('#enviarAgora');
  if (!await botao.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) return;
  for (let i = 0; i < 20; i++) {
    if (!await botao.isVisible()) return;
    await botao.click().catch(() => {});
    if (!/Aguarde um instante/.test(await page.locator('#msg').textContent())) return;
    await page.waitForTimeout(150);
  }
}
const esperarFila = page => page.waitForFunction(() => /Quando a internet voltar, toque em Enviar agora/.test(document.querySelector('#msg').textContent), null, { timeout: 45000 });

test('TA-05: salvar rascunho sem rede não tira da fila o envio confirmado', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.route('**/api/planilhas/*', r => r.request().method() === 'PUT' ? r.abort() : r.continue());
  await page.click('#enviar');
  await esperarFila(page);
  await page.click('#salvar');
  assert.match(await page.locator('#msg').textContent(), /já está confirmada e aguardando envio/);
  await page.unroute('**/api/planilhas/*/enviar');
  await tentarAgora(page);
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
  await tentarAgora(page);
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

test('TA-13: calcular durante o reenvio não destrava a ficha que está indo', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.waitForFunction(() => !document.querySelector('#campos').disabled);
  await page.unroute('**/api/planilhas/*/enviar');
  let soltar; const preso = new Promise(r => { soltar = r; });
  let presos = 0;
  await page.route('**/api/planilhas/*/enviar', async r => { presos++; await preso; await r.continue(); });
  await tentarAgora(page);
  for (const fim = Date.now() + 10000; !presos && Date.now() < fim;) await page.waitForTimeout(50);
  await page.click('#calcular');
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => document.querySelector('#campos').disabled), true, 'a ficha que está indo fica parada');
  soltar();
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 10000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-14: fechar a página no meio da transmissão não perde o envio confirmado', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  let presos = 0;
  await page.route('**/api/planilhas/*/enviar', () => { presos++; });
  await page.click('#enviar');
  for (const fim = Date.now() + 10000; !presos && Date.now() < fim;) await page.waitForTimeout(50);
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  assert.equal(enviadas(), 0);
  await entrar();
  await tentarAgora(page);
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-14: envio recusado pelo servidor não é repetido sozinho na entrada seguinte', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.fulfill({ status: 409, contentType: 'application/json', body: '{"erro":"recusado no teste"}' }));
  await page.click('#enviar');
  await page.waitForFunction(() => /recusado no teste/.test(document.querySelector('#msg').textContent));
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar();
  await tentarAgora(page);
  await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-15: a fila volta quando a lista falha na entrada e responde depois', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await page.route('**/api/planilhas', r => r.abort());
  for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await page.fill(`#login input[name=${n}]`, v);
  await page.click('#login form button');
  await page.waitForFunction(() => /Sem comunicação/.test(document.querySelector('#msg').textContent));
  await page.unroute('**/api/planilhas');
  await tentarAgora(page);
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 8000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-15: ficha alterada antes de a lista voltar não é enviada sozinha', async t => {
  const { page, erros, abrir, enviadas } = await abrirCorrecao(t);
  const id = await page.locator('#lista button[aria-current=true]').getAttribute('data-ficha');
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.waitForFunction(() => !document.querySelector('#campos').disabled);
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.unroute('**/api/planilhas/*/enviar');
  await tentarAgora(page);
  await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0, id + String(abrir));
  assert.deepEqual(erros, []);
});

test('TA-16: resposta atrasada da sessão anterior não redesenha a lista de outro avaliador', async t => {
  const { env, page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.waitForFunction(() => !document.querySelector('#campos').disabled);
  await page.unroute('**/api/planilhas/*/enviar');
  const nomes = () => page.locator('#lista .avaliador').allTextContents();
  const doA = (await nomes())[0];
  // A última consulta do tablado do reenvio fica presa (é a segunda depois do envio).
  let consultas = 0, soltar; const preso = new Promise(r => { soltar = r; });
  await page.route('**/api/fase2/agora', async r => { if (++consultas === 2) { const resposta = await r.fetch(); await preso; return r.fulfill({ response: resposta }); } return r.continue(); });
  await page.click('#enviarAgora');
  for (const fim = Date.now() + 10000; consultas < 2 && Date.now() < fim;) await page.waitForTimeout(50);
  assert.equal(enviadas(), 1);
  await page.click('#sair');
  for (const [n, v] of [['evento', 'demo'], ['login', 'a2'], ['pin', pins[1]]]) await page.fill(`#login input[name=${n}]`, v);
  await page.click('#login form button');
  await page.waitForFunction(a => { const x = document.querySelector('#lista .avaliador'); return x && x.textContent !== a; }, doA);
  const doB = await nomes();
  await page.evaluate(() => { window.__vistos = []; new MutationObserver(() => window.__vistos.push(document.querySelector('#lista .avaliador')?.textContent)).observe(document.querySelector('#lista'), { childList: true }); });
  soltar();
  await page.waitForTimeout(800);
  assert.equal((await page.evaluate(() => window.__vistos)).includes(doA), false, 'a lista do avaliador anterior não aparece nem por um instante');
  assert.deepEqual(await nomes(), doB, String(env.base));
  assert.deepEqual(erros, []);
});

test('TA-18: o Desfazer não fica com o valor antigo depois de mudar o peso', async t => {
  const { page, erros, itens } = await abrirCorrecao(t);
  const item = itens.nth(0);
  await item.getByRole('button', { name: 'Descontar 0,1' }).click();
  await item.locator('.ocorrencias .peso').selectOption('0.2');
  assert.equal(await item.getByRole('button', { name: /^Desfazer 0,1/ }).count(), 0);
  assert.equal(await item.locator('.ocorrencias > div').count(), 1);
  assert.deepEqual(erros, []);
});

test('TA-17: o campo Quem das fichas de Correção mostra "Não se aplica" por inteiro no tablet', async t => {
  const { page, erros, itens } = await abrirCorrecao(t);
  await itens.nth(0).getByRole('button', { name: 'Descontar 0,1' }).click();
  for (const [width, height] of [[1024, 768], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    const sobra = await itens.nth(0).locator('.quem').evaluate(s => {
      const e = getComputedStyle(s), c = document.createElement('canvas').getContext('2d');
      c.font = e.fontWeight + ' ' + e.fontSize + ' ' + e.fontFamily;
      return s.clientWidth - parseFloat(e.paddingLeft) - parseFloat(e.paddingRight) - c.measureText('Não se aplica').width - 20;
    });
    assert.ok(sobra >= 0, `faltam ${Math.ceil(-sobra)} px em ${width}x${height}`);
    await page.screenshot({ path: join(EVID, `quem-${width}.png`) });
  }
  assert.deepEqual(erros, []);
});

test('Recolher a lista dá mais altura à ficha, e a lista volta num toque', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await page.setViewportSize({ width: 1024, height: 768 });
  const topo = async () => (await page.locator('#campos article').first().boundingBox()).y;
  const antes = await topo();
  await page.getByRole('button', { name: 'Recolher a lista' }).click();
  assert.equal(await page.locator('#lista').isVisible(), false);
  assert.ok(antes - await topo() >= 100);
  await page.screenshot({ path: join(EVID, 'lista-recolhida.png') });
  await page.getByRole('button', { name: 'Mostrar a lista' }).click();
  assert.equal(await page.locator('#lista').isVisible(), true);
  assert.deepEqual(erros, []);
});

// Cada etapa do envio contra cada resposta. Só a recusa do servidor cancela um envio confirmado.
const json = (status, corpo) => r => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
const RESPOSTAS = {
  'sem rede': { rota: r => r.abort(), espera: true },
  'prazo esgotado': { rota: () => {}, espera: true },
  '401': { rota: json(401, { erro: 'Sessão expirada' }), espera: true, entrarDeNovo: true },
  '403': { rota: json(403, { erro: 'recusado no teste' }) },
  '409': { rota: json(409, { erro: 'recusado no teste' }) },
  '429': { rota: json(429, { erro: 'muitas tentativas' }), espera: true },
  '500': { rota: json(500, { erro: 'Erro interno' }), espera: true },
  '503': { rota: json(503, { erro: 'Banco local indisponível.' }), espera: true },
  'página que não é do servidor': { rota: r => r.fulfill({ status: 403, contentType: 'text/html', body: '<h1>rede do ginásio</h1>' }), espera: true },
  'sucesso vazio': { rota: json(200, {}), espera: true },
  'sucesso nulo': { rota: json(200, null), espera: true },
  'sucesso pela metade': { rota: json(200, { status: 'enviada' }), espera: true },
  '503 sem conteúdo': { rota: json(503, null), espera: true },
  'resposta perdida depois de gravar': { rota: async r => { await r.fetch(); await r.abort(); }, espera: true, grava: true },
};
const ETAPAS = { 'na preparação': r => !!r.postDataJSON().preparar_assinatura, 'no envio final': r => !r.postDataJSON().preparar_assinatura };
// Volta a tentar já, sem esperar o intervalo que a tela respeita depois de um servidor com defeito.
const naFila = page => page.locator('#lista button[aria-current=true] .situacao').textContent().then(x => x === 'aguardando envio' || x === 'confirmar recebimento');
const travada = page => page.evaluate(() => document.querySelector('#campos').disabled);
for (const [etapa, daEtapa] of Object.entries(ETAPAS)) for (const [nome, caso] of Object.entries(RESPOSTAS)) {
  if (caso.grava && etapa === 'na preparação') continue;
  if (nome === 'prazo esgotado' && etapa === 'na preparação') continue;
  for (const fechando of [false, true]) {
    if (nome === 'prazo esgotado' && fechando) continue;
    test(`Envio: ${nome} ${etapa}, ${fechando ? 'fechando a página' : 'com a página aberta'}`, async t => {
      const { page, erros, entrar, abrir, enviadas } = await abrirCorrecao(t);
      await preencherSemErro(page);
      let falhar = true;
      await page.route('**/api/planilhas/*/enviar', r => falhar && daEtapa(r.request()) ? caso.rota(r) : r.continue());
      await page.click('#enviar');
      await page.waitForFunction(() => /ficha continua guardada|recusado|Erro interno/.test(document.querySelector('#msg').textContent) && !document.querySelector('#salvar').disabled, null, { timeout: 30000 });
      const msg = await page.locator('#msg').textContent();
      falhar = false;
      if (!caso.espera) {
        assert.match(msg, /recusado e não será repetido/);
        assert.equal(await naFila(page), false, 'recusada não fica esperando');
        assert.equal(await travada(page), false, 'recusada volta a aceitar alteração');
        if (fechando) { await page.reload(); await entrar(); }
        await tentarAgora(page);
        await page.waitForTimeout(800);
        assert.equal(enviadas(), 0, 'recusada não é repetida sozinha');
        if (!fechando) {
          await page.fill('#parecer', 'Corrigido.');
          await page.click('#enviar');
          await page.waitForFunction(() => /^Ficha enviada/.test(document.querySelector('#msg').textContent));
          assert.equal(enviadas(), 1);
        }
      } else {
        assert.match(msg, /Enviar agora|continua guardada/);
        assert.equal(await naFila(page), true, 'confirmada fica esperando');
        assert.equal(enviadas(), caso.grava ? 1 : 0);
        // Na dúvida sobre o que chegou, a ficha não muda.
        if (etapa === 'no envio final') assert.equal(await travada(page), true);
        if (fechando) { await page.reload(); await entrar(); await tentarAgora(page); }
        else if (caso.entrarDeNovo) { await tentarAgora(page); await page.waitForTimeout(800); assert.equal(enviadas(), 0, 'sem entrada válida não insiste'); await page.click('#sair'); await entrar(); await tentarAgora(page); }
        else await tentarAgora(page);
        // Se já tinha chegado, o toque só busca o recibo (TA-43); a ficha não vai de novo.
        await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 10000 });
        assert.equal(enviadas(), 1, 'uma vez só');
      }
      assert.deepEqual(erros, []);
    });
  }
}

test('Envio: servidor com defeito é tentado de novo sem insistir a cada instante', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await preencherSemErro(page);
  let pedidos = 0;
  await page.route('**/api/planilhas/*/enviar', r => { pedidos++; return json(429, { erro: 'muitas tentativas' })(r); });
  await page.click('#enviar');
  await page.waitForFunction(() => /tentar de novo/.test(document.querySelector('#msg').textContent) && !document.querySelector('#salvar').disabled);
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(150); }
  assert.equal(pedidos, 1);
  await tentarAgora(page);
  await page.waitForTimeout(500);
  assert.equal(pedidos, 2);
  assert.equal(await naFila(page), true);
  assert.deepEqual(erros, []);
});

test('Envio: recusa sem conseguir conferir a ficha mantém a trava até reabrir e reenviar', async t => {
  const { page, erros, entrar, abrir, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  let falhar = true;
  await page.route('**/api/planilhas/*/enviar', r => falhar && !r.request().postDataJSON().preparar_assinatura ? json(409, { erro: 'recusado no teste' })(r) : r.continue());
  await page.route('**/api/planilhas/*', r => falhar && r.request().method() === 'GET' ? r.abort() : r.continue());
  await page.click('#enviar');
  await page.waitForFunction(() => /recusado e não será repetido/.test(document.querySelector('#msg').textContent) && !document.querySelector('#salvar').disabled);
  assert.equal(await travada(page), true, 'sem conferir, a dúvida continua');
  falhar = false;
  await page.reload();
  await entrar();
  await tentarAgora(page);
  await page.waitForTimeout(800);
  assert.equal(enviadas(), 0, 'recusada não é repetida sozinha');
  await abrir();
  await page.click('#enviar');
  await page.waitForFunction(() => /^Ficha enviada/.test(document.querySelector('#msg').textContent));
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

// O banco do aparelho passa a recusar gravações (tudo, ou só a de número "so" a partir de agora). Recarregar desfaz.
const falharGravacao = (page, so = 0) => page.evaluate(so => {
  const original = window.__put ??= IDBObjectStore.prototype.put; let n = 0;
  IDBObjectStore.prototype.put = function (...a) { if (!so || ++n === so) throw new DOMException('sem espaço', 'QuotaExceededError'); return original.apply(this, a); };
}, so);
const voltarAGravar = page => page.evaluate(() => { IDBObjectStore.prototype.put = window.__put; if (window.__set) Storage.prototype.setItem = window.__set; });
const semAnotacaoAParte = page => page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new DOMException('cheio', 'QuotaExceededError'); }; });
const esperarMsg = (page, re) => page.waitForFunction(f => new RegExp(f, 'i').test(document.querySelector('#msg').textContent) && !document.querySelector('#salvar').disabled, re.source, { timeout: 15000 });
const recusar = json(409, { erro: 'recusado no teste' });

test('TA-21: o que uma aba cancelou a outra não manda', async t => {
  const { env, ctx, page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  const outra = await ctx.newPage(); let pedidos = 0;
  outra.on('pageerror', e => erros.push(e.message));
  outra.on('dialog', d => d.accept());
  await derrubarEnvio(outra);
  await outra.goto(env.base + '/');
  for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await outra.fill(`#login input[name=${n}]`, v);
  await outra.click('#login form button');
  await outra.locator('#lista button .situacao', { hasText: 'aguardando envio' }).waitFor();
  await page.unroute('**/api/planilhas/*/enviar');
  await page.route('**/api/planilhas/*/enviar', recusar);
  await tentarAgora(page);
  await page.waitForFunction(() => /recusado e não será repetido/.test(document.querySelector('#msg').textContent));
  await outra.unroute('**/api/planilhas/*/enviar');
  outra.on('request', r => { if (r.url().endsWith('/enviar')) pedidos++; });
  await tentarAgora(outra);
  await outra.waitForTimeout(1500);
  assert.equal(pedidos, 0);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-22: recusa com o aparelho sem gravar continua cancelada depois de fechar a página', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await falharGravacao(page); return recusar(r); });
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  await page.unroute('**/api/planilhas/*/enviar');
  await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-22: sem conseguir anotar em lugar nenhum, a tela não dá o cancelamento como certo e anota quando puder', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await falharGravacao(page); await semAnotacaoAParte(page); return recusar(r); });
  await page.click('#enviar');
  await esperarMsg(page, /não conseguiu anotar o cancelamento/);
  assert.doesNotMatch(await page.locator('#msg').textContent(), /não será repetido/);
  await page.unroute('**/api/planilhas/*/enviar');
  await tentarAgora(page); await page.waitForTimeout(800);
  assert.equal(enviadas(), 0, 'não manda nem antes de conseguir anotar');
  await voltarAGravar(page);
  await tentarAgora(page); await page.waitForTimeout(1500);
  await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-22: fechar a página enquanto a recusa ainda é conferida não devolve o envio à fila', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  let conferindo = false;
  // Recusa no envio final: só aí há dúvida a consultar.
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? (conferindo = true) : r.continue());
  await page.click('#enviar');
  for (const fim = Date.now() + 10000; !conferindo && Date.now() < fim;) await page.waitForTimeout(50);
  assert.equal(conferindo, true);
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar'); await page.unroute('**/api/planilhas/*');
  await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

// As gravações de um envio que dá certo: a confirmação, a marca de envio em dúvida e a retirada da cópia.
for (const [n, etapa, depois] of [[1, 'na confirmação', 0], [2, 'antes do envio final', 1], [3, 'depois do recebimento', 1]]) {
  test(`Envio: o aparelho não grava ${etapa}`, async t => {
    const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
    await preencherSemErro(page);
    // Sai do campo antes: a gravação da última alteração não entra na conta.
    await page.locator('#parecer').blur();
    await page.waitForTimeout(1500);
    await falharGravacao(page, n);
    await page.click('#enviar');
    await esperarMsg(page, n === 3 ? /ficha enviada/ : /sem espaço/);
    assert.equal(enviadas(), n === 3 ? 1 : 0);
    await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(2000);
    assert.equal(enviadas(), depois, 'só o que ficou autorizado vai');
    assert.deepEqual(erros, []);
  });
}

test('Envio: alteração que não pôde ser gravada tira a autorização do conteúdo antigo', async t => {
  const { page, erros, entrar, abrir, enviadas, itens } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.abort());
  await page.click('#enviar');
  await esperarFila(page);
  // Sem rede na preparação não há dúvida sobre o que chegou: a ficha aceita alteração.
  await falharGravacao(page);
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.waitForFunction(() => /não gravadas/.test(document.querySelector('#estadoLocal').textContent));
  await page.unroute('**/api/planilhas/*/enviar');
  await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-22: alteração sem conseguir anotar em lugar nenhum fica pendente e é anotada quando puder', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await falharGravacao(page); await semAnotacaoAParte(page);
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.waitForFunction(() => /Não feche esta página/.test(document.querySelector('#msg').textContent));
  await voltarAGravar(page);
  await page.unroute('**/api/planilhas/*/enviar');
  await tentarAgora(page); await page.waitForTimeout(1500);
  await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-23: conferência vazia depois da recusa não destrava a ficha', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? json(200, {})(r) : r.continue());
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  assert.equal(await travada(page), true);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-23: rascunho sem confirmação do servidor não apaga a cópia do aparelho', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*', r => r.request().method() === 'PUT' ? json(200, {})(r) : r.continue());
  await page.click('#salvar');
  await esperarMsg(page, /sem confirmar/);
  assert.doesNotMatch(await page.locator('#msg').textContent(), /Rascunho salvo/);
  await page.reload();
  assert.equal(await page.evaluate(() => new Promise(ok => { const r = indexedDB.open('w9-rascunhos'); r.onsuccess = () => { const g = r.result.transaction('fichas').objectStore('fichas').getAll(); g.onsuccess = () => ok(g.result.filter(x => x.raw).length); }; })), 1);
  assert.deepEqual(erros, []);
});

// Quinta auditoria: estados do envio e as passagens entre eles.
async function abrirOutraAba(env, ctx, erros) {
  const outra = await ctx.newPage();
  outra.on('pageerror', e => erros.push(e.message));
  outra.on('dialog', d => d.accept());
  await outra.goto(env.base + '/');
  for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await outra.fill(`#login input[name=${n}]`, v);
  await outra.click('#login form button');
  await outra.locator('#lista button').first().click();
  await outra.locator('#ficha:not([hidden])').waitFor();
  return outra;
}
// Segura a preparação até soltar; conta os envios finais.
async function segurarPreparacao(page) {
  const estado = { finais: 0 };
  let chegou, soltar;
  estado.chegou = new Promise(r => { chegou = r; });
  const solta = new Promise(r => { soltar = r; });
  estado.soltar = soltar;
  await page.route('**/api/planilhas/*/enviar', async r => {
    if (!r.request().postDataJSON().preparar_assinatura) { estado.finais++; return r.continue(); }
    chegou(); await solta; return r.continue();
  });
  return estado;
}
for (const caminho of ['no primeiro envio', 'na repetição da fila']) {
  test(`TA-25: outra aba altera a ficha durante a preparação ${caminho}`, async t => {
    const { env, ctx, page, erros, enviadas, entrar } = await abrirCorrecao(t);
    await preencherSemErro(page);
    await page.locator('#parecer').blur();
    await page.waitForTimeout(1500);
    const outra = await abrirOutraAba(env, ctx, erros);
    if (caminho !== 'no primeiro envio') {
      await derrubarEnvio(page);
      await page.click('#enviar');
      await esperarFila(page);
      await page.unroute('**/api/planilhas/*/enviar');
    }
    const preparo = await segurarPreparacao(page);
    if (caminho === 'no primeiro envio') await page.click('#enviar'); else await tentarAgora(page);
    await preparo.chegou;
    await outra.fill('#parecer', 'Mudei de ideia na outra aba.');
    preparo.soltar();
    await page.waitForFunction(() => /alterada depois da confirmação/.test(document.querySelector('#msg').textContent));
    await page.waitForTimeout(800);
    assert.equal(preparo.finais, 0);
    assert.equal(enviadas(), 0);
    await outra.close();
    await page.reload(); await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
    assert.equal(preparo.finais, 0);
    assert.equal(enviadas(), 0);
    assert.deepEqual(erros, []);
  });
}

const RECIBOS = {
  'sem identificação da ficha': r => { delete r.escala_id; },
  'de outra ficha': r => { r.escala_id = 'outra'; },
  'com versão que é verdadeiro': r => { r.versao = true; },
  'com versão em texto': r => { r.versao = String(r.versao); },
  'sem o conteúdo': r => { delete r.dados; },
  'sem assinatura': r => { delete r.assinatura; },
  'sem o pedido': r => { delete r.requisicao; },
  'de outro conteúdo': r => { r.requisicao.hash = '0'.repeat(64); },
  'com repetição que é texto': r => { r.repeticao = 'sim'; },
  'com conteúdo vazio': r => { r.dados = {}; },
  'com itens a menos': r => { r.dados.itens = []; },
  'com assinatura que não é assinatura': r => { r.assinatura = 'x'; },
  'com data que não é data': r => { r.assinado_em = 'x'; },
};
for (const [nome, estragar] of Object.entries(RECIBOS)) {
  test(`TA-26: recibo ${nome} não apaga a cópia do aparelho`, async t => {
    const { page, erros, enviadas } = await abrirCorrecao(t);
    await preencherSemErro(page);
    await page.route('**/api/planilhas/*/enviar', async r => {
      if (r.request().postDataJSON().preparar_assinatura) return r.continue();
      const resposta = await r.fetch(), corpo = await resposta.json();
      estragar(corpo);
      return r.fulfill({ response: resposta, json: corpo });
    });
    await page.click('#enviar');
    await esperarMsg(page, /respondeu sem confirmar/);
    assert.equal(await naFila(page), true);
    assert.equal(await page.locator('#descartarLocal').isHidden(), true);
    // O servidor tinha gravado: o pedido repetido traz o recibo inteiro e encerra.
    await page.unroute('**/api/planilhas/*/enviar');
    await tentarAgora(page);
    await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 10000 });
    assert.equal(enviadas(), 1);
    assert.deepEqual(erros, []);
  });
}

// Recusa que o aparelho não consegue anotar em lugar nenhum: o cancelamento fica pendente nesta aba.
async function recusarSemAnotar(page) {
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await falharGravacao(page); await semAnotacaoAParte(page); return recusar(r); });
  await page.click('#enviar');
  await esperarMsg(page, /não conseguiu anotar o cancelamento/);
  await page.unroute('**/api/planilhas/*/enviar');
}
test('TA-27: Salvar não devolve à fila um envio com cancelamento pendente', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await recusarSemAnotar(page);
  await page.click('#salvar');
  await page.waitForTimeout(800);
  await tentarAgora(page); await page.waitForTimeout(1500);
  await tentarAgora(page); await page.waitForTimeout(800);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-28: consulta incompleta não destrava a ficha', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? r.fulfill({ json: { ficha: [], cabecalho: {}, planilha: { status: 'rascunho' } } }) : r.continue());
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  assert.equal(await travada(page), true);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-29: cancelamento anotado mais tarde confere o servidor e destrava a ficha', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await recusarSemAnotar(page);
  assert.equal(await travada(page), true);
  await voltarAGravar(page);
  await tentarAgora(page);
  await page.waitForFunction(() => !document.querySelector('#campos').disabled, null, { timeout: 10000 });
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-29: sem resposta na hora, a ficha oferece conferir a situação sem reenviar', async t => {
  const { page, erros, enviadas, entrar, abrir } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? r.abort() : r.continue());
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  await page.unroute('**/api/planilhas/*/enviar'); await page.unroute('**/api/planilhas/*');
  await page.reload(); await entrar(); await abrir();
  assert.equal(await travada(page), true);
  await page.click('#conferirEnvio');
  await esperarMsg(page, /voltou a aceitar alteração/);
  assert.equal(await travada(page), false);
  assert.equal(await page.locator('#conferirEnvio').isHidden(), true);
  await tentarAgora(page); await page.waitForTimeout(1000);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-30: fechar a página antes de a alteração ser gravada não deixa o conteúdo antigo autorizado', async t => {
  const { page, erros, enviadas, entrar } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  // A gravação cifrada nunca termina.
  await page.evaluate(() => { crypto.subtle.encrypt = () => new Promise(() => {}); });
  await page.fill('#parecer', 'Mudei de ideia.');
  await page.reload();
  await page.unroute('**/api/planilhas/*/enviar');
  await entrar(); await tentarAgora(page); await page.waitForTimeout(1500);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

// Sexta auditoria: o que não pode ser gravado, o que comprova o conteúdo e a identidade de cada confirmação.
test('TA-31: cancelamento que uma aba não consegue gravar também segura as outras', async t => {
  const { env, ctx, page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  const outra = await ctx.newPage(); let pedidos = 0;
  outra.on('pageerror', e => erros.push(e.message));
  outra.on('dialog', d => d.accept());
  await derrubarEnvio(outra);
  await outra.goto(env.base + '/');
  for (const [n, v] of [['evento', 'demo'], ['login', 'a1'], ['pin', pins[0]]]) await outra.fill(`#login input[name=${n}]`, v);
  await outra.click('#login form button');
  await outra.locator('#lista button .situacao', { hasText: 'aguardando envio' }).waitFor();
  await page.unroute('**/api/planilhas/*/enviar');
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await falharGravacao(page); await semAnotacaoAParte(page); return recusar(r); });
  await tentarAgora(page);
  await page.waitForFunction(() => /não conseguiu anotar o cancelamento/.test(document.querySelector('#msg').textContent));
  await outra.unroute('**/api/planilhas/*/enviar');
  outra.on('request', r => { if (r.url().endsWith('/enviar')) pedidos++; });
  await tentarAgora(outra); await outra.waitForTimeout(1500);
  await tentarAgora(outra); await outra.waitForTimeout(800);
  assert.equal(pedidos, 0);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-31: alteração em outra aba que não consegue gravar a marca cancela o envio em andamento', async t => {
  const { env, ctx, page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.locator('#parecer').blur();
  await page.waitForTimeout(1500);
  const outra = await abrirOutraAba(env, ctx, erros);
  const preparo = await segurarPreparacao(page);
  await page.click('#enviar');
  await preparo.chegou;
  await semAnotacaoAParte(outra);
  await outra.fill('#parecer', 'Mudei de ideia na outra aba.');
  preparo.soltar();
  await page.waitForFunction(() => /alterada depois da confirmação/.test(document.querySelector('#msg').textContent));
  await page.waitForTimeout(800);
  assert.equal(preparo.finais, 0);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

for (const semMarca of [false, true]) {
  test(`TA-31: alteração durante a assinatura individual${semMarca ? ', sem conseguir gravar a marca,' : ''} impede o envio`, async t => {
    const { env, ctx, page, erros, enviadas, entrar, abrir } = await abrirCorrecao(t);
    const { dados } = await env.req('/api/login', 'POST', { evento: 'demo', login: 'a1', pin: pins[0] });
    const par = await page.evaluate(async scope => { const m = await import('/assinatura-local.js'); const { spki, fingerprint } = await m.obterOuCriarPar(scope); return { spki, fingerprint }; }, dados.localScope);
    vincularChave(env.db, 'demo', 'a1', par.spki, par.fingerprint);
    await page.reload(); await entrar(); await abrir();
    await preencherSemErro(page);
    await page.locator('#parecer').blur();
    await page.waitForTimeout(1500);
    const outra = await abrirOutraAba(env, ctx, erros);
    let finais = 0;
    page.on('request', r => { if (r.url().endsWith('/enviar') && !r.postDataJSON().preparar_assinatura) finais++; });
    page.removeAllListeners('dialog');
    let assinou = false;
    page.on('dialog', async d => {
      if (/Assinar individualmente/.test(d.message())) {
        if (semMarca) await semAnotacaoAParte(outra);
        await outra.fill('#parecer', 'Mudei de ideia enquanto assinava.');
        assinou = true;
      }
      await d.accept();
    });
    await page.click('#enviar');
    await page.waitForFunction(() => /alterada depois da confirmação/.test(document.querySelector('#msg').textContent));
    assert.equal(assinou, true);
    assert.equal(finais, 0);
    assert.equal(enviadas(), 0);
    assert.deepEqual(erros, []);
  });
}

const RASCUNHOS = {
  'com conteúdo vazio': r => { r.dados = {}; },
  'sem o resumo do conteúdo': r => { delete r.resumo; },
  'de outro conteúdo': r => { r.resumo = '0'.repeat(64); },
};
for (const [nome, estragar] of Object.entries(RASCUNHOS)) {
  test(`TA-32: resposta de rascunho ${nome} não apaga a cópia do aparelho`, async t => {
    const { page, erros } = await abrirCorrecao(t);
    await preencherSemErro(page);
    await page.route('**/api/planilhas/*', async r => {
      if (r.request().method() !== 'PUT') return r.continue();
      const resposta = await r.fetch(), corpo = await resposta.json();
      estragar(corpo);
      return r.fulfill({ response: resposta, json: corpo });
    });
    await page.click('#salvar');
    await esperarMsg(page, /respondeu sem confirmar/);
    assert.equal(await page.locator('#descartarLocal').isHidden(), false);
    assert.doesNotMatch(await page.locator('#estadoLocal').textContent(), /Recebido/);
    assert.deepEqual(erros, []);
  });
}

const CONSULTAS = {
  'com item nulo': r => { r.ficha = [null]; },
  'com itens a menos': r => { r.ficha = r.ficha.slice(1); },
  'com regra vazia': r => { r.regra = {}; },
  'com integridade desconhecida': r => { r.integridade = { estado: 'inventado' }; },
  'com outro quesito': r => { r.cabecalho.quesito = 'harmonia'; },
};
for (const [nome, estragar] of Object.entries(CONSULTAS)) {
  test(`TA-33: consulta ${nome} não destrava a ficha`, async t => {
    const { page, erros, enviadas } = await abrirCorrecao(t);
    await preencherSemErro(page);
    await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
    await page.route('**/api/planilhas/*', async r => {
      if (r.request().method() !== 'GET') return r.continue();
      const resposta = await r.fetch(), corpo = await resposta.json();
      estragar(corpo);
      return r.fulfill({ response: resposta, json: corpo });
    });
    await page.click('#enviar');
    await esperarMsg(page, /recusado e não será repetido/);
    assert.equal(await travada(page), true);
    assert.equal(enviadas(), 0);
    assert.deepEqual(erros, []);
  });
}

// TA-40: tamanho certo não basta; a planilha consultada tem de trazer itens de verdade.
for (const [nome, estragar] of Object.entries({
  'com os itens num texto': r => { r.planilha.dados.itens = 'x'.repeat(r.ficha.length); },
  'com um item vazio': r => { r.planilha.dados.itens[0] = null; },
  'com item sem situação': r => { delete r.planilha.dados.itens[0].estado; },
  // TA-41: situação e ocorrências incompletas também não destravam.
  'com zero sem descritivo': r => { delete r.planilha.dados.itens[0].descritivo; },
  'com desconto sem ocorrências': r => { r.planilha.dados.itens[0].estado = 'desconto'; },
  'com ocorrência sem quem': r => { r.planilha.dados.itens[0].estado = 'desconto'; r.planilha.dados.itens[0].ocorrencias = [{ valor: 0.02 }]; },
})) {
  test(`TA-40: consulta ${nome} não destrava a ficha`, async t => {
    const { page, erros, enviadas } = await abrirCorrecao(t);
    await preencherSemErro(page);
    await page.click('#salvar');
    await esperarMsg(page, /Rascunho salvo/);
    await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
    await page.route('**/api/planilhas/*', async r => {
      if (r.request().method() !== 'GET') return r.continue();
      const resposta = await r.fetch(), corpo = await resposta.json();
      estragar(corpo);
      return r.fulfill({ response: resposta, json: corpo });
    });
    await page.click('#enviar');
    await esperarMsg(page, /recusado e não será repetido/);
    assert.equal(await travada(page), true);
    assert.equal(enviadas(), 0);
    assert.deepEqual(erros, []);
  });
}

test('TA-34: conferência antiga não retira a autorização de uma confirmação nova', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', r => r.request().postDataJSON().preparar_assinatura ? r.continue() : recusar(r));
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? r.abort() : r.continue());
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  await page.unroute('**/api/planilhas/*/enviar');
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*');
  await tentarAgora(page); await page.waitForTimeout(1500);
  await page.unroute('**/api/planilhas/*/enviar');
  await tentarAgora(page);
  await page.waitForFunction(() => /ficha enviada/i.test(document.querySelector('#msg').textContent), null, { timeout: 10000 });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-32: rascunho com resposta completa é recebido e a cópia sai do aparelho', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.click('#salvar');
  await esperarMsg(page, /Rascunho salvo/);
  assert.match(await page.locator('#estadoLocal').textContent(), /Recebido/);
  assert.deepEqual(erros, []);
});

test('Conferência sem envio em dúvida não reserva a ficha enquanto quem avalia escreve', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', recusar);
  // A consulta nunca responde: com a ficha reservada esperando por ela, a gravação seguinte falharia.
  await page.route('**/api/planilhas/*', r => r.request().method() === 'GET' ? undefined : r.continue());
  await page.click('#enviar');
  await esperarMsg(page, /recusado e não será repetido/);
  await tentarAgora(page);
  await page.fill('#parecer', 'Corrigido.');
  await page.locator('#parecer').blur();
  await page.waitForFunction(() => /Salvo neste aparelho/.test(document.querySelector('#estadoLocal').textContent), null, { timeout: 8000 });
  assert.equal(await travada(page), false);
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

// TA-35: o aviso mostra o que está gravado no aparelho, não o que a aba lembra.
const aviso = page => page.locator('#pendenciaTexto').textContent();
test('TA-35: falha do aparelho no toque não apaga o aviso da ficha ainda pendente', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*/enviar');
  await falharGravacao(page);
  await page.click('#enviarAgora');
  await esperarMsg(page, /não foi enviada/);
  await page.waitForTimeout(800);
  assert.equal(enviadas(), 0);
  assert.equal(await page.locator('#pendencia').isVisible(), true, 'a ficha continua pendente');
  await voltarAGravar(page);
  await page.click('#enviarAgora');
  await esperarMsg(page, /ficha enviada/);
  assert.equal(enviadas(), 1);
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
  assert.deepEqual(erros, []);
});

test('TA-35: ficha confirmada em outra aba aparece no aviso desta', async t => {
  const { ctx, page, erros, enviadas, env } = await abrirCorrecao(t);
  const outra = await abrirOutraAba(env, ctx, erros);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await outra.evaluate(() => window.dispatchEvent(new Event('online')));
  await outra.locator('#pendencia').waitFor({ timeout: 8000 });
  assert.match(await outra.locator('#pendenciaTexto').textContent(), /SEM recebimento do servidor/);
  await page.locator('#pendencia').waitFor();
  assert.equal(enviadas(), 0);
  assert.deepEqual(erros, []);
});

test('TA-35: cópia que não pode ser lida continua avisada', async t => {
  const { page, erros, entrar } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.evaluate(() => new Promise((ok, falha) => {
    const pedido = indexedDB.open('w9-rascunhos');
    pedido.onsuccess = () => {
      const banco = pedido.result, nome = [...banco.objectStoreNames][0], tx = banco.transaction(nome, 'readwrite'), loja = tx.objectStore(nome);
      loja.openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; if (typeof c.value?.raw === 'string') c.update({ ...c.value, raw: 'estragada' }); c.continue(); };
      tx.oncomplete = () => { banco.close(); ok(); }; tx.onerror = () => falha(tx.error);
    };
  }));
  await page.reload();
  await entrar();
  await page.locator('#pendencia').waitFor({ timeout: 8000 });
  assert.match(await page.locator('#pendenciaTexto').textContent(), /Abra e confira/);
  assert.equal(await page.locator('#enviarAgora').isVisible(), false);
  assert.deepEqual(erros, []);
});

const pendente = page => page.locator('#pendencia').isVisible();
const ciclo = async page => { await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(900); };

test('TA-37: ficha recebida não volta a aparecer como pendente quando a cópia não pode ser apagada', async t => {
  const { env, ctx, page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*/enviar');
  // Com outra ficha aberta: abrir a enviada recuperaria o recibo e apagaria a cópia.
  await page.locator('#lista button').nth(1).click();
  await page.locator('#ficha:not([hidden])').waitFor();
  await page.waitForTimeout(500);
  // A primeira gravação marca a dúvida; a segunda é apagar a cópia depois do recibo.
  await falharGravacao(page, 2);
  await page.click('#enviarAgora');
  await esperarMsg(page, /não pôde ser apagada/);
  for (let i = 0; i < 2; i++) await ciclo(page);
  assert.equal(enviadas(), 1);
  assert.equal(await pendente(page), false, 'recebida não é pendente');
  await page.reload(); await entrar(); await ciclo(page);
  assert.equal(await pendente(page), false, 'nem na entrada seguinte');
  const outra = await abrirOutraAba(env, ctx, erros); await ciclo(outra);
  assert.equal(await pendente(outra), false, 'nem em outra aba');
  assert.deepEqual(erros, []);
});

test('TA-37: envio que chegou sem resposta não é anunciado como não recebido, e um toque confirma', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await r.fetch(); return r.abort(); });
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*/enviar');
  await ciclo(page);
  await page.waitForFunction(() => /já consta como enviada/.test(document.querySelector('#pendenciaTexto').textContent));
  assert.doesNotMatch(await page.locator('#pendenciaTexto').textContent(), /SEM recebimento/);
  await page.click('#enviarAgora');
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-38: sem conseguir consultar o aparelho a tela avisa, e volta ao normal numa nova tentativa', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.evaluate(() => { window.__bancos = indexedDB.databases.bind(indexedDB); indexedDB.databases = () => Promise.reject(Error('indisponível')); });
  await ciclo(page);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /Não foi possível verificar/);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /SEM recebimento/, 'o que já se sabia continua');
  await page.evaluate(() => { indexedDB.databases = window.__bancos; });
  await page.click('#verificarPendencias');
  await page.waitForFunction(() => !/Não foi possível verificar/.test(document.querySelector('#pendenciaTexto').textContent));
  assert.equal(await pendente(page), true);
  assert.deepEqual(erros, []);
});

test('TA-38: sem consulta e sem pendência conhecida o aviso não some', async t => {
  const { page, erros } = await abrirCorrecao(t);
  await page.evaluate(() => { indexedDB.databases = undefined; });
  await ciclo(page);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /Não foi possível verificar/);
  assert.equal(await page.locator('#enviarAgora').isVisible(), false);
  assert.deepEqual(erros, []);
});

test('TA-39: ficha vetada por outra aba é para conferir, sem botão de envio', async t => {
  const { ctx, env, page, erros } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  const endereco = await page.evaluate(() => new Promise(ok => { const p = indexedDB.open('w9-rascunhos'); p.onsuccess = () => { const b = p.result, q = b.transaction([...b.objectStoreNames][0]).objectStore([...b.objectStoreNames][0]).getAllKeys(); q.onsuccess = () => { b.close(); ok(q.result[0]); }; }; }));
  const outra = await ctx.newPage(); await outra.goto(env.base + '/');
  await outra.evaluate(nome => { navigator.locks.request(nome, { mode: 'shared' }, () => new Promise(ok => { window.__soltar = ok; })); }, 'w9:veto:' + endereco);
  await ciclo(page);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /Abra e confira/);
  assert.equal(await page.locator('#enviarAgora').isVisible(), false);
  await outra.evaluate(() => window.__soltar());
  await ciclo(page);
  assert.equal(await page.locator('#enviarAgora').isVisible(), true);
  assert.deepEqual(erros, []);
});

test('TA-42: aparelho que não responde no toque não tira a ficha do aviso', async t => {
  const { page, erros, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await derrubarEnvio(page);
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*/enviar');
  await page.evaluate(() => { window.__ler = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = () => { throw Error('indisponível'); }; });
  await ciclo(page);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /SEM recebimento/);
  await page.click('#enviarAgora');
  await page.waitForTimeout(900);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /Não foi possível verificar/);
  assert.match(await page.locator('#pendenciaTexto').textContent(), /SEM recebimento/, 'continua identificada depois do toque');
  assert.equal(enviadas(), 0);
  await page.evaluate(() => { IDBObjectStore.prototype.get = window.__ler; });
  await page.click('#enviarAgora');
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});

test('TA-43: entrada seguinte a um envio sem resposta pede a confirmação do recibo', async t => {
  const { page, erros, entrar, enviadas } = await abrirCorrecao(t);
  await preencherSemErro(page);
  await page.route('**/api/planilhas/*/enviar', async r => { if (r.request().postDataJSON().preparar_assinatura) return r.continue(); await r.fetch(); return r.abort(); });
  await page.click('#enviar');
  await esperarFila(page);
  await page.unroute('**/api/planilhas/*/enviar');
  await page.reload();
  await entrar();
  await page.waitForFunction(() => /já consta como enviada/.test(document.querySelector('#pendenciaTexto').textContent), null, { timeout: 8000 });
  await page.click('#enviarAgora');
  await page.locator('#pendencia').waitFor({ state: 'hidden' });
  assert.equal(enviadas(), 1);
  assert.deepEqual(erros, []);
});
