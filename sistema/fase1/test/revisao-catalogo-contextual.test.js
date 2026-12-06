import test from 'node:test';
import assert from 'node:assert/strict';
import {prepararDecisoes,conferirDecisoes} from '../scripts/revisar-catalogo-contextual.mjs';
import {CATEGORIAS} from '../src/calculo.js';
const counts={dancas:1,correcao:2,harmonia:1,interpretacao:9},hashes={revisao:'a'.repeat(64),catalogo:'b'.repeat(64)};
const fixture=()=>{
 const cat={D:{correcao:[{item:'Figura',pesos:[.05]},{item:'Outros',pesos:[]}],harmonia:[{item:'Erro de Par',pesos:[.02,.03,.08]}],interpretacao:Array.from({length:9},(_,i)=>'Item '+i)}};
 const rev={estado:'proposta_privada_nao_homologada',categorias_cadastraveis:[...CATEGORIAS],itens:[
  {danca:'D',quesito:'correcao',indice:0,item:'Figura',fonte:'Sintética',proposta:{pesos:[.05]}},
  {danca:'D',quesito:'correcao',indice:1,item:'Outros',fonte:'Sintética',proposta:{pesos:[]}},
  {danca:'D',quesito:'harmonia',indice:0,item:'Erro de Par',fonte:'Sintética',proposta:{pesosPorCategoria:null,quem:null,quebraTotal:false}}
 ]};
 const d=prepararDecisoes(rev,cat,hashes,counts);
 return {cat,rev,d};
};
const aprovar=d=>{
 d.estado='decisoes_registradas';d.responsavel='Responsável sintético';d.referencia_aprovacao='Teste exclusivamente sintético';
 for(const x of d.itens)Object.assign(x,{decisao:'aprovada',tratamento:'desconto',fonte_decisao:'Fonte sintética',justificativa:'Decisão sintética'});
 d.itens[0].pesos=[.05];Object.assign(d.itens[1],{pesos:[],tratamento:'sem_desconto'});
 Object.assign(d.itens[2],{pesosPorCategoria:Object.fromEntries(CATEGORIAS.map(c=>[c,[.03,.08]])),quem:['par'],quebraTotal:false});return d;
};
test('Revisão prepara decisões vazias e não presume aprovação',()=>{
 const {cat,rev,d}=fixture();assert.equal(d.itens.length,3);assert.ok(d.itens.every(x=>x.decisao===null&&x.tratamento===null));
 assert.throws(()=>conferirDecisoes(rev,cat,d,hashes,counts),/vinculadas/);
 const a=aprovar(d),out=conferirDecisoes(rev,cat,a,hashes,counts);
 assert.deepEqual(out.D.interpretacao,cat.D.interpretacao);assert.deepEqual(out.D.correcao[0].pesos,[.05]);assert.equal(out.D.correcao[1].tratamento,'sem_desconto');
});
test('Revisão rejeita hash diferente, decisão faltante, identidade alterada e peso incompatível',()=>{
 for(const change of [
 d=>d.catalogo_sha256='c'.repeat(64),d=>d.itens.pop(),d=>d.itens.push({...d.itens[0]}),
 d=>d.itens[0].item='Alterado',d=>d.itens[1].decisao=null,d=>d.itens[1].pesos=[.05],
 d=>d.itens[2].pesosPorCategoria.adulta=[.02],d=>d.itens[0].fonte_decisao='',d=>d.responsavel=null
 ]){const {cat,rev,d}=fixture();aprovar(d);change(d);assert.throws(()=>conferirDecisoes(rev,cat,d,hashes,counts));}
});
test('Revisão rejeita matriz incompleta ou duplicada, não altera catálogo original',()=>{
 for(const change of [r=>r.itens.pop(),r=>r.itens.push({...r.itens[0]}),r=>r.itens[0].item='Alterado',r=>r.categorias_cadastraveis.pop()]){
  const {cat,rev}=fixture();const old=structuredClone(cat);change(rev);assert.throws(()=>prepararDecisoes(rev,cat,hashes,counts));assert.deepEqual(cat,old);
 }
});
