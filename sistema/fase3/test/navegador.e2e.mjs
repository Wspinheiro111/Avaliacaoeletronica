// Telas 17 e 18 em Chromium: a organização cadastra a entidade, a entidade monta e envia a inscrição pela tela,
// a organização devolve, a entidade vê a mensagem, a organização dá baixa no pagamento e aprova.
// Playwright do ambiente ("playwright" ou "playwright-core"); W9_CHROMIUM aponta outro Chromium (ex.: CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { iniciar, configExemplo, dadosValidos, PIN_COORD, SEGUNDO } from './apoio.js';
import { PDF_VALIDO, PNG_VALIDO } from './arquivos-sinteticos.js';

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
  await p.goto(base + caminho); await entrar(p, login, pin);
  return { p, ctx, erros };
}
async function entrar(p, login, pin) {
  await p.fill('input[name=evento]', 'demo'); await p.fill('input[name=login]', login); await p.fill('input[name=pin]', pin);
  await p.click('#login button[type=submit]');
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
  await ent.p.setInputFiles('#aut-NAV004', { name: 'autorizacao.pdf', mimeType: 'application/pdf', buffer: PDF_VALIDO });
  await ent.p.waitForFunction(() => document.body.textContent.includes('autorizacao.pdf'));
  await ent.p.click('[data-passo="5"]');
  await ent.p.setInputFiles('#comprovante', { name: 'pix.png', mimeType: 'image/png', buffer: PNG_VALIDO });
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
  // P3-GERAL-13: conferência da aprovação (histórica) e a vigente aparecem separadas na tela da organização.
  assert.match(await org.p.textContent('#conf-aprovacao'), /Na aprovação/); assert.match(await org.p.textContent('#conf-vigente'), /vigentes hoje/);

  await ent.p.reload();
  assert.match(await ent.p.textContent('[data-inscricao]'), /aprovado/);
  assert.equal(await ent.p.locator('#salvar').count(), 0, 'aprovada não tem edição');
  assert.deepEqual([...org.erros, ...ent.erros], []);
  await org.ctx.close(); await ent.ctx.close();
});

test('Telas 17 e 18 (reauditoria do PR 24, 04): pagamento antigo, sem valor gravado, aparece como calculado até o comprovante ser conferido', { timeout: 120000 }, async t => {
  const { base, db, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const e = await novaEntidade('CTG Antigo fictício', 'antigo');
  let i = (await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  const url = '/api/fase3/inscricoes/' + i.id;
  i = (await req(url, 'PUT', { dados: dadosValidos(4, 800), versao: i.versao }, e.token)).dados;
  await req(url + '/enviar', 'POST', { versao: i.versao }, e.token);
  // Como a versão anterior gravava: só a situação, sem o valor.
  const u = db.prepare("SELECT id,evento_id FROM usuario WHERE login='coord'").get();
  db.prepare("UPDATE f3_inscricao SET pagamento='confirmado', versao=versao+1 WHERE id=?").run(i.id);
  db.prepare('INSERT INTO f3_historico(evento_id,inscricao_id,usuario_id,perfil,acao,detalhe,em) VALUES(?,?,?,?,?,?,?)').run(u.evento_id, i.id, u.id, 'coordenador', 'pagamento', JSON.stringify({ antes: 'pendente', depois: 'confirmado' }), new Date().toISOString());

  const ent = await pagina(base, '/fase3/inscricao', 'antigo', (await req('/api/fase3/entidades/' + e.id + '/pin', 'POST', {}, coord)).dados.pin);
  await ent.p.waitForSelector('[data-inscricao]'); await ent.p.click('[data-passo="5"]');
  assert.match(await ent.p.textContent('#valor-calculado'), /não a prova do valor recebido\. Se o comprovante mostrar outro valor, avise a organização/);
  const org = await pagina(base, '/fase3/inscricoes', 'coord', PIN_COORD);
  await org.p.click('tr[data-inscricao]'); await org.p.waitForSelector('#analise');
  assert.match(await org.p.textContent('#numeros'), /R\$\s380,00 calculados, sem valor gravado/);
  assert.match(await org.p.textContent('#analise [data-valor=pago]'), /Valor pago \(calculado\)R\$\s380,00/);
  assert.match(await org.p.textContent('#valor-calculado'), /Confira o comprovante antes de cobrar diferença ou aprovar/);
  const capturas = process.env.W9_CAPTURAS;
  if (capturas) { await org.p.screenshot({ path: capturas + '/04-calculado-gestao.png', fullPage: true }); await ent.p.screenshot({ path: capturas + '/04-calculado-entidade.png', fullPage: true }); }
  const botao = org.p.locator('[data-pagamento=confirmado]');
  assert.match(await botao.textContent(), /Comprovante conferido: gravar R\$\s380,00/);
  await botao.click(); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.locator('#valor-calculado').count(), 0); assert.match(await org.p.textContent('#analise [data-valor=pago]'), /^Valor pagoR/);
  assert.doesNotMatch(await org.p.textContent('#numeros'), /calculados/); assert.equal(await botao.isEnabled(), false);
  assert.deepEqual([...org.erros, ...ent.erros], []);
  await org.ctx.close(); await ent.ctx.close();
});
test('Telas 17 e 18 (da23173, 04): valor pago gravado, diferença cobrada nas duas telas e taxa mudada no meio da confirmação', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const e = await novaEntidade('CTG Diferença fictício', 'diferenca');
  let i = (await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
  const url = '/api/fase3/inscricoes/' + i.id;
  i = (await req(url, 'PUT', { dados: dadosValidos(4, 700), versao: i.versao }, e.token)).dados;
  i = (await req(url + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
  const org = await pagina(base, '/fase3/inscricoes', 'coord', PIN_COORD);
  await org.p.click('tr[data-inscricao]'); await org.p.waitForSelector('#analise');
  const botao = org.p.locator('[data-pagamento=confirmado]');
  assert.match(await botao.textContent(), /Confirmar pagamento de R\$\s380,00/);

  // A taxa muda com a tela aberta: confirmar R$ 380,00 é recusado, a tela recarrega e mostra o valor novo.
  await req('/api/fase3/config', 'PUT', { versao: 1, config: configExemplo({ taxas: { grupo: 30000, porDancarino: 3000 } }) }, coord);
  await botao.click(); await org.p.waitForSelector('#mensagem.erro');
  assert.match(await org.p.textContent('#mensagem'), /taxa mudou/); assert.match(await botao.textContent(), /R\$\s420,00/);
  await botao.click(); await org.p.waitForSelector('#mensagem.sucesso');
  assert.match(await org.p.textContent('#mensagem'), /pago · R\$\s420,00/);
  assert.match(await org.p.textContent('#analise [data-valor=pago]'), /R\$\s420,00/);
  assert.equal(await org.p.isEnabled('#aprovar'), true); assert.equal(await botao.isEnabled(), false);

  // O grupo volta com 6 dançarinos: só a diferença (2 × R$ 30,00) fica pendente, nas duas telas.
  await org.p.fill('#mensagem-entidade', 'Ajuste a lista de dançarinos.'); await org.p.click('#devolver'); await org.p.waitForSelector('#mensagem.sucesso');
  i = (await req(url, 'GET', undefined, e.token)).dados;
  i = (await req(url, 'PUT', { dados: dadosValidos(6, 700), versao: i.versao }, e.token)).dados;
  await req(url + '/enviar', 'POST', { versao: i.versao }, e.token);
  const novo = await req('/api/fase3/entidades/' + e.id + '/pin', 'POST', {}, coord);
  const ent = await pagina(base, '/fase3/inscricao', 'diferenca', novo.dados.pin);
  await ent.p.waitForSelector('[data-inscricao]'); await ent.p.click('[data-passo="5"]');
  assert.match(await ent.p.textContent('#conteudo'), /pago em parte/); assert.match(await ent.p.textContent('#diferenca'), /faltam R\$\s60,00/); assert.match(await ent.p.textContent('[data-valor=falta]'), /R\$\s60,00/);
  await org.p.reload(); await org.p.waitForSelector('tr[data-inscricao]');
  assert.match(await org.p.textContent('tr[data-inscricao]'), /falta R\$\s60,00/);
  assert.match(await org.p.textContent('#numeros'), /R\$\s420,00.*R\$\s480,00/);
  await org.p.click('tr[data-inscricao]'); await org.p.waitForSelector('#analise');
  assert.match(await org.p.textContent('[data-item=pagamento]'), /pago R\$\s420,00 de R\$\s480,00, falta R\$\s60,00/);
  assert.equal(await org.p.isEnabled('#aprovar'), false);
  assert.match(await botao.textContent(), /Confirmar diferença de R\$\s60,00/);
  const capturas = process.env.W9_CAPTURAS;
  if (capturas) { await org.p.screenshot({ path: capturas + '/04-gestao.png', fullPage: true }); await ent.p.screenshot({ path: capturas + '/04-entidade.png', fullPage: true }); }
  await botao.click(); await org.p.waitForSelector('#mensagem.sucesso');
  assert.match(await org.p.textContent('#historico'), /pagamento: pago · R\$\s420,00[\s\S]*pagamento: pago · R\$\s480,00/);
  await org.p.click('#aprovar'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.match(await org.p.textContent('#inscricoes'), /aprovado/);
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

// Auditoria da23173, achado 10: depois de um conflito com outra sessão, todo salvamento falhava até recarregar, e o texto se perdia.
test('Achado 10 (tela 17): conflito com outra sessão não prende a tela; junta o que não bate, mostra as duas versões do que bate e nada digitado some', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const e = await novaEntidade('CTG Duas Telas fictício', 'duastelas');
  const url = '/api/fase3/inscricoes/' + (await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados.id;
  const ler = async () => (await req('/api/fase3/portal', 'GET', undefined, e.token)).dados.inscricoes[0];
  // A outra sessão (outro aparelho da mesma entidade) salva mudando só o que recebe aqui.
  const outra = async mudar => { const i = await ler(), dados = structuredClone(i.dados); mudar(dados); const r = await req(url, 'PUT', { dados, versao: i.versao }, e.token); assert.equal(r.status, 200, JSON.stringify(r.dados)); };
  await outra(d => Object.assign(d, dadosValidos(4, 900)));

  const { p, ctx, erros } = await pagina(base, '/fase3/inscricao', 'duastelas', e.pin);
  const abrirPasso = n => p.click(`[data-passo="${n}"]`);
  const aviso = trecho => p.waitForFunction(x => document.querySelector('#mensagem')?.textContent.includes(x), trecho);
  await p.waitForSelector('[data-inscricao]'); await abrirPasso(1);

  // 1. Cada um mexeu numa parte: as duas ficam, sem pergunta. O segundo salvamento já vale.
  await p.fill('#patrao', 'Patrão digitado aqui');
  await outra(d => { d.instrutor.nome = 'Instrutor da outra sessão'; });
  await p.route('**/api/fase3/portal', r => r.fulfill({ status: 503, body: '' }), { times: 1 }); // a recarga que falha não apaga a tela
  await p.click('#salvar'); await aviso('Servidor indisponível'); assert.equal(await p.inputValue('#patrao'), 'Patrão digitado aqui');
  await p.click('#salvar'); await aviso('Instrutor');
  assert.deepEqual([await p.inputValue('#patrao'), await p.inputValue('#instrutor')], ['Patrão digitado aqui', 'Instrutor da outra sessão']);
  assert.equal((await ler()).dados.patrao.nome, 'Patrão fictício', 'nada é gravado sem a pessoa salvar de novo');
  await p.click('#salvar'); await p.waitForSelector('#mensagem.sucesso');
  assert.deepEqual([(await ler()).dados.patrao.nome, (await ler()).dados.instrutor.nome], ['Patrão digitado aqui', 'Instrutor da outra sessão']);

  // 2. Os dois mexeram na mesma parte: as duas versões aparecem e a tela espera a escolha. Fica o que foi digitado.
  await p.fill('#patrao', 'Patrão A (tela)');
  await outra(d => { d.patrao.nome = 'Patrão B (outra)'; d.musicos.push({ nome: 'Segundo músico', instrumento: 'violão' }); });
  await p.click('#salvar'); await p.waitForSelector('#conflito');
  assert.match(await p.textContent('#conflito'), /Patrão B \(outra\)[\s\S]*Patrão A \(tela\)/);
  assert.doesNotMatch(await p.textContent('#conflito table'), /Músicos/, 'só a parte em disputa'); assert.match(await p.textContent('#mensagem'), /Músicos/);
  assert.equal(await p.isDisabled('#salvar'), true); assert.equal(await p.isDisabled('#patrao'), true);
  await p.click('#ficar-digitado');
  assert.equal(await p.locator('#conflito').count(), 0); assert.equal(await p.inputValue('#patrao'), 'Patrão A (tela)');
  await p.click('#salvar'); await p.waitForSelector('#mensagem.sucesso');
  assert.equal((await ler()).dados.patrao.nome, 'Patrão A (tela)'); assert.equal((await ler()).dados.musicos.length, 2, 'a parte que só a outra sessão mexeu continua a dela');

  // 3. Mesma parte de novo, agora na lista de dançarinos, e fica a versão salva.
  await abrirPasso(3);
  await p.fill('[aria-label="Nome 1"]', 'Dançarino digitado aqui');
  await outra(d => { d.dancarinos[0].nome = 'Dançarino da outra sessão'; });
  await p.click('#salvar'); await p.waitForSelector('#conflito');
  const quadro = await p.textContent('#conflito table');
  assert.match(quadro, /Dançarino da outra sessão[\s\S]*Dançarino digitado aqui/); assert.doesNotMatch(quadro, /DOC00901/, 'só as linhas que diferem');
  await p.click('#usar-salvo');
  assert.equal(await p.inputValue('[aria-label="Nome 1"]'), 'Dançarino da outra sessão');
  await abrirPasso(1); await p.fill('#instrutor', 'Instrutor final'); await p.click('#salvar'); await p.waitForSelector('#mensagem.sucesso');
  assert.equal((await ler()).dados.instrutor.nome, 'Instrutor final');

  // 4. A organização só mexeu no pagamento: não há o que escolher, é salvar de novo.
  await p.fill('#patrao', 'Patrão com pagamento no meio');
  let i = await ler(); assert.equal((await req(url + '/pagamento', 'POST', { situacao: 'isento', versao: i.versao }, coord)).status, 200);
  await p.click('#salvar'); await aviso('salve de novo');
  assert.equal(await p.locator('#conflito').count(), 0); assert.equal(await p.inputValue('#patrao'), 'Patrão com pagamento no meio');
  await p.click('#salvar'); await p.waitForSelector('#mensagem.sucesso');

  // 5. Sem nada digitado, outra ação em conflito traz a versão salva para a tela.
  await outra(d => { d.patrao.nome = 'Patrão visto na outra tela'; });
  await abrirPasso(6); await p.click('#enviar'); await aviso('versão atual');
  await abrirPasso(1); assert.equal(await p.inputValue('#patrao'), 'Patrão visto na outra tela');
  // O mesmo nome nas duas sessões também não pede escolha (espaço no fim não conta: o servidor tira).
  await p.fill('#instrutor', 'Instrutor combinado ');
  await outra(d => { d.instrutor.nome = 'Instrutor combinado'; });
  await p.click('#salvar'); await p.waitForFunction(() => document.querySelector('#instrutor').value === 'Instrutor combinado');
  assert.equal(await p.locator('#conflito').count(), 0);

  // 6. A outra sessão enviou: aqui não dá mais para salvar, mas o que foi digitado aparece antes de sair.
  await p.fill('#patrao', 'Patrão que não coube');
  i = await ler(); assert.equal((await req(url + '/enviar', 'POST', { versao: i.versao }, e.token)).status, 200);
  await p.click('#salvar'); await p.waitForSelector('#conflito');
  assert.match(await p.textContent('#conflito'), /não foi salvo[\s\S]*Patrão que não coube/);
  assert.equal(await p.locator('#salvar').count() + await p.locator('#ficar-digitado').count(), 0);
  await p.click('#usar-salvo');
  assert.equal(await p.inputValue('#patrao'), 'Patrão visto na outra tela'); assert.equal(await p.locator('#conflito').count(), 0);
  assert.deepEqual(erros.filter(x => !/status of 503/.test(x)), []);
  await ctx.close();
});

// Auditoria da23173, achado 11: qualquer ação que redesenhava a tela trocava a mensagem em escrita pela sugestão automática.
test('Achado 11 (tela 18): a mensagem à entidade que está sendo escrita sobrevive ao pagamento, à troca de inscrição e ao erro', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, novaEntidade } = await iniciar(t);
  await abrir();
  const enviada = async (nome, conta, doc) => {
    const e = await novaEntidade(nome, conta);
    let i = (await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token)).dados;
    i = (await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(4, doc), versao: i.versao }, e.token)).dados;
    i = (await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
    return { ...e, nome, id: i.id, ler: async () => (await req('/api/fase3/inscricoes/' + i.id, 'GET', undefined, coord)).dados };
  };
  const a = await enviada('CTG Mensagem A fictício', 'mensa', 700), b = await enviada('CTG Mensagem B fictício', 'mensb', 750);
  const { p, ctx, erros } = await pagina(base, '/fase3/inscricoes', 'coord', PIN_COORD);
  const msg = () => p.inputValue('#mensagem-entidade');
  // Toca na linha e espera a análise dela: até a resposta chegar, a tela ainda mostra a inscrição anterior.
  const linha = async x => { await p.click(`tr[data-inscricao="${x.id}"]`); await p.waitForFunction(n => document.querySelector('#analise h2')?.textContent.startsWith(n), x.nome); };
  await linha(a);
  const sugerida = await msg(); assert.match(sugerida, /Pagamento/, 'começa com a sugestão da conferência');

  // Texto escrito à mão: fica igual depois de confirmar o pagamento, e a tela avisa que a conferência mudou.
  const escrita = 'Patrão, falta a foto do cartão do segundo peão. Reenvie até sexta.';
  await p.fill('#mensagem-entidade', escrita);
  await p.route('**/api/fase3/gestao', r => r.fulfill({ status: 503, body: '' }), { times: 1 }); // o pagamento vale, mas a recarga falha
  await p.click('[data-pagamento=confirmado]'); await p.waitForSelector('#mensagem.erro');
  assert.match(await p.textContent('#mensagem'), /^Pagamento: pago · R\$\s380,00\. A tela não foi atualizada: Servidor indisponível/); assert.equal(await msg(), escrita);
  await linha(a); await p.waitForSelector('#sugestao-mudou');
  assert.equal(await msg(), escrita);
  // Outra inscrição tem a própria mensagem; ao voltar, o rascunho está lá.
  await linha(b); assert.equal(await msg(), sugerida);
  // Sem nada escrito, a caixa acompanha a conferência: o pagamento confirmado sai da sugestão.
  await p.click('[data-pagamento=confirmado]'); await p.waitForSelector('#mensagem.sucesso'); assert.doesNotMatch(await msg(), /Pagamento/);
  assert.equal(await p.locator('#sugestao-mudou').count(), 0);
  await linha(a); assert.equal(await msg(), escrita);
  // Recusa do servidor (texto curto demais) também não troca o que foi escrito.
  await p.fill('#mensagem-entidade', 'oi'); await p.click('#devolver'); await p.waitForSelector('#mensagem.erro'); assert.equal(await msg(), 'oi');
  // Devolvida: vai o texto escrito, e a próxima análise começa da sugestão, sem o rascunho antigo.
  await p.fill('#mensagem-entidade', escrita); await p.click('#devolver'); await p.waitForSelector('#mensagem.sucesso');
  let i = await a.ler(); assert.deepEqual([i.situacao, i.mensagem], ['pendencia', escrita]); assert.equal(await msg(), '');
  assert.equal((await req('/api/fase3/inscricoes/' + a.id + '/enviar', 'POST', { versao: i.versao }, a.token)).status, 200);
  await linha(b); await linha(a); assert.match(await p.textContent('#analise'), /em análise/); assert.notEqual(await msg(), escrita);

  // Quem prefere recomeça da sugestão atual com um toque.
  await p.fill('#mensagem-entidade', 'Rascunho antes de reabrir o pagamento.'); await p.click('[data-pagamento=pendente]'); await p.waitForSelector('#mensagem.sucesso');
  await p.click('#usar-sugestao'); assert.match(await msg(), /Pagamento/); assert.equal(await p.locator('#sugestao-mudou').count(), 0);

  // Outra pessoa da organização devolveu antes: a mensagem não segue, mas continua na tela para ser copiada.
  await p.fill('#mensagem-entidade', 'Texto que chegou tarde demais.');
  i = await a.ler(); assert.equal((await req('/api/fase3/inscricoes/' + a.id + '/devolver', 'POST', { mensagem: 'Devolvida pela outra pessoa.', versao: i.versao }, coord)).status, 200);
  await p.click('#devolver'); await p.waitForSelector('#mensagem.erro');
  assert.equal(await msg(), 'Texto que chegou tarde demais.'); assert.match(await p.textContent('#mensagem-nao-enviada'), /não foi enviado/);
  // Reenviada, a análise nova começa da sugestão: o texto ficou com o envio anterior.
  i = await a.ler(); assert.equal((await req('/api/fase3/inscricoes/' + a.id + '/enviar', 'POST', { versao: i.versao }, a.token)).status, 200);
  await linha(b); await linha(a); assert.match(await p.textContent('#analise'), /em análise/); assert.notEqual(await msg(), 'Texto que chegou tarde demais.');

  // O rascunho não passa para quem entrar depois nesta mesma página.
  await p.fill('#mensagem-entidade', 'Rascunho de quem saiu.');
  await p.click('#sair'); await p.waitForFunction(() => /revogada no servidor/.test(document.querySelector('#login-aviso')?.textContent ?? ''));
  await entrar(p, 'coord', PIN_COORD); await linha(a); assert.notEqual(await msg(), 'Rascunho de quem saiu.');
  assert.deepEqual(erros.filter(x => !/status of 503/.test(x)), []);
  await ctx.close();
});

test('Tela 19: abrir a ordem, sortear, desfazer com motivo, publicar; a entidade vê a posição; ata e telão', { timeout: 120000 }, async t => {
  const { base, abrir, aprovada } = await iniciar(t);
  await abrir();
  const g = [];
  for (const [nome, rt] of [['CTG Tela Um fictício', '3ª RT'], ['CTG Tela Dois fictício', '3ª RT'], ['CTG Tela Três fictício', '9ª RT']]) g.push(await aprovada(nome, rt));

  const org = await pagina(base, '/fase3/ordem', 'coord', PIN_COORD);
  await org.p.waitForSelector('#abrir-ordem');
  await org.p.fill('#inicio', '2027-01-08T19:00');
  await org.p.click('#abrir');
  await org.p.waitForSelector('#cerimonia');
  assert.match(await org.p.textContent('#cerimonia'), /Sorteando a posição 1 de 3/);
  assert.match(await org.p.textContent('#semente'), /^[0-9a-f]{4}-[0-9a-f]{4}$/);
  await org.p.click('#sortear'); await org.p.waitForSelector('tr[data-posicao="1"]');
  assert.match(await org.p.textContent('#aovivo'), /ao vivo/);
  await org.p.click('#sortear'); await org.p.waitForSelector('tr[data-posicao="2"]');
  await org.p.click('#desfazer'); await org.p.waitForSelector('#mensagem.erro');
  assert.equal(await org.p.locator('tr[data-posicao="2"]').count(), 1, 'sem motivo não desfaz');
  await org.p.fill('#motivo-desfazer', 'Teste de desfazer pela tela');
  // P2-GERAL-09: sem o segundo responsável não desfaz; com outro coordenador (login e PIN) desfaz, e o PIN some da tela.
  await org.p.click('#desfazer'); await org.p.waitForSelector('#mensagem.erro');
  assert.match(await org.p.textContent('#mensagem'), /segundo responsável/);
  assert.equal(await org.p.locator('tr[data-posicao="2"]').count(), 1, 'sem segundo responsável não desfaz');
  await org.p.fill('#motivo-desfazer', 'Teste de desfazer pela tela');
  await org.p.fill('#segundo-login', SEGUNDO.login); await org.p.fill('#segundo-pin', SEGUNDO.pin);
  await org.p.click('#desfazer'); await org.p.waitForFunction(() => !document.querySelector('tr[data-posicao="2"]'));
  assert.equal(await org.p.inputValue('#segundo-pin'), '', 'PIN apagado depois do uso');
  assert.equal(await org.p.inputValue('#segundo-login'), SEGUNDO.login);
  for (let k = 2; k <= 3; k++) { await org.p.click('#sortear'); await org.p.waitForSelector(`tr[data-posicao="${k}"]`); }
  assert.deepEqual(await org.p.locator('#posicoes tr[data-posicao] td:last-child').allTextContents(), ['19:00', '19:30', '20:00']);
  // Combinado antes do sorteio (ex.: o grupo Três dança primeiro): a coordenação troca posições, com motivo na ata.
  const posTres = Number(await org.p.locator('#posicoes tr[data-posicao]', { hasText: 'CTG Tela Três fictício' }).getAttribute('data-posicao'));
  if (posTres !== 1) {
    await org.p.fill('#troca-a', '1'); await org.p.fill('#troca-b', String(posTres)); await org.p.fill('#motivo-troca', 'Combinado antes: menores (teste)'); await org.p.fill('#segundo-pin', SEGUNDO.pin);
    await org.p.click('#trocar-btn'); await org.p.waitForSelector('#mensagem.sucesso');
  }
  assert.match(await org.p.textContent('tr[data-posicao="1"]'), /CTG Tela Três fictício/);

  // Telão (a própria organização pode abrir): vê as posições, sem semente.
  const tel = await pagina(base, '/fase3/telao-ordem', 'coord', PIN_COORD);
  await tel.p.waitForSelector('.telao-pos');
  assert.equal(await tel.p.locator('.telao-pos').count(), 3);

  await org.p.click('#publicar'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.match(await org.p.textContent('#titulo-ordem + span'), /Publicada/);
  assert.match(await org.p.textContent('#semente'), /^[0-9a-f]{32}$/, 'semente revelada');
  await org.p.click('#link-ata'); // mesma aba: a sessão fica no sessionStorage da aba
  await org.p.waitForSelector('#ata-registro');
  const txtAta = await org.p.textContent('#ata');
  assert.match(txtAta, /Teste de desfazer pela tela/); assert.match(txtAta, /Resumo SHA-256 da ordem publicada/);
  assert.match(txtAta, /Segundo responsável: Segunda coordenadora fictícia/, 'P2-GERAL-09: segundo responsável na ata');
  assert.match(txtAta, /Tentativas.*Rodada 1 · 0 reinícios · 1 sorteio desfeito/, 'P2-GERAL-09: contador na ata'); if (posTres !== 1) assert.match(txtAta, /Combinado antes: menores \(teste\)/);

  const ent = await pagina(base, '/fase3/inscricao', g[2].conta, g[2].pin);
  await ent.p.waitForSelector('#minha-ordem');
  assert.match(await ent.p.textContent('#minha-ordem'), /1º de 3 · previsto 08\/01 às 19:00/);
  assert.deepEqual([...org.erros, ...tel.erros, ...ent.erros], []);
  await org.ctx.close(); await tel.ctx.close(); await ent.ctx.close();
});

test('P3-GERAL-17 (tela 19): PIN errado do segundo responsável não derruba a sessão do primeiro; nova tentativa vale', { timeout: 120000 }, async t => {
  const { base, abrir, aprovada } = await iniciar(t);
  await abrir();
  for (const [nome, rt] of [['CTG Sessão Um fictício', '3ª RT'], ['CTG Sessão Dois fictício', '4ª RT']]) await aprovada(nome, rt);
  const org = await pagina(base, '/fase3/ordem', 'coord', PIN_COORD);
  await org.p.waitForSelector('#abrir-ordem');
  await org.p.fill('#inicio', '2027-01-08T19:00'); await org.p.click('#abrir');
  await org.p.waitForSelector('#cerimonia');
  await org.p.click('#sortear'); await org.p.waitForSelector('tr[data-posicao="1"]');
  const sessaoAntes = await org.p.evaluate(() => Object.keys(sessionStorage).map(k => sessionStorage.getItem(k)).join('|'));
  await org.p.fill('#motivo-desfazer', 'Teste de PIN errado (P3-17)');
  await org.p.fill('#segundo-login', SEGUNDO.login); await org.p.fill('#segundo-pin', '000000');
  await org.p.click('#desfazer'); await org.p.waitForSelector('#mensagem.erro');
  assert.match(await org.p.textContent('#mensagem'), /Segundo responsável não confere/);
  assert.equal(await org.p.locator('#login').isVisible().catch(() => false), false, 'não pediu login de novo');
  assert.equal(await org.p.locator('#cerimonia').count(), 1, 'a cerimônia continua na tela');
  assert.equal(await org.p.locator('tr[data-posicao="1"]').count(), 1, 'nada foi desfeito');
  assert.equal(await org.p.evaluate(() => Object.keys(sessionStorage).map(k => sessionStorage.getItem(k)).join('|')), sessaoAntes, 'sessão do primeiro coordenador preservada');
  // Nova tentativa, dentro do limite, com o PIN certo.
  await org.p.fill('#motivo-desfazer', 'Teste de PIN errado (P3-17)'); await org.p.fill('#segundo-pin', SEGUNDO.pin);
  await org.p.click('#desfazer'); await org.p.waitForFunction(() => !document.querySelector('tr[data-posicao="1"]'));
  assert.match(await org.p.textContent('#mensagem'), /desfeito/);
  assert.deepEqual(org.erros, []);
});

test('Tela 23: entidade envia o cartão tradicionalista de um dançarino, organização devolve com parecer, entidade reenvia, organização aprova', { timeout: 120000 }, async t => {
  const { base, abrir, aprovada } = await iniciar(t);
  await abrir();
  const e = await aprovada('CTG Documentos Tela fictício');
  const capturas = process.env.W9_CAPTURAS;
  const pdf = nome => ({ name: nome, mimeType: 'application/pdf', buffer: PDF_VALIDO });
  const ref = e.inscricao.dados.dancarinos[0].documento.replace(/[^0-9a-z]/gi, '').toUpperCase();

  const ent = await pagina(base, '/fase3/inscricao', e.conta, e.pin);
  await ent.p.click('[data-passo="4"]');
  await ent.p.waitForSelector('#docs-grupo table');
  assert.equal(await ent.p.locator('#docs-grupo tr[data-doc]').count(), 4, 'uma linha por dançarino');
  // Sem número no MTG, o arquivo não vai.
  await ent.p.setInputFiles(`input[data-enviar=${ref}]`, pdf('cartao.pdf'));
  await ent.p.waitForSelector('#mensagem.erro');
  await ent.p.fill(`input[data-mtg=${ref}]`, 'MTG-4521');
  await ent.p.setInputFiles(`input[data-enviar=${ref}]`, pdf('cartao.pdf'));
  await ent.p.waitForSelector(`tr[data-doc=${ref}] [data-situacao=em_analise]`);

  const org = await pagina(base, '/fase3/documentos', 'coord', PIN_COORD);
  await org.p.waitForSelector('#grupos tr[data-inscricao]');
  await org.p.click('#grupos tr[data-inscricao]');
  await org.p.waitForSelector('#avaliacao');
  assert.match(await org.p.textContent('#avaliacao'), /Cartão tradicionalista · Dançarino fictício[\s\S]*Nº no MTG: MTG-4521/, 'abre no cartão em análise');
  await org.p.click('#devolver'); await org.p.waitForSelector('#mensagem.erro');
  await org.p.fill('#parecer', 'Cartão vencido (teste de tela).');
  await org.p.click('#devolver'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.locator(`tr[data-doc=${ref}] [data-situacao=devolvido]`).count(), 1);

  await ent.p.reload(); await ent.p.click('[data-passo="4"]');
  await ent.p.waitForSelector(`tr[data-doc=${ref}] [data-situacao=devolvido]`);
  assert.match(await ent.p.textContent(`tr[data-doc=${ref}]`), /Corrigir: Cartão vencido/);
  assert.equal(await ent.p.inputValue(`input[data-mtg=${ref}]`), 'MTG-4521', 'número enviado volta preenchido');
  await ent.p.setInputFiles(`input[data-enviar=${ref}]`, pdf('cartao-v2.pdf'));
  await ent.p.waitForSelector(`tr[data-doc=${ref}] [data-situacao=em_analise]`);

  await org.p.reload();
  await org.p.waitForSelector('#grupos tr[data-inscricao]'); await org.p.click('#grupos tr[data-inscricao]');
  await org.p.waitForSelector('#aprovar');
  assert.match(await org.p.textContent('#registro'), /v2 · MTG MTG-4521 · cartao-v2\.pdf[\s\S]*v1 · MTG MTG-4521 · cartao\.pdf/);
  await org.p.fill('#parecer', 'Conferido pela coordenação (teste de tela).');
  if (capturas) await org.p.screenshot({ path: capturas + '/23-documentos-organizacao.png' });
  await org.p.click('#aprovar'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.locator(`tr[data-doc=${ref}] [data-situacao=aprovado]`).count(), 1);

  await ent.p.reload(); await ent.p.click('[data-passo="4"]');
  await ent.p.waitForSelector(`tr[data-doc=${ref}] [data-situacao=aprovado]`);
  assert.equal(await ent.p.locator(`input[data-enviar=${ref}]`).count(), 0, 'aprovado não aceita troca');
  if (capturas) await ent.p.screenshot({ path: capturas + '/23-documentos-entidade.png', fullPage: true });
  assert.deepEqual(ent.erros, []); assert.deepEqual(org.erros, []);
  await ent.ctx.close(); await org.ctx.close();
});

test('Tela 22: entidade pede substituição, organização pede ajuste, entidade reenvia com a autorização, organização aprova', { timeout: 120000 }, async t => {
  const { base, abrir, aprovada } = await iniciar(t);
  await abrir();
  const e = await aprovada('CTG Substituição Tela fictício');
  const capturas = process.env.W9_CAPTURAS;
  const sai = e.inscricao.dados.dancarinos[0];
  const preencher = async p => {
    await p.waitForSelector('#sub-pedir');
    await p.selectOption('#sub-sai', sai.documento);
    await p.fill('#sub-nome', 'Substituta fictícia'); await p.fill('#sub-nascimento', '2010-05-01'); await p.fill('#sub-documento', 'SUB-TELA-1');
    await p.fill('#sub-motivo', 'Lesão no tornozelo (fictício)');
  };

  const ent = await pagina(base, '/fase3/inscricao', e.conta, e.pin);
  await preencher(ent.p);
  assert.equal(await ent.p.inputValue('#sub-par'), sai.par, 'par de quem sai vem preenchido');
  await ent.p.click('#sub-pedir');
  await ent.p.waitForSelector('#substituicao tr[data-pedido] [data-situacao=em_analise]');
  assert.match(await ent.p.textContent('#substituicao tr[data-pedido]'), /A corrigir: Autorização do responsável/);

  const org = await pagina(base, '/fase3/substituicoes', 'coord', PIN_COORD);
  await org.p.waitForSelector('#conferencia-sub');
  assert.match(await org.p.textContent('#conferencia-sub [data-item=autorizacao_menor]'), /falta anexar/);
  assert.equal(await org.p.isEnabled('#aprovar'), false);
  await org.p.fill('#parecer', 'Falta a autorização do responsável (teste de tela).');
  await org.p.click('#pedir-ajuste'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.locator('#pedidos [data-situacao=ajuste]').count(), 1);

  await ent.p.reload();
  await ent.p.waitForSelector('#substituicao tr[data-pedido] [data-situacao=ajuste]');
  assert.match(await ent.p.textContent('#substituicao tr[data-pedido]'), /Organização: Falta a autorização/);
  await preencher(ent.p);
  await ent.p.setInputFiles('#sub-aut', { name: 'autorizacao.pdf', mimeType: 'application/pdf', buffer: PDF_VALIDO });
  await ent.p.click('#sub-pedir');
  await ent.p.waitForSelector('#substituicao [data-situacao=em_analise]');
  assert.equal(await ent.p.locator('#substituicao [data-situacao=cancelada]').count(), 1, 'pedido em ajuste é substituído pelo novo');

  await org.p.reload();
  await org.p.waitForSelector('#aprovar:not([disabled])');
  assert.match(await org.p.textContent('#detalhe'), /Autorização · autorizacao\.pdf/);
  if (capturas) await org.p.screenshot({ path: capturas + '/22-substituicao-organizacao.png' });
  await org.p.click('#aprovar'); await org.p.waitForSelector('#mensagem.sucesso');
  assert.equal(await org.p.locator('#pedidos [data-situacao=aprovada]').count(), 1);

  await ent.p.reload();
  await ent.p.waitForSelector('#substituicao [data-situacao=aprovada]');
  assert.match(await ent.p.textContent('#sub-sai'), /Substituta fictícia/);
  assert.doesNotMatch(await ent.p.textContent('#sub-sai'), new RegExp(sai.nome + ' \\('));
  await ent.p.click('[data-passo="4"]'); await ent.p.waitForSelector('#docs-grupo table');
  assert.equal(await ent.p.locator('#docs-grupo tr[data-doc=SUBTELA1]').count(), 1, 'cartão de quem entrou passa a ser pedido');
  if (capturas) await ent.p.screenshot({ path: capturas + '/22-substituicao-entidade.png', fullPage: true });
  assert.deepEqual(ent.erros, []); assert.deepEqual(org.erros, []);
  await ent.ctx.close(); await org.ctx.close();
});

test('Tela 21: portaria lê os crachás, crachá de quem saiu vira divergência, entrada impedida e grupo liberado; crachás com QR para imprimir', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, aprovada } = await iniciar(t);
  await abrir();
  const e = await aprovada('CTG Portaria Tela fictício'), id = e.inscricao.id;
  const capturas = process.env.W9_CAPTURAS;
  await req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: id }, coord);
  const antes = (await req('/api/fase3/portaria/' + id, 'GET', undefined, coord)).dados;
  const saiu = antes.crachas.find(c => c.funcao === 'prenda');
  let r = await req('/api/fase3/inscricoes/' + id + '/substituicoes', 'POST',
    { sai: e.inscricao.dados.dancarinos[0].documento, entra: { nome: 'Substituta fictícia', par: 'prenda', nascimento: '1999-01-01', documento: 'SUB-PORT-1' }, motivo: 'Lesão (fictício)', anexos: [] }, e.token);
  r = await req('/api/fase3/substituicoes/' + r.dados.id + '/aprovar', 'POST', { versao: r.dados.versao, mensagem: null }, coord);
  assert.equal(r.status, 200);
  const crachas = (await req('/api/fase3/portaria/' + id, 'GET', undefined, coord)).dados.crachas;
  const qrDe = new Map((await req('/api/fase3/portaria/' + id + '/crachas', 'GET', undefined, coord)).dados.crachas.map(c => [c.numero, c.conteudo]));

  const org = await pagina(base, '/fase3/portaria', 'coord', PIN_COORD);
  await org.p.click('#grupos tr[data-inscricao]');
  await org.p.waitForSelector('#ler-codigo');
  assert.equal(await org.p.locator('#crachas [data-situacao=nao_consta]').count(), 1);
  // P3-GERAL-11: ler mostra a pessoa; a entrada só é registrada quando o operador confirma.
  await org.p.fill('#ler-codigo', qrDe.get(crachas[0].numero)); await org.p.press('#ler-codigo', 'Enter');
  await org.p.waitForSelector('#identificar [data-origem=qr]');
  assert.equal(await org.p.locator(`[data-cracha="${crachas[0].numero}"] [data-situacao=aguardando]`).count(), 1, 'ler não confere sozinho');
  await org.p.click('#confirmar');
  await org.p.waitForFunction(() => document.querySelector('#mensagem.sucesso')?.textContent.includes('Conferido'));
  assert.equal(await org.p.locator(`[data-cracha="${crachas[0].numero}"] [data-situacao=conferido]`).count(), 1);
  await org.p.fill('#ler-codigo', qrDe.get(saiu.numero) ?? saiu.codigo); await org.p.press('#ler-codigo', 'Enter');
  await org.p.waitForSelector('[data-divergencia] [data-impedir]'); assert.match(await org.p.textContent('#mensagem.erro'), /Não consta na lista/);
  assert.match(await org.p.textContent('[data-divergencia]'), /Não consta na lista/);
  assert.equal(await org.p.isEnabled('#liberar-grupo'), false);
  if (capturas) await org.p.screenshot({ path: capturas + '/21-portaria-divergencia.png' });
  await org.p.click('[data-divergencia] [data-impedir]');
  await org.p.waitForFunction(() => document.querySelector('#mensagem.sucesso')?.textContent.includes('impedida'));
  for (const c of crachas.slice(1)) {
    await org.p.fill('#ler-codigo', String(c.numero)); await org.p.press('#ler-codigo', 'Enter');
    await org.p.waitForSelector('#identificar [data-origem=digitado]');
    await org.p.click('#confirmar');
    await org.p.waitForSelector(`[data-cracha="${c.numero}"] [data-situacao=conferido]`);
  }
  assert.equal(await org.p.textContent('#digitados'), String(crachas.length - 1));
  assert.equal(await org.p.textContent('#conferidos'), crachas.length + ' / ' + crachas.length);
  await org.p.click('#liberar-grupo');
  await org.p.waitForSelector('#liberado');
  assert.equal(await org.p.locator('#ler-codigo').count(), 0, 'grupo liberado não lê mais crachás');
  if (capturas) await org.p.screenshot({ path: capturas + '/21-portaria-liberado.png' });

  const ent = await pagina(base, '/fase3/crachas?inscricao=' + id, e.conta, e.pin);
  await ent.p.waitForSelector('#crachas canvas.qr');
  assert.equal(await ent.p.locator('#crachas [data-cracha]').count(), crachas.length);
  const escuros = await ent.p.evaluate(() => { const c = document.querySelector('canvas.qr'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 50) n++; return n; });
  assert.ok(escuros > 100, 'QR desenhado');
  if (capturas) await ent.p.screenshot({ path: capturas + '/21-crachas-impressao.png', fullPage: true });
  assert.deepEqual(ent.erros, []); assert.deepEqual(org.erros, []);
  await ent.ctx.close(); await org.ctx.close();
});

test('Tela 21 com o perfil portaria: a organização cria a conta pela tela, o PIN aparece uma vez; a portaria confere e libera sem ver o que é da organização', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, aprovada } = await iniciar(t);
  await abrir();
  const e = await aprovada('CTG Portão fictício'), id = e.inscricao.id;
  const capturas = process.env.W9_CAPTURAS;
  await req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: id }, coord);
  const crachas = (await req('/api/fase3/portaria/' + id, 'GET', undefined, coord)).dados.crachas;

  const org = await pagina(base, '/fase3/portaria', 'coord', PIN_COORD);
  await org.p.waitForSelector('#contas-portaria');
  assert.equal(await org.p.locator('#emitir-todos').count(), 1);
  await org.p.fill('#contas-portaria input[name=nome]', 'Portão 1 fictício');
  await org.p.fill('#contas-portaria input[name=login]', 'portao1');
  await org.p.click('#criar-conta-portaria');
  await org.p.waitForSelector('#pin-portaria .pin');
  const pin = (await org.p.textContent('#pin-portaria .pin')).trim();
  assert.match(pin, /^\d{6}$/);
  assert.equal(await org.p.locator('#contas tr[data-conta]').count(), 1);
  if (capturas) await org.p.screenshot({ path: capturas + '/21-portaria-contas.png' });
  await org.p.click('#pin-portaria button');
  assert.equal(await org.p.locator('#pin-portaria').count(), 0, 'o PIN some depois de anotado');

  const port = await pagina(base, '/fase3/portaria', 'portao1', pin);
  await port.p.waitForSelector('#grupos tr[data-inscricao]');
  assert.equal(await port.p.locator('#emitir-todos').count(), 0, 'portaria não emite crachás');
  assert.equal(await port.p.locator('#contas-portaria').count(), 0, 'portaria não vê as contas');
  assert.equal(await port.p.isHidden('a[href="/fase3/inscricoes"]'), true);
  assert.equal(await port.p.isHidden('a[href="/fase3/substituicoes"]'), true);
  await port.p.click('#grupos tr[data-inscricao]');
  await port.p.waitForSelector('#ler-codigo');
  assert.equal(await port.p.locator('a[href^="/fase3/crachas"]').count(), 0, 'imprimir crachás é da organização');
  for (const c of crachas) {
    // Ler identifica; a conta de portaria confirma pessoa e documento (fluxo da reauditoria P3-GERAL-11).
    await port.p.fill('#ler-codigo', c.codigo); await port.p.press('#ler-codigo', 'Enter');
    await port.p.waitForSelector('#identificar');
    await port.p.click('#confirmar');
    await port.p.waitForSelector(`[data-cracha="${c.numero}"] [data-situacao=conferido]`);
  }
  await port.p.click('#liberar-grupo');
  await port.p.waitForSelector('#liberado');
  assert.match(await port.p.textContent('#liberado'), /Portão 1 fictício/);
  if (capturas) await port.p.screenshot({ path: capturas + '/21-portaria-perfil-liberado.png' });
  assert.deepEqual(org.erros, []); assert.deepEqual(port.erros, []);
  await org.ctx.close(); await port.ctx.close();
});

// Reauditoria do PR #20, P3-020-01: grupo sem crachás. A organização vê "Emitir crachás deste grupo"; a portaria não vê o
// botão e recebe o aviso para pedir a emissão à organização.
test('Tela 21, grupo sem crachás: só a organização vê o botão de emitir; a portaria vê o aviso para pedir à organização', { timeout: 120000 }, async t => {
  const { base, req, coord, abrir, aprovada } = await iniciar(t);
  await abrir();
  await aprovada('CTG sem crachás fictício');
  const conta = (await req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão 2 fictício', login: 'portao2' }, coord)).dados;
  const capturas = process.env.W9_CAPTURAS;

  const org = await pagina(base, '/fase3/portaria', 'coord', PIN_COORD);
  await org.p.waitForSelector('#grupos tr[data-inscricao]');
  await org.p.click('#grupos tr[data-inscricao]');
  await org.p.waitForSelector('#grupo-sem-crachas');
  assert.equal(await org.p.locator('#emitir-grupo').count(), 1, 'a organização emite');

  const port = await pagina(base, '/fase3/portaria', 'portao2', conta.pin);
  await port.p.waitForSelector('#grupos tr[data-inscricao]');
  await port.p.click('#grupos tr[data-inscricao]');
  await port.p.waitForSelector('#grupo-sem-crachas');
  assert.equal(await port.p.locator('#emitir-grupo').count(), 0, 'a portaria não vê o botão');
  assert.equal(await port.p.locator('#emitir-todos').count(), 0);
  assert.match(await port.p.textContent('#grupo-sem-crachas'), /Peça à organização do evento que emita os crachás/);
  if (capturas) await port.p.screenshot({ path: capturas + '/21-portaria-grupo-sem-crachas.png' });
  assert.deepEqual(org.erros, []); assert.deepEqual(port.erros, []);
  await org.ctx.close(); await port.ctx.close();
});
