import test from 'node:test';
import assert from 'node:assert/strict';
import { conferir, calcularTaxa, idadeEm, normalizarDocumento, dataValida, chaveIdentidade } from '../src/conferencia.js';
import { dadosValidos, dancarino } from './apoio.js';

const regra = { dancarinos: { min: 4, max: 6 }, musicos: { max: 2 }, paresIguais: true };
const estado = (c, id) => c.itens.find(i => i.id === id)?.estado;

test('Conferência: grupo completo e pago pode ser enviado e aprovado', () => {
  const c = conferir(dadosValidos(4), regra, { dataReferenciaIdade: '2026-01-01', pagamento: 'confirmado' });
  assert.equal(c.bloqueios, 0); assert.equal(c.pendencias, 0); assert.ok(c.podeEnviar && c.podeAprovar);
});

test('Conferência: quantidade, pares, músicos e documento repetido bloqueiam o envio', () => {
  const d = dadosValidos(3); d.dancarinos.push(dancarino(9, { par: 'peao', documento: 'doc-00001' }));
  d.musicos.push({ nome: 'a', instrumento: 'violão' }, { nome: 'b', instrumento: 'gaita' });
  const c = conferir(d, regra, { pagamento: 'pendente' });
  assert.equal(estado(c, 'qtd_dancarinos'), 'ok');
  assert.equal(estado(c, 'pares'), 'bloqueio');
  assert.equal(estado(c, 'qtd_musicos'), 'bloqueio');
  assert.equal(estado(c, 'documento_repetido'), 'bloqueio', 'DOC00001 e doc-00001 são o mesmo documento');
  assert.equal(c.podeEnviar, false);
  assert.equal(estado(conferir(dadosValidos(8), regra), 'qtd_dancarinos'), 'bloqueio');
  assert.equal(estado(conferir(dadosValidos(2), regra), 'qtd_dancarinos'), 'bloqueio');
});

test('Conferência: dados incompletos e responsáveis vazios bloqueiam', () => {
  const d = dadosValidos(4); d.patrao.nome = ''; d.dancarinos[2].nascimento = '2001-02-30'; d.dancarinos[3].par = '';
  const c = conferir(d, regra);
  assert.equal(estado(c, 'responsaveis'), 'bloqueio');
  assert.deepEqual(c.itens.find(i => i.id === 'dados_dancarinos').linhas, [3, 4]);
});

test('Conferência: menor de 18 sem autorização e conflito de grupo são pendências (enviam, não aprovam)', () => {
  const d = dadosValidos(4); d.dancarinos[0].nascimento = '2008-01-02'; // 17 anos em 01/01/2026
  const conflitos = new Map([[normalizarDocumento(d.dancarinos[1].documento), [{ entidade: 'CTG X fictício', inscricao_id: 'i' }]]]);
  const semRevelar = conferir(d, regra, { dataReferenciaIdade: '2026-01-01', conflitos, pagamento: 'confirmado' });
  assert.equal(estado(semRevelar, 'autorizacao_menor'), 'pendencia');
  assert.equal(estado(semRevelar, 'outro_grupo'), 'pendencia');
  assert.ok(!semRevelar.itens.find(i => i.id === 'outro_grupo').detalhe.includes('CTG X'), 'entidade não vê onde está o conflito');
  assert.ok(semRevelar.podeEnviar); assert.equal(semRevelar.podeAprovar, false);
  const org = conferir(d, regra, { dataReferenciaIdade: '2026-01-01', conflitos, pagamento: 'confirmado', revelarConflitos: true,
    autorizacoes: new Set([chaveIdentidade(d.dancarinos[0])]) });
  assert.match(org.itens.find(i => i.id === 'outro_grupo').detalhe, /CTG X fictício/);
  assert.equal(estado(org, 'autorizacao_menor'), 'ok');
});

test('Conferência: idade completa sem fuso, datas e documentos normalizados, taxa em centavos', () => {
  assert.equal(idadeEm('2008-01-01', '2026-01-01'), 18);
  assert.equal(idadeEm('2008-01-02', '2026-01-01'), 17);
  assert.equal(idadeEm('2008-02-29', '2026-02-28'), 17);
  assert.equal(dataValida('2026-02-29'), false); assert.equal(dataValida('2024-02-29'), true);
  assert.equal(normalizarDocumento(' 12.345.678-9 '), '123456789');
  assert.deepEqual(calcularTaxa({ grupo: 30000, porDancarino: 2000 }, dadosValidos(24)), { grupo: 30000, porDancarino: 2000, dancarinos: 24, total: 78000 });
});
