// Painel contextual explicitamente revisado; nenhum peso é inferido a partir de faixas.
// Mantém o modelo anterior para regulamentos históricos. Ainda exclusivamente demonstração.
import {CATEGORIAS} from './calculo.js';
export const PAINEL_CONTEXTUAL='enart-2026-contextual-v1';
const categorias=Object.freeze([...CATEGORIAS]);
const padrao=['mirim','juvenil','adulta','veterana'];
const pessoas=['peao','prenda','par','grupo','nao_aplicavel'];
const fail=m=>{throw Object.assign(Error(m),{status:409,code:'W9_PAINEL_CONTEXTUAL'});};
const require=(ok,m)=>{if(!ok)fail(m);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const texto=(x,max=2000)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const mil=(x,max)=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=max&&Math.abs(x*1000-Math.round(x*1000))<1e-8;
const norm=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const outros=s=>/^outros(?:\b|:)/.test(norm(s));
const keys=(x,list)=>obj(x)&&Object.keys(x).length===list.length&&list.every(k=>Object.hasOwn(x,k));
export const painelContextual=config=>config?.harmonia ? .origemPainel===PAINEL_CONTEXTUAL;

export function faixaHarmonia2026(item,categoria){
 require(categorias.includes(categoria),'Categoria sem regra contextual revisada');
 const s=norm(item),a=padrao.includes(categoria);
 // Painel de Harmonia 2026, páginas 36, 38, 40, 41. A p.39 generaliza
 // erro de par; para este candidato prevalece o limite específico da p.38.
 if(/^erro individual\b/.test(s))return {min:a ? .02:.01,max:.05};
 if(/^erro de par(?:es)?\b/.test(s))return {min:a ? .03:.02,max:.08};
 if(/^erro de terno(?:s)?\b/.test(s))return {min:a ? .03:.02,max:.1};
 if(/^perda de acessorio/.test(s))return {min:.005,max:.03};
 return null;
}
function evidencia(x){
 require(obj(x)&&texto(x.item,500)&&texto(x.fonte,500)&&texto(x.justificativa),'Critério exige fonte e decisão explícita');
 require(['desconto','sem_desconto'].includes(x.tratamento),'Critério pendente: tratamento explícito obrigatório');
}
function pesos(x,lista,max,faixa=null){
 require(Array.isArray(lista)&&new Set(lista).size===lista.length&&lista.every(v=>mil(v,max)),'Lista de pesos inválida');
 if(x.tratamento==='sem_desconto'){
  require(outros(x.item)&&lista.length===0,'Somente Outros pode ter decisão explícita sem desconto');
 }else{
  require(lista.length>0,'Critério sem peso revisado');
  if(faixa)require(lista.every(v=>v>=faixa.min&&v<=faixa.max),'Peso incompatível com a categoria e painel');
 }
 return [...lista].sort((a,b)=>a-b);
}
function correcao(x){
 evidencia(x);
 return {item:x.item,pesos:pesos(x,x.pesos,3),tratamento:x.tratamento,fonte:x.fonte,justificativa:x.justificativa};
}
function harmonia(x){
 evidencia(x);
 require(keys(x.pesosPorCategoria,categorias),'Painel contextual deve conter todas as categorias cadastráveis, sem fallback');
 require(Array.isArray(x.quem)&&x.quem.length>0&&new Set(x.quem).size===x.quem.length&&x.quem.every(v=>pessoas.includes(v))&&typeof x.quebraTotal==='boolean','Identificação e quebra total explícitas');
 const s=norm(x.item),total=s==='quebra total';
 require(x.quebraTotal===total,'Quebra total incompatível com o critério');
 if(/^erro individual\b.*peao/.test(s))require(x.quem.length===1&&x.quem[0]==='peao','Erro individual do peão exige identificação correspondente');
 if(/^erro individual\b.*prenda/.test(s))require(x.quem.length===1&&x.quem[0]==='prenda','Erro individual da prenda exige identificação correspondente');
 if(/^erro de par(?:es)?\b/.test(s))require(x.quem.length===1&&x.quem[0]==='par','Erro de par exige identificação correspondente');
 if(/^erro de terno(?:s)?\b/.test(s)||total)require(x.quem.length===1&&x.quem[0]==='grupo','Erro de grupo exige identificação correspondente');
 const mapa=Object.fromEntries(categorias.map(c=>{
  const lista=pesos(x,x.pesosPorCategoria[c],2,faixaHarmonia2026(x.item,c));
  require(total?(lista.length===1&&lista[0]===2):lista.every(v=>v<=.3),'Peso de quebra total ou desconto ordinário incompatível');
  return [c,lista];
 }));
 return {item:x.item,pesosPorCategoria:mapa,quem:[...x.quem],quebraTotal:x.quebraTotal,tratamento:x.tratamento,fonte:x.fonte,justificativa:x.justificativa};
}
export function validarFichaContextual(ficha){
 require(obj(ficha)&&Array.isArray(ficha.correcao)&&ficha.correcao.length>0&&ficha.correcao.length<=100&&Array.isArray(ficha.harmonia)&&ficha.harmonia.length>0&&ficha.harmonia.length<=100&&Array.isArray(ficha.interpretacao)&&ficha.interpretacao.length===9&&ficha.interpretacao.every(x=>texto(x,500)),'Ficha contextual incompleta');
 return {correcao:ficha.correcao.map(correcao),harmonia:ficha.harmonia.map(harmonia),interpretacao:[...ficha.interpretacao]};
}
export function fichaPorCategoria(ficha,config,categoria){
 if(!painelContextual(config))return ficha;
 require(categorias.includes(categoria),'Categoria sem regra contextual revisada');
 const revisada=validarFichaContextual(ficha);
 return {...revisada,harmonia:revisada.harmonia.map(({pesosPorCategoria,...item})=>({...item,pesos:pesosPorCategoria[categoria]}))};
}
