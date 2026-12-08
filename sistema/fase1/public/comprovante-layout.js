// Apresentação somente de dados autenticados; não calcula nem altera pontuação.
const fmt=v=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(3).replace('.',','):'—';
const texto=v=>typeof v==='string'&&v.trim()?v:'—';
const estados={zero:'Z — Zero erro',desconto:'Desconto',pendente:'Pendente'};
const pessoas={peao:'Peão',prenda:'Prenda',par:'Par',grupo:'Grupo',nao_aplicavel:'Não se aplica'};
export function linhasComprovante(snapshot){const {cabecalho:h,ficha,dados:d}=snapshot;if(!Array.isArray(ficha)||!Array.isArray(d?.itens)||ficha.length!==d.itens.length)throw Error('Formato de ficha não suportado');const q=h.quesito;if(!['correcao','harmonia','interpretacao','musica','entrada','saida','indumentaria'].includes(q))throw Error('Quesito não suportado');const rows=[];for(const [i,c] of ficha.entries()){const x=d.itens[i],label=(q==='interpretacao'?(i<3?'A · ':'B · '):q==='musica'?c.grupo+' · ':'')+(typeof c==='string'?c:c.item??c.nome);if(['correcao','harmonia','musica'].includes(q)){if(x.ocorrencias.length===0)rows.push([label,estados[x.estado]??'—','—',texto(x.descritivo)]);else for(const [j,o] of x.ocorrencias.entries()){const detail=q==='musica'?[`Instrumento: ${texto(o.instrumento)}`,`Parte: ${texto(o.parte)}`,`Compasso: ${texto(o.compasso)}`,texto(o.descritivo)].join(' | '):[pessoas[o.quem]??texto(o.quem),texto(x.descritivo)].join(' | ');rows.push([`${label}${x.ocorrencias.length>1?' · ocorrência '+(j+1):''}`,estados[x.estado]??'—',fmt(o.valor),detail]);}}else rows.push([label,'Nota',fmt(x.valor),texto(x.descritivo)]);}
if(q==='harmonia')rows.push(['Valorização harmônica','Bônus',fmt(d.valorizacao),texto(d.justificativaValorizacao)]);
if(q==='interpretacao')rows.push(['C · Tradicionalidade','Desconto',fmt(d.tradicionalidade),texto(d.descritivoTradicionalidade)]);
if(q==='indumentaria'){for(const [i,o] of d.fiscalizacao.entries())rows.push([`Fiscalização de pilcha · ocorrência ${i+1}`,'Desconto',fmt(o.valor),`Participante: ${texto(o.participante)} | ${texto(o.descritivo)}`]);rows.push(['IND separado da nota do concurso',estados[d.estadoFiscalizacao]??'—',fmt(d.descontoIND),'Não somar à nota do concurso']);}
return {rows,parecer:texto(d.parecer)};}

// Matriz de descontos inspirada nas planilhas originais: Z e quantidades por peso.
// Não deriva uma nova nota. A ficha e os lançamentos vêm do snapshot autenticado.
export function matrizDescontos(snapshot){
 const q=snapshot?.cabecalho?.quesito;
 if(!['correcao','harmonia'].includes(q))return null;
 const ficha=snapshot.ficha,itens=snapshot.dados?.itens;
 if(!Array.isArray(ficha)||!Array.isArray(itens)||ficha.length!==itens.length)throw Error('Ficha incompatível com matriz');
 const pesos=[...new Set(ficha.flatMap(c=>c.pesos))].sort((a,b)=>a-b);
 if(pesos.length>40)return null; // preserva o comprovante detalhado em painéis muito largos
 if(pesos.some(p=>typeof p!=='number'||!Number.isFinite(p)||p<=0))throw Error('Pesos incompatíveis com matriz');
 const rows=ficha.map((c,i)=>{
  const x=itens[i];if(!Array.isArray(c.pesos)||!Array.isArray(x.ocorrencias)||!['zero','desconto','pendente'].includes(x.estado))throw Error('Registro incompatível com matriz');
  if(x.ocorrencias.some(o=>!c.pesos.includes(o.valor)))throw Error('Ocorrência fora do painel autenticado');
  const counts=pesos.map(p=>c.pesos.includes(p)?String(x.ocorrencias.filter(o=>o.valor===p).length||''):'—');
  return [c.item,x.estado==='zero'?'Z':x.estado==='pendente'?'?':'',...counts];
 });
 return {headers:['Quesito','Z',...pesos.map(fmt)],rows};
}
