// Ficha rápida: o que a tela oferece (funções puras) e a consulta "qual ficha minha está dançando" (GET /api/fase2/agora).
import test from 'node:test';
import assert from 'node:assert/strict';
import { opcoesDoItem, alternarTrecho, pendencias, organizarLista, proximaFicha, textoPeso, criarDitado } from '../../fase1/public/ficha-rapida.js';
import { iniciar, novaApresentacao, configRodeio } from './apoio.js';

test('Opções do item vêm dos "( )" da própria planilha', () => {
  assert.deepEqual(opcoesDoItem('1ª figura incorreta conforme transcrição: ( ) peão ( ) prenda.'), ['peão', 'prenda']);
  assert.deepEqual(opcoesDoItem('Sarandeio em desarmonia ( )1ª fig. ( )2ªfig.'), ['1ª fig.', '2ª fig.']);
  assert.deepEqual(opcoesDoItem('Desarmonia no canto ( ) Peões ( ) Prenda'), ['Peões', 'Prenda']);
  assert.deepEqual(opcoesDoItem('Item sem opção'), []);
  assert.equal(textoPeso(0.005), '0,005');
});

test('Trecho pronto: um toque põe, outro tira, e o que foi digitado fica', () => {
  assert.equal(alternarTrecho('', 'peão'), 'Peão');
  assert.equal(alternarTrecho('Peão', 'um par'), 'Peão, um par');
  assert.equal(alternarTrecho('Peão, um par', 'peão'), 'Um par');
  assert.equal(alternarTrecho('Errou a volta', 'no final'), 'Errou a volta, no final');
  const frase = 'Erros pontuais, descritos nos itens.';
  assert.equal(alternarTrecho('Boa dança', frase), 'Boa dança. ' + frase);
  assert.equal(alternarTrecho(frase, frase), '');
});

test('O que falta para enviar aponta o item e o campo', () => {
  const zero = { estado: 'zero', ocorrencias: [], descritivo: '' };
  const campos = d => pendencias('correcao', d).map(x => [x.indice, x.campo]);
  assert.deepEqual(campos({ itens: [zero, { ...zero, estado: 'pendente' }], parecer: 'ok' }), [[1, '.estado']]);
  assert.deepEqual(campos({ itens: [{ estado: 'desconto', ocorrencias: [], descritivo: '' }], parecer: 'ok' }), [[0, '.estado']]);
  assert.deepEqual(campos({ itens: [{ estado: 'desconto', ocorrencias: [{ valor: .1 }], descritivo: ' ' }], parecer: '' }), [[0, 'textarea'], [null, '#parecer']]);
  assert.deepEqual(campos({ itens: [zero], parecer: 'ok' }), []);
  const nove = v => Array.from({ length: 9 }, () => ({ valor: v, descritivo: '' }));
  assert.equal(pendencias('interpretacao', { itens: nove(4), tradicionalidade: 0, parecer: 'ok' }).length, 9);
  assert.equal(pendencias('interpretacao', { itens: nove(3.9), tradicionalidade: 0, parecer: 'ok' }).length, 0);
});

test('Lista: quem está dançando primeiro, enviadas no fim; sem a situação, a ordem do servidor fica', () => {
  const f = (id, grupo, status) => ({ id, grupo, status });
  const fichas = [f('a1', 'A', 'enviada'), f('b1', 'B'), f('c1', 'C'), f('c2', 'C')];
  assert.deepEqual(organizarLista(fichas, null), [{ tipo: 'todas', titulo: '', fichas }]);
  const agora = { apresentacoes: [{ situacao: 'dancando', fichas: ['c2', 'c1'] }, { situacao: 'aguardando', fichas: ['b1'] }, { situacao: 'aguardando', fichas: ['a1'] }] };
  const s = organizarLista(fichas, agora);
  assert.deepEqual(s.map(x => [x.tipo, x.fichas.map(y => y.id)]), [['dancando', ['c2', 'c1']], ['aguardando', ['b1']], ['enviada', ['a1']]]);
  assert.equal(proximaFicha(s, 'c2').id, 'c1', 'primeiro o mesmo grupo');
  assert.equal(proximaFicha(s, 'c1', id => id === 'c2').id, 'b1', 'a que espera a internet é pulada');
});

test('Fala: sem reconhecimento no navegador o botão não existe', () => {
  assert.equal(criarDitado({}), null);
  const ouvido = [];
  class Falso { start() { this.onresult({ resultIndex: 0, results: [[{ transcript: 'peão atrasado' }]] }); this.onend(); } stop() {} }
  criarDitado({ webkitSpeechRecognition: Falso }).ouvir(t => ouvido.push(t));
  assert.deepEqual(ouvido, ['peão atrasado']);
});

test('GET /api/fase2/agora devolve só as fichas de quem perguntou, pela situação do tablado', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const a = await novaApresentacao(env, 'CTG Primeiro (fictício)'), b = await novaApresentacao(env, 'CTG Segundo (fictício)');
  const minhas = m => m.esperado.filter(x => x.usuario_id === 'a1').map(x => x.id).sort();
  const agora = async token => (await env.req('/api/fase2/agora', 'GET', null, token)).dados.apresentacoes;
  let r = await agora(env.tokens.a1);
  assert.deepEqual(r.map(x => x.situacao), ['aguardando', 'aguardando']);
  assert.deepEqual(r[0].fichas.toSorted(), minhas(a));
  const iniciou = await env.req('/api/fase2/tablado/' + b.id, 'POST', { acao: 'iniciar' }, env.tokens.coord);
  assert.equal(iniciou.status, 201, JSON.stringify(iniciou.dados));
  r = await agora(env.tokens.a1);
  assert.deepEqual(r.map(x => x.situacao), ['dancando', 'aguardando']);
  assert.deepEqual(r[0].fichas.toSorted(), minhas(b));
  assert.deepEqual(Object.keys(r[0]).sort(), ['fichas', 'situacao'], 'nada além de situação e ids próprios');
  assert.equal((await env.req('/api/fase2/agora', 'GET', null, env.tokens.coord)).status, 403);
  assert.equal((await env.req('/api/fase2/agora')).status, 401);
});
