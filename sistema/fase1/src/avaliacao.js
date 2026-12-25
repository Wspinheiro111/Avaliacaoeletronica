import { complementaresDemo, COMPLEMENTARES, avaliarComplementar } from './quesitos-complementares.js';
import { correcao, harmonia, interpretacao } from './calculo.js';
import { limiteValorizacao } from '../public/valorizacao-harmonia.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const text=v=>typeof v==='string'&&v.length<=4000;
const numeric=(v,min,max,step)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&Math.abs(v/step-Math.round(v/step))<1e-8;
const quemDefault=['peao','prenda','par','grupo','nao_aplicavel'];
// As faixas abaixo são dados do catálogo de demonstração, não uma nova fórmula.
export function normalizarHarmonia(items){
 if(!Array.isArray(items)||!items.length)throw Error('Harmonia ausente');
 const regras=[[/^Erro de Par\b/i,.02,.08,['par']],[/^Erro de terno\b/i,0,.1,['grupo']],[/^Erro individual.*Peão/i,.01,.05,['peao']],[/^Erro individual.*Prenda/i,.01,.05,['prenda']],[/^Perda de acessório/i,.005,.03,quemDefault],[/^Quebra Parcial/i,0,.3,quemDefault],[/^Quebra Total$/i,2,2,['grupo']]];
 return items.map(x=>{if(typeof x?.item!=='string'||!Array.isArray(x.pesos)||x.pesos.some(v=>!numeric(v,.005,2,.001)))throw Error('Item de Harmonia inválido');const r=regras.find(y=>y[0].test(x.item));return {...x,pesos:[...new Set(x.pesos)].filter(v=>r?v>=r[1]&&v<=r[2]:v<=.3),quem:r?r[3]:quemDefault,quebraTotal:!!r&&r[1]===2};});
}
export const regrasDemo={motor:'enart-legado',estado:'rascunho',...complementaresDemo,correcao:{parecerObrigatorio:true,descritivoObrigatorio:true,agregacao:'soma',maximo:3},harmonia:{parecerObrigatorio:true,descritivoObrigatorio:true,agregacao:'soma',maximo:2,bonusMax:.03,passoBonus:.001},interpretacao:{parecerObrigatorio:true,descritivoObrigatorio:true,agregacao:'soma',maximo:4,passoNota:.001,tradicionalidadeMax:1,passoTradicionalidade:.001}};
export function avaliarPesos(quesito,ficha,dados,regra,enviar=false,reconfirmacao=false){
 const cfg=regra[quesito],max=quesito==='correcao'?3:2;
 if(regra.motor!=='enart-legado'||cfg?.maximo!==max||cfg?.parecerObrigatorio!==true||cfg?.descritivoObrigatorio!==true||(quesito==='harmonia'&&(cfg.bonusMax!==.03||cfg.passoBonus!==.001)))fail(409,'Configuração ainda não suportada pelo motor');
 if(!Array.isArray(ficha[quesito])||!dados||!Array.isArray(dados.itens)||dados.itens.length!==ficha[quesito].length||!text(dados.parecer))fail(400,'Ficha ou parecer inválido');
 const itens=dados.itens.map((x,i)=>{
  const item=ficha[quesito][i];
  if(!Array.isArray(item?.pesos)||Object.hasOwn(item,'pesosPorCategoria'))fail(409,'Painel de pesos ainda não resolvido para a categoria');
  if(!x||!text(x.descritivo)||!['zero','desconto','pendente'].includes(x.estado)||!Array.isArray(x.ocorrencias)||x.ocorrencias.length>100)fail(400,'Item inválido');
  if(x.estado!=='desconto'&&x.ocorrencias.length)fail(400,'Desconto incompatível com estado');
  if(x.estado==='desconto'&&!x.ocorrencias.length)fail(400,'Informe desconto');
  if(enviar&&x.estado==='pendente')fail(400,'Todos os itens precisam ser avaliados');
  if(enviar&&x.estado==='desconto'&&!x.descritivo.trim())fail(400,'Descritivo obrigatório no desconto');
  if(item.quebraTotal&&x.ocorrencias.length>1)fail(400,'Quebra total admite um registro');
  const ocorrencias=x.ocorrencias.map(o=>{if(!o||!item.pesos.includes(o.valor)||!(item.quem||quemDefault).includes(o.quem))fail(400,'Peso ou identificação fora da configuração');return {valor:o.valor,quem:o.quem};});
  return {estado:x.estado,ocorrencias,descritivo:x.descritivo.trim()};
 });
 if(enviar&&!dados.parecer.trim())fail(400,'Parecer obrigatório');
 const descontos=itens.flatMap(x=>x.ocorrencias.map(o=>o.valor));const base={itens,parecer:dados.parecer.trim()};
 if(quesito==='correcao')return {dados:base,nota:correcao(descontos)};
 if(!numeric(dados.valorizacao,0,cfg.bonusMax,cfg.passoBonus)||!text(dados.justificativaValorizacao))fail(400,'Valorização inválida');
 // A reconfirmação repete uma ficha já assinada, sem mudar valor: não passa por uma regra que não existia quando ela foi assinada.
 const limite=reconfirmacao?null:limiteValorizacao(ficha.harmonia,itens);
 if(limite&&Math.round(dados.valorizacao*1000)>Math.round(limite.maximo*1000))fail(400,limite.motivo+' Reduza a valorização ou reveja o desconto.');
 if(enviar&&dados.valorizacao>0&&!dados.justificativaValorizacao.trim())fail(400,'Justifique a valorização');
 const quebraTotal=itens.some((x,i)=>ficha.harmonia[i].quebraTotal&&x.estado==='desconto');
 return {dados:{...base,valorizacao:dados.valorizacao,justificativaValorizacao:dados.justificativaValorizacao.trim()},nota:harmonia(descontos,dados.valorizacao,quebraTotal)};
}
export function avaliarInterpretacao(ficha,dados,regra,modo,enviar=false){
 const cfg=regra.interpretacao;
 if(regra.motor!=='enart-legado'||cfg?.maximo!==4||cfg?.parecerObrigatorio!==true||cfg?.descritivoObrigatorio!==true||cfg.passoNota!==.001||cfg.tradicionalidadeMax!==1||cfg.passoTradicionalidade!==.001||!['truncar','arredondar'].includes(modo))fail(409,'Configuração ainda não suportada pelo motor');
 if(!Array.isArray(ficha.interpretacao)||ficha.interpretacao.length!==9||!dados||!Array.isArray(dados.itens)||dados.itens.length!==9||!text(dados.parecer)||!numeric(dados.tradicionalidade,0,cfg.tradicionalidadeMax,cfg.passoTradicionalidade)||!text(dados.descritivoTradicionalidade))fail(400,'Ficha de Interpretação inválida');
 const itens=dados.itens.map(x=>{if(!x||!text(x.descritivo)||!(x.valor===null||numeric(x.valor,0,cfg.maximo,cfg.passoNota)))fail(400,'Nota de item inválida');if(enviar&&x.valor===null)fail(400,'Todos os itens precisam ser avaliados');return {valor:x.valor,descritivo:x.descritivo.trim()};});
 if(enviar&&!dados.parecer.trim())fail(400,'Parecer obrigatório');
 if(enviar&&dados.tradicionalidade>0&&!dados.descritivoTradicionalidade.trim())fail(400,'Descritivo de tradicionalidade obrigatório');
 const completa=itens.every(x=>x.valor!==null);const a=itens.slice(0,3).map(x=>x.valor),b=itens.slice(3).map(x=>x.valor);
 const nota=completa?interpretacao(a,b,dados.tradicionalidade,modo):null;
 if(enviar&&nota===4&&!itens.every(x=>x.descritivo))fail(400,'Nota máxima exige justificativa por item');
 return {dados:{itens,parecer:dados.parecer.trim(),tradicionalidade:dados.tradicionalidade,descritivoTradicionalidade:dados.descritivoTradicionalidade.trim()},nota};
}
export function avaliar(quesito,ficha,dados,regra,modo,enviar=false,reconfirmacao=false){if(COMPLEMENTARES.includes(quesito))return avaliarComplementar(quesito,dados,regra,modo,enviar);if(quesito==='interpretacao')return avaliarInterpretacao(ficha,dados,regra,modo,enviar);if(['correcao','harmonia'].includes(quesito))return avaliarPesos(quesito,ficha,dados,regra,enviar,reconfirmacao);fail(409,'Quesito não suportado');}
