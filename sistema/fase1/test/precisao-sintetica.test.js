import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretacao, entrada, correcao, harmonia } from '../src/calculo.js';
const a=[3.12,3.11,3.12], b=[3.11,3.12,3.10,3.11,3.09,3.10];
test('Interpretação sintética: truncamento e desconto',()=>{
  assert.equal(interpretacao(a,b,0,'truncar'),3.113);
  assert.equal(interpretacao(a,b,.05,'truncar'),3.063);
  assert.equal(interpretacao([4,4,4],[4,4,4,4,4,4],0,'truncar'),4);
});
test('Interpretação sintética: arredondamento difere do truncamento',()=>assert.equal(interpretacao(a,b),3.114));
test('Entrada sintética: precisão da média',()=>assert.equal(entrada([8.85,8.75,8.8,8.79],'truncar'),8.797));
test('Correção sem descontos',()=>assert.equal(correcao([]),3));
test('Harmonia sintética: descontos',()=>{
  assert.equal(harmonia([.025,.04,.03]),1.905);
  assert.equal(harmonia([.05,.04,.03]),1.88);
  assert.equal(harmonia([.03,.03,.03]),1.91);
});
