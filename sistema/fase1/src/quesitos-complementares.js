// Parâmetros de demonstração derivados dos protótipos 04, 05 e 06. Não são painel homologado.
import { musica, entrada } from './calculo.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const texto=(v,max=4000)=>typeof v==='string'&&v.length<=max;
const num=(v,min,max,passo=.001)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&Math.abs(v/passo-Math.round(v/passo))<1e-8;
const somaMil=v=>v.reduce((s,n)=>s+Math.round(n*1000),0)/1000;
const item=(grupo,nome)=>({grupo,nome,pesos:[.005,.01,.02,.03,.05]});
const coreo=['Comprometimento coreográfico','Interpretação artística','Espaço cênico','Conjunto harmônico'].map(nome=>({nome,max:10}));
export const complementaresDemo={
 musica:{maximo:1,estado:'rascunho',itens:[...['Melodias','Acordes e pausas','Acompanhamentos','Andamento e ritmo','Letra'].map(n=>item('CM',n)),...['Desencontros','Desafinações','Contrapontos e contracantos'].map(n=>item('HC',n)),...['Fidelidade estilística ao ciclo','Coerência musical','Conexão com o grupo de danças'].map(n=>item('EM',n))]},
 entrada:{maximo:10,estado:'rascunho',itens:coreo},saida:{maximo:10,estado:'rascunho',itens:structuredClone(coreo)},
 indumentaria:{maximo:10,estado:'rascunho',itens:[{nome:'Tradicionalidade',max:3},{nome:'Harmonia entre o par',max:2},{nome:'Harmonia individual e plástica',max:3},{nome:'Correção',max:2}],pesosFiscalizacao:[.05,.1,.2,.5,2],maxFiscalizacao:2}
};
export const COMPLEMENTARES=Object.keys(complementaresDemo);
export function avaliarComplementar(q,dados,regra,modo,enviar=false){
 if(!COMPLEMENTARES.includes(q))fail(409,'Quesito complementar não suportado');
 const cfg=regra?.[q];
 // Só o conjunto demonstrativo, explicitamente não homologado, pode ser executado aqui.
 if(regra?.motor!=='enart-legado'||cfg?.estado!=='rascunho'||!['truncar','arredondar'].includes(modo)||!Array.isArray(cfg.itens)||!cfg.itens.length||cfg.itens.length>100||cfg.itens.some(x=>!x||!texto(x.nome,200)||!x.nome.trim()))fail(409,'Configuração complementar não suportada');
 if(!dados||!Array.isArray(dados.itens)||dados.itens.length!==cfg.itens.length||!texto(dados.parecer))fail(400,'Ficha complementar inválida');
 if(enviar&&!dados.parecer.trim())fail(400,'Parecer obrigatório');
 if(q==='musica'){
  if(cfg.maximo!==1||cfg.itens.some(x=>!['CM','HC','EM'].includes(x.grupo)||!Array.isArray(x.pesos)||!x.pesos.length||x.pesos.some(v=>!num(v,.001,1)))||!['CM','HC','EM'].every(g=>cfg.itens.some(x=>x.grupo===g)))fail(409,'Painel musical inválido');
  const itens=dados.itens.map((x,i)=>{if(!x||!['pendente','zero','desconto'].includes(x.estado)||!Array.isArray(x.ocorrencias)||x.ocorrencias.length>100||(x.estado==='desconto')!==!!x.ocorrencias.length)fail(400,'Estado musical inválido');if(enviar&&x.estado==='pendente')fail(400,'Todos os itens precisam ser avaliados');return {estado:x.estado,ocorrencias:x.ocorrencias.map(o=>{if(!o||!cfg.itens[i].pesos.includes(o.valor)||!['instrumento','parte','compasso','descritivo'].every(k=>texto(o[k],k==='descritivo'?4000:200)))fail(400,'Ocorrência musical inválida');if(enviar&&!o.descritivo.trim())fail(400,'Descritivo obrigatório no desconto');return {valor:o.valor,instrumento:o.instrumento.trim(),parte:o.parte.trim(),compasso:o.compasso.trim(),descritivo:o.descritivo.trim()};})};});
  const grupos=['CM','HC','EM'].map(g=>itens.flatMap((x,i)=>cfg.itens[i].grupo===g?x.ocorrencias.map(o=>o.valor):[]));
  return {dados:{itens,parecer:dados.parecer.trim()},nota:itens.some(x=>x.estado==='pendente')?null:musica(...grupos)};
 }
 const maxima=q==='indumentaria'?[3,2,3,2]:[10,10,10,10];
 if(cfg.maximo!==10||cfg.itens.length!==4||cfg.itens.some((x,i)=>x.max!==maxima[i]))fail(409,'Critérios incompatíveis com o motor');
 const itens=dados.itens.map((x,i)=>{if(!x||!(x.valor===null||num(x.valor,0,cfg.itens[i].max))||!texto(x.descritivo))fail(400,'Nota de item inválida');if(enviar&&x.valor===null)fail(400,'Todos os itens precisam ser avaliados');return {valor:x.valor,descritivo:x.descritivo.trim()};});
 const completa=itens.every(x=>x.valor!==null),base={itens,parecer:dados.parecer.trim()};
 if(q!=='indumentaria')return {dados:base,nota:completa?entrada(itens.map(x=>x.valor),modo):null};
 if(cfg.maxFiscalizacao!==2||!Array.isArray(cfg.pesosFiscalizacao)||!cfg.pesosFiscalizacao.length||cfg.pesosFiscalizacao.some(v=>!num(v,.001,2)))fail(409,'Fiscalização não suportada');
 if(!['pendente','zero','desconto'].includes(dados.estadoFiscalizacao)||!Array.isArray(dados.fiscalizacao)||dados.fiscalizacao.length>100||(dados.estadoFiscalizacao==='desconto')!==!!dados.fiscalizacao.length)fail(400,'Fiscalização inválida');
 if(enviar&&dados.estadoFiscalizacao==='pendente')fail(400,'Fiscalização precisa ser avaliada');
 // O Regulamento ENART 2026 só dá o teto, "até 2 (dois) pontos da nota final" (art. 19, §1º), e conta em milésimos (§3º). Não há valor por falta
 // no regulamento, nas notas, no painel nem nas diretrizes da pilcha: quem avalia informa o desconto e descreve o motivo. A lista
 // pesosFiscalizacao veio do protótipo; segue na configuração, que já faz parte de regulamentos gravados, mas não limita o valor.
 const fiscalizacao=dados.fiscalizacao.map(o=>{if(!o||!texto(o.participante,200)||!texto(o.descritivo))fail(400,'Ocorrência de indumentária inválida');if(o.valor===null?enviar:!num(o.valor,.001,cfg.maxFiscalizacao))fail(400,'Informe o desconto de cada ocorrência da fiscalização: de 0,001 a 2,000, com até três casas decimais');if(enviar&&(!o.participante.trim()||!o.descritivo.trim()))fail(400,'Identificação e descritivo obrigatórios');return {valor:o.valor,participante:o.participante.trim(),descritivo:o.descritivo.trim()};});
 const total=somaMil(fiscalizacao.map(o=>o.valor));if(total>cfg.maxFiscalizacao)fail(400,'Fiscalização excede o limite; encaminhe à coordenação');
 // Soma ilustrada no protótipo 06; IND é um desconto separado, nunca subtraído da nota do concurso nesta ficha.
 // Rascunho com desconto ainda não informado (null) conta como fiscalização pendente.
 const pendente=dados.estadoFiscalizacao==='pendente'||fiscalizacao.some(o=>o.valor===null);
 return {dados:{...base,estadoFiscalizacao:dados.estadoFiscalizacao,fiscalizacao,descontoIND:pendente?null:total},nota:completa&&!pendente?somaMil(itens.map(x=>x.valor)):null};
}
