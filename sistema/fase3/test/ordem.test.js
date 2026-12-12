import test from 'node:test';
import assert from 'node:assert/strict';
import { indiceSorteado, horarioPrevisto, proximaPosicao, lerOrdemImportada, validarRegras, sha256, REGRAS_PADRAO } from '../src/sorteio.js';
import { iniciar } from './apoio.js';

const SEMENTE = '00112233445566778899aabbccddeeff';
const TEMPO = { inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 };
const part = (n, regiao = i => 'R' + (i % 2)) => Array.from({ length: n }, (_, i) => ({ inscricao_id: 'i' + String(i).padStart(2, '0'), entidade: 'CTG ' + i, regiao: regiao(i) }));
// Sorteia tudo, como a cerimônia faria (n = 1, 2, 3...).
function sortearTudo(participantes, regras, semente = SEMENTE) {
  const colocados = [];
  for (let n = 1; colocados.length < participantes.length; n++) colocados.push(proximaPosicao({ semente, ordemId: 'ord', n, participantes, colocados, regras, tempo: TEMPO }));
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

test('Sorteio puro: cada participante uma vez, fixos no início e no fim, mesma região evitada quando proibida', () => {
  const p = part(8);
  const livre = sortearTudo(p, REGRAS_PADRAO);
  assert.deepEqual(livre.map(x => x.inscricao_id).sort(), p.map(x => x.inscricao_id));
  assert.deepEqual(sortearTudo(p, REGRAS_PADRAO).map(x => x.inscricao_id), livre.map(x => x.inscricao_id), 'mesma semente, mesma ordem');
  assert.notDeepEqual(sortearTudo(p, REGRAS_PADRAO, 'ff'.repeat(16)).map(x => x.inscricao_id), livre.map(x => x.inscricao_id));

  const regras = { mesmaRegiaoEmSequencia: false, fixos: [{ inscricao_id: 'i05', onde: 'inicio' }, { inscricao_id: 'i02', onde: 'fim' }, { inscricao_id: 'i07', onde: 'fim' }], pedidos: [] };
  const r = sortearTudo(p, regras);
  assert.equal(r[0].inscricao_id, 'i05'); assert.equal(r[0].origem, 'fixo_inicio');
  assert.deepEqual(r.slice(-2).map(x => [x.inscricao_id, x.origem]), [['i02', 'fixo_fim'], ['i07', 'fixo_fim']]);
  const reg = id => p.find(x => x.inscricao_id === id).regiao;
  for (let k = 1; k < r.length - 2; k++) if (!r[k].alerta) assert.notEqual(reg(r[k].inscricao_id), reg(r[k - 1].inscricao_id), 'posição ' + (k + 1));

  // Todas da mesma região e regra proibindo: sem alternativa, vai com alerta para a coordenação.
  const mesma = sortearTudo(part(3, () => 'R1'), { mesmaRegiaoEmSequencia: false, fixos: [], pedidos: [] });
  assert.equal(mesma[1].alerta, true); assert.match(mesma[1].regra, /sem alternativa/);
  const permitida = sortearTudo(part(3, () => 'R1'), REGRAS_PADRAO);
  assert.match(permitida[1].regra, /Mesma região do nº 1: permitido/); assert.equal(permitida[1].alerta, false);
});

test('Sorteio puro: pedidos de horário atendidos dentro da regra; o impossível vira alerta', () => {
  const p = part(6, () => 'R');
  // i03 precisa dançar até 19:30 (posição 1 ou 2); i04 não antes das 21:00 (posição 5 ou 6).
  const regras = { mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [{ inscricao_id: 'i03', tipo: 'ate', horario: '19:30', motivo: 'menores' }, { inscricao_id: 'i04', tipo: 'nao_antes', horario: '21:00', motivo: 'viagem' }] };
  for (const s of ['11'.repeat(16), '22'.repeat(16), '33'.repeat(16), SEMENTE]) {
    const r = sortearTudo(p, regras, s), pos = id => r.findIndex(x => x.inscricao_id === id) + 1;
    assert.ok(pos('i03') <= 2, 'até 19:30, semente ' + s); assert.ok(pos('i04') >= 5, 'não antes das 21h, semente ' + s);
    assert.ok(r.every(x => !x.alerta));
  }
  // Dois grupos que precisam da posição 1: um deles fica sem atendimento e vai com alerta.
  const imp = sortearTudo(part(3, () => 'R'), { mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [{ inscricao_id: 'i00', tipo: 'ate', horario: '19:00', motivo: 'menores' }, { inscricao_id: 'i01', tipo: 'ate', horario: '19:00', motivo: 'viagem' }] });
  assert.ok(['i00', 'i01'].includes(imp[0].inscricao_id));
  assert.ok(imp.some(x => x.alerta && /não atendido/.test(x.regra)));
  // Pedido depois da meia-noite: "até 00:30" entende-se como madrugada seguinte.
  const noite = sortearTudo(part(12, () => 'R'), { mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [{ inscricao_id: 'i09', tipo: 'nao_antes', horario: '00:30', motivo: 'viagem' }] });
  assert.equal(noite.findIndex(x => x.inscricao_id === 'i09') + 1, 12);
  assert.ok(validarRegras({ mesmaRegiaoEmSequencia: true, fixos: [{ inscricao_id: 'i00', onde: 'inicio' }], pedidos: [{ inscricao_id: 'i00', tipo: 'ate', horario: '19:00', motivo: 'menores' }] }, ['i00']).erro, 'fixo não tem pedido');
  assert.ok(validarRegras({ mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [{ inscricao_id: 'x', tipo: 'ate', horario: '19:00', motivo: 'menores' }] }, ['i00']).erro);
  assert.ok(validarRegras({ mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [{ inscricao_id: 'i00', tipo: 'ate', horario: '25:00', motivo: 'menores' }] }, ['i00']).erro);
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
    regras: { mesmaRegiaoEmSequencia: true, fixos: [{ inscricao_id: g[3].inscricao.id, onde: 'fim' }], pedidos: [] } }, coord);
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
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/desfazer', 'POST', { versao: o.versao, motivo: '' }, coord)).status, 400, 'desfazer exige motivo');
  r = await req('/api/fase3/ordens/' + o.id + '/desfazer', 'POST', { versao: o.versao, motivo: 'Teste de desfazer na cerimônia' }, coord); o = r.dados;
  assert.equal(o.posicoes.length, 0);
  // Publicar antes de completar é recusado.
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, coord)).status, 409);
  for (let k = 0; k < 4; k++) { r = await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord); assert.equal(r.status, 200); o = r.dados; }
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, coord)).status, 409, 'nada mais a sortear');
  assert.equal(o.posicoes[3].inscricao_id, g[3].inscricao.id, 'fixo no fim'); assert.equal(o.posicoes[3].origem, 'fixo_fim');
  assert.deepEqual(o.posicoes.map(p => p.horario.hhmm), ['20:00', '20:30', '21:00', '21:30']);
  const sorteios = o.registro.filter(x => x.acao === 'sortear');
  assert.deepEqual(sorteios.map(x => x.detalhe.n), [1, 2, 3, 4, 5], 'o contador não volta depois de desfazer');
  // Qualquer um refaz o sorteio a partir da semente (depois revelada): candidatos em ordem + HMAC.
  for (const s of sorteios.filter(x => x.detalhe.origem === 'sorteio')) assert.equal(s.detalhe.candidatos[indiceSorteado(semente, o.id, s.detalhe.n, s.detalhe.candidatos.length)], s.detalhe.inscricao_id);
  assert.ok(sorteios[0].detalhe.inscricao_id === primeiro);

  r = await req('/api/fase3/ordens/' + o.id + '/trocar', 'POST', { versao: o.versao, a: 1, b: 2, motivo: 'Decisão da coordenação (teste)' }, coord); assert.equal(r.status, 200);
  const antes = o.posicoes; o = r.dados;
  assert.equal(o.posicoes[0].inscricao_id, antes[1].inscricao_id); assert.match(o.posicoes[0].regra, /trocada com o nº 2/);

  // Entidade: antes da publicação, só "sorteio em andamento".
  r = await req('/api/fase3/minha-ordem', 'GET', undefined, g[0].token);
  assert.deepEqual(r.dados.map(x => x.situacao), ['em_sorteio']); assert.equal(r.dados[0].posicao, undefined);

  r = await req('/api/fase3/ordens/' + o.id + '/publicar', 'POST', { versao: o.versao }, coord);
  assert.equal(r.status, 200); o = r.dados;
  assert.equal(o.situacao, 'publicada'); assert.equal(o.semente, semente, 'semente revelada na publicação'); assert.match(o.hash_publicado, /^[0-9a-f]{64}$/);
  for (const sub of ['sortear', 'desfazer', 'trocar', 'reiniciar', 'publicar']) assert.equal((await req('/api/fase3/ordens/' + o.id + '/' + sub, 'POST', { versao: o.versao, motivo: 'tentativa depois de publicar', a: 1, b: 2 }, coord)).status, 409, sub);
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
  assert.equal((await req('/api/fase3/ordens/' + o.id + '/reiniciar', 'POST', { versao: o.versao, motivo: 'x' }, coord)).status, 400);
  r = await req('/api/fase3/ordens/' + o.id + '/reiniciar', 'POST', { versao: o.versao, motivo: 'Nova inscrição aprovada (teste)' }, coord);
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
    regras: { mesmaRegiaoEmSequencia: true, fixos: [{ inscricao_id: a.inscricao.id, onde: 'inicio' }], pedidos: [] } }, coord);
  assert.equal(r.status, 400, 'ordem do MTG não usa grupos fixos');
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
