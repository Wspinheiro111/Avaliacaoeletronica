// Telas 17 e 18 em Chromium: a organização cadastra a entidade, a entidade monta e envia a inscrição pela tela,
// a organização devolve, a entidade vê a mensagem, a organização dá baixa no pagamento e aprova.
// Playwright do ambiente ("playwright" ou "playwright-core"); W9_CHROMIUM aponta outro Chromium (ex.: CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { iniciar, configExemplo, PIN_COORD } from './apoio.js';

const exigir = createRequire(import.meta.url);
const { chromium } = (() => { try { return exigir('playwright'); } catch { return exigir('playwright-core'); } })();
let navegador;
test.before(async () => { navegador = await chromium.launch(process.env.W9_CHROMIUM ? { executablePath: process.env.W9_CHROMIUM } : {}); });
test.after(async () => { await navegador?.close(); });

async function pagina(base, caminho, login, pin) {
  const ctx = await navegador.newContext({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage(); const erros = [];
  p.on('pageerror', e => erros.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) erros.push(m.text()); });
  await p.goto(base + caminho);
  await p.fill('input[name=evento]', 'demo'); await p.fill('input[name=login]', login); await p.fill('input[name=pin]', pin);
  await p.click('#login button[type=submit]');
  return { p, ctx, erros };
}

test('Telas 17 e 18: cadastro da entidade, inscrição pela tela, devolução, pagamento e aprovação', { timeout: 120000 }, async t => {
  const { base, req, coord } = await iniciar(t);
  await req('/api/fase3/config', 'PUT', { versao: 0, config: configExemplo() }, coord);

  const org = await pagina(base, '/fase3/inscricoes', 'coord', PIN_COORD);
  await org.p.click('[data-aba=entidades]');
  for (const [k, v] of Object.entries({ nome: 'CTG Navegador fictício', cidade: 'Cidade fictícia', regiao: '7ª RT', login: 'ctgnav' })) await org.p.fill(`#form-entidade input[name=${k}]`, v);
  await org.p.click('#form-entidade button[type=submit]');
  const pin = (await org.p.textContent('#pin-novo .pin')).trim();
  assert.match(pin, /^\d{6}$/);

  const ent = await pagina(base, '/fase3/inscricao', 'ctgnav', pin);
  await ent.p.selectOption('#nova-modalidade', 'dancas_tradicionais|adulta');
  await ent.p.click('#criar');
  await ent.p.waitForSelector('[data-inscricao] .tag');
  await ent.p.fill('#colagem', ['nome;par;nascimento;documento', 'Peão fictício 1;peão;12/03/1998;NAV-001', 'Prenda fictícia 2;prenda;04/07/1999;NAV-002',
    'Peão fictício 3;peão;30/01/1996;NAV-003', 'Prenda fictícia 4;prenda;19/09/2009;NAV-004'].join('\n'));
  await ent.p.click('#importar');
  assert.equal(await ent.p.locator('#dancarinos tr').count(), 5);
  await ent.p.click('[data-passo="1"]');
  await ent.p.fill('#patrao', 'Patrão fictício'); await ent.p.fill('#instrutor', 'Instrutor fictício');
  await ent.p.click('#salvar');
  await ent.p.waitForSelector('#mensagem.sucesso');
  assert.equal((await ent.p.textContent('#total')).replace(/\s/g, ' '), 'R$ 380,00');
  await ent.p.click('[data-passo="6"]');
  assert.equal(await ent.p.isEnabled('#enviar'), true);
  await ent.p.click('#enviar');
  await ent.p.waitForFunction(() => document.querySelector('#mensagem.sucesso')?.textContent.includes('enviada'));
  assert.match(await ent.p.textContent('[data-inscricao]'), /em análise/);

  await org.p.click('[data-aba=inscricoes]');
  await org.p.reload(); await org.p.click('tr[data-inscricao]');
  await org.p.waitForSelector('#analise');
  assert.match(await org.p.textContent('[data-item=autorizacao_menor]'), /Prenda fictícia 4/);
  assert.equal(await org.p.isEnabled('#aprovar'), false);
  await org.p.fill('#mensagem-entidade', 'Falta a autorização do responsável da Prenda fictícia 4 e o comprovante.');
  await org.p.click('#devolver');
  await org.p.waitForSelector('#mensagem.sucesso');

  await ent.p.reload(); await ent.p.click('[data-passo="6"]');
  assert.match(await ent.p.textContent('#mensagem-org'), /Prenda fictícia 4/);
  await ent.p.click('[data-passo="4"]');
  await ent.p.setInputFiles('#aut-NAV004', { name: 'autorizacao.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% sintético\n%%EOF\n') });
  await ent.p.waitForFunction(() => document.body.textContent.includes('autorizacao.pdf'));
  await ent.p.click('[data-passo="5"]');
  await ent.p.setInputFiles('#comprovante', { name: 'pix.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]) });
  await ent.p.waitForFunction(() => document.querySelector('#mensagem')?.textContent.includes('anexado') && document.body.textContent.includes('pix.png'));
  await ent.p.click('[data-passo="6"]'); await ent.p.click('#enviar');
  await ent.p.waitForFunction(() => document.querySelector('#mensagem.sucesso')?.textContent.includes('enviada'));

  await org.p.reload(); await org.p.click('tr[data-inscricao]'); await org.p.waitForSelector('#analise');
  await org.p.click('[data-pagamento=confirmado]'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.isEnabled('#aprovar'), true);
  await org.p.click('#aprovar'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.match(await org.p.textContent('#inscricoes'), /aprovado/);
  assert.match(await org.p.textContent('#numeros'), /R\$\s380,00/);
  assert.match(await org.p.textContent('#historico'), /aprovada/);

  await ent.p.reload();
  assert.match(await ent.p.textContent('[data-inscricao]'), /aprovado/);
  assert.equal(await ent.p.locator('#salvar').count(), 0, 'aprovada não tem edição');
  assert.deepEqual([...org.erros, ...ent.erros], []);
  await org.ctx.close(); await ent.ctx.close();
});

test('Tela 17: outra conta não abre a tela da entidade e a sessão revogada limpa os dados', { timeout: 60000 }, async t => {
  const { base, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const e = await novaEntidade('CTG Sessão fictício', 'sessao');
  await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token);
  const avaliador = await pagina(base, '/fase3/inscricao', 'a1', '111111');
  await avaliador.p.waitForSelector('#login .erro:not(.oculto)');
  assert.match(await avaliador.p.textContent('#login'), /Perfil sem acesso/);
  const novo = await req('/api/fase3/entidades/' + e.id + '/pin', 'POST', {}, coord);
  const ent = await pagina(base, '/fase3/inscricao', 'sessao', novo.dados.pin);
  await ent.p.waitForSelector('[data-inscricao]');
  await req('/api/fase3/entidades/' + e.id + '/pin', 'POST', {}, coord); // revoga a sessão aberta na tela
  await ent.p.click('[data-passo="6"]').catch(() => {});
  await ent.p.click('#salvar');
  await ent.p.waitForSelector('#login');
  assert.equal(await ent.p.locator('[data-inscricao]').count(), 0, 'dados da inscrição saem da tela');
  await avaliador.ctx.close(); await ent.ctx.close();
});
