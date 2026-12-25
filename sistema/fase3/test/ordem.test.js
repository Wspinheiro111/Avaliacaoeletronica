import test from 'node:test';
import assert from 'node:assert/strict';
import { indiceSorteado, horarioPrevisto, proximaPosicao, lerOrdemImportada, reconstruirCerimonia, validarRegras, sha256, REGRAS_PADRAO } from '../src/sorteio.js';
import { iniciar, SEGUNDO } from './apoio.js';

const SEMENTE = '00112233445566778899aabbccddeeff';
const TEMPO = { inicio: '2027-01-08T19:00-03:00' };
const part = (n, regiao = i => 'R' + (i % 2)) => Array.from({ length: n }, (_, i) => ({ inscricao_id: 'i' + String(i).padStart(2, '0'), entidade: 'CTG ' + i, regiao: regiao(i) }));
// Sorteia tudo, como a cerimônia faria (n = 1, 2, 3...).
function sortearTudo(participantes, regras, semente = SEMENTE) {
  const colocados = [];
  for (let n = 1; colocados.length < participantes.length; n++) colocados.push(proximaPosicao({ semente, ordemId: 'ord', n, participantes, colocados, regras }));
  return colocados;
}

test('Sorteio puro: índice determinístico pela semente, horário previsto e virada da meia-noite', () => {
  assert.equal(indiceSorteado(SEMENTE, 'ord', 1, 7), indiceSorteado(SEMENTE, 'ord', 1, 7));
  const dist = new Set(Array.from({ length: 40 }, (_, n) => indiceSorteado(SEMENTE, 'ord', n + 1, 5)));
  assert.equal(dist.size, 5, 'todos os índices aparecem');
  assert.throws(() => indiceSorteado(SEMENTE, 'ord', 1, 0));
  assert.deepEqual(horarioPrevisto(TEMPO.inicio, 25, 5, 1), { iso: '2027-01-08T19:00-03:00', data: '2027-01-08', hhmm: '19:00' });
  assert.equal(horarioPrevisto(TEMPO.inicio, 25, 5, 4).hhmm, '20:30');
  assert.deepEqual(horarioPrevisto(TEMPO.inicio, 25, 5, 11), { iso: '2027-01-09T00:00-03:00', data: '2027-01-09', hhmm: '00:00' });
  assert.equal(sha256('a').length, 64);
});

test('Sorteio puro: cada participante uma vez, determinístico pela semente; mesma região evitada quando a regra proíbe', () => {
  const p = part(8);
  const livre = sortearTudo(p, REGRAS_PADRAO);
  assert.deepEqual(livre.map(x => x.inscricao_id).sort(), p.map(x => x.inscricao_id));
  assert.deepEqual(sortearTudo(p, REGRAS_PADRAO).map(x => x.inscricao_id), livre.map(x => x.inscricao_id), 'mesma semente, mesma ordem');
  assert.notDeepEqual(sortearTudo(p, REGRAS_PADRAO, 'ff'.repeat(16)).map(x => x.inscricao_id), livre.map(x => x.inscricao_id));

  const r = sortearTudo(p, { mesmaRegiaoEmSequencia: false });
  const reg = id => p.find(x => x.inscricao_id === id).regiao;
  for (let k = 1; k < r.length; k++) if (!r[k].alerta) assert.notEqual(reg(r[k].inscricao_id), reg(r[k - 1].inscricao_id), 'posição ' + (k + 1));

  // Todas da mesma região e regra proibindo: sem alternativa, vai com alerta para a coordenação.
  const mesma = sortearTudo(part(3, () => 'R1'), { mesmaRegiaoEmSequencia: false });
  assert.equal(mesma[1].alerta, true); assert.match(mesma[1].regra, /sem alternativa/);
  const permitida = sortearTudo(part(3, () => 'R1'), REGRAS_PADRAO);
  assert.match(permitida[1].regra, /Mesma região do nº 1: permitido/); assert.equal(permitida[1].alerta, false);

  // Pedidos de horário e grupos fixos não são regra do sistema (combinados antes; a coordenação troca posições).
  assert.ok(validarRegras({ mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [] }).erro);
  assert.ok(validarRegras({ mesmaRegiaoEmSequencia: 'sim' }).erro);
  assert.deepEqual(validarRegras({ mesmaRegiaoEmSequencia: false }).regras, { mesmaRegiaoEmSequencia: false });
});

test('ENART: leitura da ordem oficial colada (com ou sem número, acentos e separadores)', () => {
  const p = [{ inscricao_id: 'a', entidade: 'CTG Querência Fictícia' }, { inscricao_id: 'b', entidade: 'CTG Os Lanceiros Fictícios' }, { inscricao_id: 'c', entidade: 'CTG Ronda Fictícia' }];
  assert.deepEqual(lerOrdemImportada('2; CTG Os Lanceiros Ficticios\n1\tctg querencia ficticia\n3 - CTG Ronda Fictícia ; Cidade X', p).ordem.map(x => x.inscricao_id), ['a', 'b', 'c']);
  assert.deepEqual(lerOrdemImportada('CTG Ronda Fictícia\n\nCTG Querência Fictícia\nCTG Os Lanceiros Fictícios\n', p).ordem.map(x => x.inscricao_id), ['c', 'a', 'b']);
  assert.match(lerOrdemImportada('CTG Ronda Fictícia\nCTG Querência Fictícia', p).erros.join(), /Faltam na ordem: CTG Os Lanceiros/);
  assert.match(lerOrdemImportada('1; CTG Ronda Fictícia\n1; CTG Querência Fictícia\n3; CTG Os Lanceiros Fictícios', p).erros.join(), /de 1 a 3/);
  assert.match(lerOrdemImportada('CTG Ronda Fictícia\nCTG Outro\nCTG Querência Fictícia\nCTG Os Lanceiros Fictícios', p).erros.join(), /"CTG Outro" não é entidade aprovada/);
  assert.match(lerOrdemImportada('1; CTG Ronda Fictícia\nCTG Querência Fictícia\nCTG Os Lanceiros Fictícios', p).erros.join(), /Numere todas/);
});

// Auditoria da23173, achado 08: "35 CTG" é nome de entidade nos resultados oficiais e era lido como posição 35 da entidade "CTG".
test('Achado 08: nome que começa com número é lido como nome na lista sem numeração, e como posição só na lista toda numerada', () => {
  const part = (...nomes) => nomes.map((entidade, i) => ({ inscricao_id: 'i' + (i + 1), entidade }));
  const ordem = (texto, p) => { const r = lerOrdemImportada(texto, p); assert.ok(r.ordem, JSON.stringify(r)); return r.ordem.map(x => x.inscricao_id).join(); };
  const p = part('CTG Querência Fictícia', '35 CTG', '20 de Setembro Fictício');
  assert.equal(ordem('35 CTG\nCTG Querência Fictícia\n20 de Setembro Fictício', p), 'i2,i1,i3');
  assert.equal(ordem('20 de setembro ficticio; Cidade X\n35 ctg\nCTG Querência Fictícia', p), 'i3,i2,i1', 'sem acento e com cidade');
  for (const sep of ['; ', '\t', ' ', ' - ', '. ', 'º ']) assert.equal(ordem(['2' + sep + '35 CTG', '1' + sep + 'CTG Querência Fictícia', '3' + sep + '20 de Setembro Fictício'].join('\n'), p), 'i1,i2,i3', 'numerada com "' + sep + '"');
  assert.equal(ordem('35 CTG', part('35 CTG')), 'i1', 'uma entidade só');
  // As duas leituras existem: a numeração completa de 1 a n decide; sem ela, vale o nome inteiro.
  const dois = part('CTG Fictício', '2 CTG Fictício');
  assert.equal(ordem('1 2 CTG Fictício\n2 CTG Fictício', dois), 'i2,i1');
  assert.equal(ordem('2 CTG Fictício\nCTG Fictício', dois), 'i2,i1');
  // O que não confere continua recusado, e a mensagem mostra o nome como foi escrito.
  const semEla = lerOrdemImportada('35 CTG\nCTG Querência Fictícia', part('CTG Querência Fictícia', 'CTG')).erros;
  assert.match(semEla.join(), /Numere todas/, 'com a entidade "CTG" aprovada, 35 é posição e a lista está incompleta');
  assert.deepEqual(lerOrdemImportada('CTG Querência Fictícia\n35 CTG', part('CTG Querência Fictícia')).erros, ['Linha 2: "35 CTG" não é entidade aprovada nesta modalidade e categoria']);
  assert.match(lerOrdemImportada('1; CTG Querência Fictícia\n2; CTG Outro', part('CTG Querência Fictícia')).erros.join(), /^Linha 2: "CTG Outro" não é entidade aprovada/);
  assert.match(lerOrdemImportada('1; 35 CTG\n35 CTG\n3; CTG Querência Fictícia', p).erros.join(), /Numere todas/);
});

test('Achado 08: importar pela tela 19 só os nomes, com "35 CTG" entre eles', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG Alfa fictício'), b = await env.aprovada('35 CTG');
  const o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord)).dados;
  const r = await env.req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '35 CTG\nCTG Alfa fictício' }, env.coord);
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(r.dados.posicoes.map(x => x.inscricao_id), [b.inscricao.id, a.inscricao.id]);
});

test('Ordem (rodeio): só aprovadas, compromisso da semente, sortear, desfazer com motivo, trocar, publicar trava e a entidade vê a posição', async t => {
  const { db, req, coord, abrir, aprovada, novaEntidade } = await iniciar(t);
  await abrir();
  const g = [];
  for (const [nome, rt] of [['CTG Alfa fictício', '3ª RT'], ['CTG Beta fictício', '3ª RT'], ['CTG Gama fictício', '9ª RT'], ['CTG Delta fictício', '12ª RT']]) g.push(await aprovada(nome, rt));
  const rascunho = await novaEntidade('CTG Rascunho fictício', 'rascunhox');
  await req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, rascunho.token);

  let r = await req('/api/fase3/ordens', 'GET', undefined, coord);
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.find(i => i.categoria === 'adulta' && i.modalidade === 'dancas_tradicionais').aprovadas, 4);
  assert.equal((await req('/api/fase3/ordens', 'GET', undefined, g[0].token)).status, 403, 'entidade não abre a gestão da ordem');
  assert.equal((await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'juvenil', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 }, coord)).status, 409, 'sem aprovadas não abre');
  assert.equal((await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00', tempoMin: 25, trocaMin: 5 }, coord)).status, 400, 'início sem fuso');

  r = await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5,
    regras: { mesmaRegiaoEmSequencia: false } }, coord);
  assert.equal(r.status, 201); let o = r.dados;
  assert.equal(o.total, 4, 'rascunho não entra'); assert.equal(o.semente, null, 'semente secreta durante o sorteio');
  assert.match(o.compromisso, /^[0-9a-f]{64}$/); assert.equal(o.compromissoCurto, o.compromisso.slice(0, 4) + '-' + o.compromisso.slice(4, 8));
  const semente = db.prepare('SELECT semente FROM f3_ordem WHERE id=?').get(o.id).semente;
  assert.equal(sha256(semente), o.compromisso, 'compromisso é o SHA-256 da semente');
  assert.equal((await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 }, coord)).status, 409, 'uma ordem por modalidade e categoria');

  // Presentes e ajuste antes de começar.
  r = await req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-01-08T20:00-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: [g[0].id, g[2].id] }, coord);
  assert.equal(r.status, 200); o = r.dados; assert.equal(o.presentes.length, 2); assert.equal(o.inicio, '2027-01-08T20:00-03:00');

  r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao - 1 }, coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_CONFLITO');
  r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord); o = r.dados;
  assert.equal(o.posicoes.length, 1); assert.equal(o.posicoes[0].horario.hhmm, '20:00');
  const primeiro = o.posicoes[0].inscricao_id;
  r = await req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-01-08T21:00-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: o.presentes }, coord);
  assert.equal(r.status, 409, 'horário e regras travam depois do primeiro sorteio');
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/desfazer', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: '' }, coord)).status, 400, 'desfazer exige motivo');
  r = await req('/api/fase3/ordens/' + o.id + '/desfazer', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: 'Teste de desfazer na cerimônia' }, coord); o = r.dados;
  assert.equal(o.posicoes.length, 0);
  // Publicar antes de completar é recusado.
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, coord)).status, 409);
  for (let k = 0; k < 4; k++) { r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord); assert.equal(r.status, 200); o = r.dados; }
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord)).status, 409, 'nada mais a sortear');
  assert.ok(o.posicoes.every(p => p.origem === 'sorteio'));
  for (let k = 1; k < 4; k++) if (!o.posicoes[k].alerta) assert.notEqual(o.posicoes[k].regiao, o.posicoes[k - 1].regiao, 'mesma região evitada');
  assert.deepEqual(o.posicoes.map(p => p.horario.hhmm), ['20:00', '20:30', '21:00', '21:30']);
  const sorteios = o.registro.filter(x => x.acao === 'sortear');
  assert.deepEqual(sorteios.map(x => x.detalhe.n), [1, 2, 3, 4, 5], 'o contador não volta depois de desfazer');
  // Qualquer um refaz o sorteio a partir da semente (depois revelada): candidatos em ordem + HMAC.
  for (const s of sorteios) assert.equal(s.detalhe.candidatos[indiceSorteado(semente, o.id, s.detalhe.n, s.detalhe.candidatos.length)], s.detalhe.inscricao_id);
  assert.ok(sorteios[0].detalhe.inscricao_id === primeiro);

  r = await req('/api/fase3/ordens/' + o.id + '/trocar', 'POST', { versao: o.versao, segundo: SEGUNDO, a: 1, b: 2, motivo: 'Decisão da coordenação (teste)' }, coord); assert.equal(r.status, 200);
  const antes = o.posicoes; o = r.dados;
  assert.equal(o.posicoes[0].inscricao_id, antes[1].inscricao_id); assert.match(o.posicoes[0].regra, /trocada com o nº 2/);

  // Entidade: antes da publicação, só "sorteio em andamento".
  r = await req('/api/fase3/minha-ordem', 'GET', undefined, g[0].token);
  assert.deepEqual(r.dados.map(x => x.situacao), ['em_sorteio']); assert.equal(r.dados[0].posicao, undefined);

  r = await req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, coord);
  assert.equal(r.status, 200); o = r.dados;
  assert.equal(o.situacao, 'publicada'); assert.equal(o.semente, semente, 'semente revelada na publicação'); assert.match(o.hash_publicado, /^[0-9a-f]{64}$/);
  for (const sub of ['sortear', 'desfazer', 'trocar', 'reiniciar', 'publicar']) assert.equal((await req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, motivo: 'tentativa depois de publicar', a: 1, b: 2, segundo: SEGUNDO }, coord)).status, 409, sub);
  assert.throws(() => db.prepare('UPDATE f3_ordem_posicao SET posicao=9 WHERE ordem_id=? AND posicao=1').run(o.id), /publicada é imutável/);
  assert.throws(() => db.prepare('DELETE FROM f3_ordem_posicao WHERE ordem_id=?').run(o.id), /publicada é imutável/);
  assert.throws(() => db.prepare("UPDATE f3_ordem SET situacao='aberta', versao=versao+1 WHERE id=?").run(o.id), /publicada é imutável/);
  assert.throws(() => db.prepare('DELETE FROM f3_ordem_registro').run(), /só aceita inclusão/);

  const pos = o.posicoes.find(p => p.inscricao_id === g[2].inscricao.id);
  r = await req('/api/fase3/minha-ordem', 'GET', undefined, g[2].token);
  assert.equal(r.status, 200);
  assert.deepEqual([r.dados[0].situacao, r.dados[0].posicao, r.dados[0].total, r.dados[0].horario.hhmm], ['publicada', pos.posicao, 4, pos.horario.hhmm]);
  assert.equal((await req('/api/fase3/minha-ordem', 'GET', undefined, coord)).status, 403);

  // Ata: registro completo, nomes de quem fez.
  r = await req('/api/fase3/ordens/' + o.id, 'GET', undefined, coord);
  assert.deepEqual(r.dados.registro.map(x => x.acao), ['abrir', 'ajustar', 'sortear', 'desfazer', 'sortear', 'sortear', 'sortear', 'sortear', 'trocar', 'publicar']);
  assert.equal(r.dados.registro.find(x => x.acao === 'desfazer').detalhe.motivo, 'Teste de desfazer na cerimônia');
});

test('Ordem: nova aprovada depois da abertura exige reiniciar; reiniciar troca a semente e revela a anterior; telão vê sem semente', async t => {
  const { db, req, coord, abrir, aprovada } = await iniciar(t);
  await abrir();
  await aprovada('CTG Um fictício'); await aprovada('CTG Dois fictício');
  let r = await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 }, coord);
  let o = r.dados; const sementeAntiga = db.prepare('SELECT semente FROM f3_ordem WHERE id=?').get(o.id).semente;
  r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord); o = r.dados;
  await aprovada('CTG Três fictício');
  r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord);
  assert.equal(r.status, 409); assert.equal(r.dados.codigo, 'W9_FASE3_PARTICIPANTES_MUDARAM');
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/reiniciar', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: 'x' }, coord)).status, 400);
  r = await req('/api/fase3/ordens/' + o.id + '/reiniciar', 'POST', { versao: o.versao, segundo: SEGUNDO, motivo: 'Nova inscrição aprovada (teste)' }, coord);
  assert.equal(r.status, 200); o = r.dados;
  assert.equal(o.total, 3); assert.equal(o.posicoes.length, 0);
  const reinicio = o.registro.find(x => x.acao === 'reiniciar');
  assert.equal(reinicio.detalhe.sementeAnterior, sementeAntiga);
  assert.notEqual(o.compromisso, sha256(sementeAntiga));
  r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord); o = r.dados;

  // Telão: perfil telão (conta sintética criada aqui), vê a posição sem a semente.
  db.prepare("INSERT INTO usuario(id,evento_id,nome,login,hash,perfil) SELECT 'telao-teste',evento_id,'Telão',login||'-telao',hash,'telao' FROM usuario WHERE perfil='coordenador' LIMIT 1").run();
  const login = db.prepare("SELECT login FROM usuario WHERE id='telao-teste'").get().login;
  const tok = (await req('/api/login', 'POST', { evento: 'demo', login, pin: '333333' })).dados.token;
  r = await req('/api/fase3/telao/ordens', 'GET', undefined, tok);
  assert.equal(r.status, 200); assert.equal(r.dados[0].posicoes.length, 1); assert.equal(JSON.stringify(r.dados).includes(db.prepare('SELECT semente FROM f3_ordem').get().semente), false);
  assert.equal((await req('/api/fase3/ordens', 'GET', undefined, tok)).status, 403, 'telão não opera o sorteio');
});

test('Ordem (ENART): o sistema não sorteia; importa a ordem oficial do MTG, confere e publica', async t => {
  const { req, coord, abrir, aprovada } = await iniciar(t);
  await abrir();
  const a = await aprovada('CTG Querência fictícia'), b = await aprovada('CTG Lanceiros fictícios'), c = await aprovada('CTG Ronda fictícia');
  let r = await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5,
    regras: { mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [] } }, coord);
  assert.equal(r.status, 400, 'pedidos de horário e grupos fixos não existem no sistema');
  r = await req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'importada', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5 }, coord);
  let o = r.dados; assert.equal(o.compromisso, null);
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord)).status, 409, 'ENART: o sistema não sorteia');
  r = await req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '1; CTG Ronda ficticia\n2; CTG Querência fictícia' }, coord);
  assert.equal(r.status, 422); assert.equal(r.dados.codigo, 'W9_FASE3_IMPORTACAO'); assert.match(r.dados.erro, /Faltam na ordem: CTG Lanceiros/); assert.ok(r.dados.detalhes.length);
  r = await req('/api/fase3/ordens/' + o.id + '/importar', 'POST', { versao: o.versao, texto: '1; CTG Ronda ficticia\n2; CTG Querência fictícia\n3; CTG Lanceiros fictícios' }, coord);
  assert.equal(r.status, 200); o = r.dados;
  assert.deepEqual(o.posicoes.map(p => [p.inscricao_id, p.horario.hhmm, p.origem]), [[c.inscricao.id, '08:00', 'importada'], [a.inscricao.id, '08:30', 'importada'], [b.inscricao.id, '09:00', 'importada']]);
  r = await req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, coord); o = r.dados;
  assert.equal(o.situacao, 'publicada'); assert.equal(o.semente, null);
  r = await req('/api/fase3/minha-ordem', 'GET', undefined, b.token);
  assert.deepEqual([r.dados[0].posicao, r.dados[0].horario.hhmm], [3, '09:00']);
});

// Auditoria da23173, achado 09: trocar posições zerava o alerta e deixava duas entidades da mesma região em sequência sem aviso.
test('Achado 09: depois de cada troca, o alerta e a regra da mesma região valem para as posições trocadas e para as vizinhas', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const [n, rt] of [['A', '1ª RT'], ['B', '1ª RT'], ['C', '2ª RT'], ['D', '2ª RT'], ['E', '3ª RT'], ['F', '4ª RT']]) await env.aprovada('CTG fictício troca ' + n, rt);
  const ok = async (o, sub, corpo = {}) => { const r = await env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, ...corpo }, env.coord); assert.equal(r.status, 200, sub + ': ' + JSON.stringify(r.dados)); return r.dados; };
  const conferir = (o, onde) => o.posicoes.forEach((p, i) => {
    const mesma = i > 0 && p.regiao === o.posicoes[i - 1].regiao, aqui = `${onde}, nº ${p.posicao}: ${p.regra}`;
    assert.equal(p.alerta, mesma, 'alerta em ' + aqui);
    assert.deepEqual(p.regra.match(/Mesma região do nº \d+/g) ?? [], mesma ? ['Mesma região do nº ' + (p.posicao - 1)] : [], 'texto em ' + aqui);
  });
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5, regras: { mesmaRegiaoEmSequencia: false } }, env.coord)).dados;
  for (let i = 0; i < 6; i++) o = await ok(o, 'sortear');
  conferir(o, 'sorteio');
  const trocar = async (a, b) => {
    const nomes = o.posicoes.map(p => p.inscricao_id);
    o = await ok(o, 'trocar', { a, b, motivo: 'Combinado antes (teste)', segundo: SEGUNDO });
    [nomes[a - 1], nomes[b - 1]] = [nomes[b - 1], nomes[a - 1]];
    assert.deepEqual(o.posicoes.map(p => p.inscricao_id), nomes, 'só as duas posições trocam de lugar');
    for (const [p, outra] of [[a, b], [b, a]]) assert.match(o.posicoes[p - 1].regra, new RegExp('trocada com o nº ' + outra + ' pela coordenação$'));
    conferir(o, `troca ${a} e ${b}`);
  };
  for (const [a, b] of [[1, 2], [2, 3], [1, 6], [3, 5], [5, 4], [2, 6], [1, 4]]) await trocar(a, b);
  // Seja qual for o sorteio: junta as duas da 1ª RT, separa (o aviso some) e junta de novo.
  const rt1 = () => o.posicoes.filter(p => p.regiao === '1ª RT').map(p => p.posicao), avisos = () => o.posicoes.filter(p => p.alerta && p.regiao === '1ª RT');
  const juntar = async () => { const [x, y] = rt1(); if (y !== x + 1) await trocar(y, x + 1); assert.equal(avisos().length, 1); };
  await juntar();
  const [x, y] = rt1(); await trocar(y, x > 2 ? 1 : 6);
  assert.deepEqual(avisos(), []);
  await juntar();
  const [n] = avisos();
  assert.match(n.regra, /^Mesma região do nº \d+ depois da troca: decisão da coordenação/);
  // O texto vai para o retrato publicado, e a cerimônia continua reconstruível.
  o = await ok(o, 'publicar');
  const retrato = JSON.parse(env.db.prepare('SELECT publicado FROM f3_ordem WHERE id=?').get(o.id).publicado);
  assert.equal(retrato.posicoes.find(p => p.posicao === n.posicao).regra, n.regra);
  assert.deepEqual(reconstruirCerimonia(retrato).divergencias, []);
});

// Uma situação por teste: em PostgreSQL cada teste monta o próprio banco.
for (const [modo, permitido, titulo] of [
  ['sorteio', true, 'com a mesma região permitida, a troca só informa no texto, sem alerta'],
  ['importada', false, 'na ordem oficial do MTG o sistema não confere região, nem depois da troca'],
]) test('Achado 09: ' + titulo, async t => {
  const env = await iniciar(t); await env.abrir();
  const nomes = [['CTG fictício P', '1ª RT'], ['CTG fictício Q', '2ª RT'], ['CTG fictício R', '1ª RT'], ['CTG fictício S', '3ª RT']];
  for (const [nome, rt] of nomes) await env.aprovada(nome, rt);
  const ok = async (o, sub, corpo = {}) => { const r = await env.req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, ...corpo }, env.coord); assert.equal(r.status, 200, sub + ': ' + JSON.stringify(r.dados)); return r.dados; };
  let o = (await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo, inicio: '2027-02-20T08:00-03:00', tempoMin: 25, trocaMin: 5, regras: { mesmaRegiaoEmSequencia: permitido } }, env.coord)).dados;
  if (modo === 'importada') o = await ok(o, 'importar', { texto: nomes.map(x => x[0]).join('\n') });
  else for (let i = 0; i < 4; i++) o = await ok(o, 'sortear');
  // Leva P e R para as posições 1 e 2 (cada troca só quando preciso).
  for (const [alvo, nome] of [[1, 'CTG fictício P'], [2, 'CTG fictício R']]) {
    const de = o.posicoes.find(p => p.entidade === nome).posicao;
    if (de !== alvo) o = await ok(o, 'trocar', { a: alvo, b: de, motivo: 'Combinado antes (teste)', segundo: SEGUNDO });
  }
  // Tira R da posição 2 e põe de volta: o texto não acompanha quem saiu e reaparece quando volta.
  const ida = { a: 2, b: 4, motivo: 'Combinado antes (teste)', segundo: SEGUNDO };
  o = await ok(o, 'trocar', ida); assert.ok(o.posicoes.every(p => !/Mesma região/.test(p.regra)));
  o = await ok(o, 'trocar', ida);
  const [p1, p2, p3] = o.posicoes;
  assert.deepEqual([p1.regiao, p2.regiao], ['1ª RT', '1ª RT']);
  assert.deepEqual([p1.alerta, p2.alerta, p3.alerta], [false, false, false]);
  if (modo === 'sorteio') assert.match(p2.regra, /^Mesma região do nº 1: permitido/); else assert.match(p2.regra, /^Ordem oficial do MTG(; trocada com o nº \d pela coordenação)+$/);
  assert.doesNotMatch(p1.regra + p3.regra, /Mesma região/);
});
