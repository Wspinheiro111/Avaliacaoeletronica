// Revisão explícita do catálogo privado. Sem homologação automática, sem mudar fórmulas.
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {sha256} from './seguranca-registros.js';
import {normalizarHarmonia} from './avaliacao.js';
const fail=m=>{throw Error(m);};
const str=(s,max=500)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max;
const pessoas=['peao','prenda','par','grupo','nao_aplicavel'];
const isPeso=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=2&&Math.abs(v*1000-Math.round(v*1000))<1e-8;
export function planoRevisao(raw){
 const cat=JSON.parse(raw);if(!cat||Array.isArray(cat)||typeof cat!=='object'||!Object.keys(cat).length)fail('Catálogo inválido');
 const itens=[];
 for(const [danca,f] of Object.entries(cat)){
  const demo=normalizarHarmonia(f.harmonia);
  for(const [i,x] of demo.entries()){
   const origem=f.harmonia[i];const id=sha256(JSON.stringify([danca,i,origem]));
   const avisos=[];if(JSON.stringify(origem.pesos)!==JSON.stringify(x.pesos))avisos.push('pesos_divergentes');
   if(!origem.pesos.length)avisos.push('sem_pesos_no_extrato');
   if(/^erro de terno/i.test(x.item))avisos.push('depende_categoria');
   if(/^erro individual|^erro de par/i.test(x.item))avisos.push('gravidade_e_contexto');
   itens.push({id,danca,indice:i,item:origem.item,pesos_origem:origem.pesos,pesos_demo:x.pesos,avisos,decisao:null});
  }
 }
 return {esquema:1,estado:'pendente_revisao',sha256_origem:sha256(raw),itens};
}
// Todas as linhas, inclusive aquelas sem diferença, exigem revisão explícita.
// A autoria informada é declaração do operador, NÃO assinatura ou aprovação oficial.
export function aplicarRevisao(raw,review){
 const base=planoRevisao(raw);
 if(review?.esquema!==1||review.estado!=='revisado_para_demo'||review.sha256_origem!==base.sha256_origem||!Array.isArray(review.itens)||review.itens.length!==base.itens.length||!str(review.revisor))fail('Revisão incompleta ou origem divergente');
 const byId=new Map(review.itens.map(x=>[x.id,x]));if(byId.size!==base.itens.length)fail('Itens duplicados');
 const cat=JSON.parse(raw);const registros=[];
 for(const x of base.itens){
  const r=byId.get(x.id),d=r?.decisao;
  if(!r||r.danca!==x.danca||r.indice!==x.indice||r.item!==x.item||!d||!str(d.fonte)||!str(d.justificativa,2000)||!Array.isArray(d.pesos)||!d.pesos.length||new Set(d.pesos).size!==d.pesos.length||!d.pesos.every(isPeso)||!Array.isArray(d.quem)||!d.quem.length||new Set(d.quem).size!==d.quem.length||!d.quem.every(v=>pessoas.includes(v))||typeof d.quebraTotal!=='boolean'||(d.quebraTotal&&(d.pesos.length!==1||d.pesos[0]!==2)))fail('Decisão inválida ou ausente: '+x.danca+' / '+x.indice);
  cat[x.danca].harmonia[x.indice]={item:x.item,pesos:[...d.pesos],quem:[...d.quem],quebraTotal:d.quebraTotal};
  registros.push({id:x.id,decisao:structuredClone(d)});
 }
 return {estado:'demonstracao',sha256_origem:base.sha256_origem,sha256_catalogo:sha256(JSON.stringify(cat)),revisor:review.revisor,registros,catalogo:cat};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
 const [acao,origem,revisao,destino]=process.argv.slice(2);const raw=readFileSync(origem,'utf8');
 if(acao==='planejar'&&revisao&&!destino)writeFileSync(revisao,JSON.stringify(planoRevisao(raw),null,2),{flag:'wx',mode:0o600});
 else if(acao==='aplicar'&&revisao&&destino)writeFileSync(destino,JSON.stringify(aplicarRevisao(raw,JSON.parse(readFileSync(revisao,'utf8'))),null,2),{flag:'wx',mode:0o600});
 else fail('Uso: planejar CATALOGO PLANO | aplicar CATALOGO REVISAO SAIDA');
 }catch(e){console.error(e.message);process.exitCode=1;}}
