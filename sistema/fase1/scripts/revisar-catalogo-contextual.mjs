// Conversão explícita do pacote privado de revisão ENART 2026 em catálogo candidato.
// Não comprova competência/assinatura do responsável nem habilita produção.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {CATEGORIAS} from '../src/calculo.js';
import {validarFichaContextual} from '../src/painel-contextual.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const ok=(v,m)=>{if(!v)throw Error(m);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const txt=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=500;
const ident=(x)=>JSON.stringify([x.danca,x.quesito,x.indice]);
const EXPECTED={dancas:28,correcao:222,harmonia:384,interpretacao:252};

function indexar(revisao,catalogo,esperado){
 ok(obj(revisao)&&revisao.estado==='proposta_privada_nao_homologada'&&Array.isArray(revisao.itens)&&obj(catalogo),'Pacote de origem inválido');
 ok(JSON.stringify(revisao.categorias_cadastraveis)===JSON.stringify(CATEGORIAS),'Categorias de origem divergentes');
 ok(Object.keys(catalogo).length===esperado.dancas,'Quantidade de danças divergente');
 const entries=new Map(),cont={correcao:0,harmonia:0,interpretacao:0};
 for(const [danca,f] of Object.entries(catalogo)){
  ok(obj(f)&&Array.isArray(f.interpretacao)&&f.interpretacao.length===9,'Interpretação de origem inválida');
  cont.interpretacao+=f.interpretacao.length;
  for(const quesito of ['correcao','harmonia']){
   ok(Array.isArray(f[quesito])&&f[quesito].length>0,'Quesito de origem inválido');
   for(const [indice,c] of f[quesito].entries()){
    ok(txt(c.item),'Critério de origem inválido');cont[quesito]++;
    entries.set(ident({danca,quesito,indice}),c);
   }
  }
 }
 for(const k of Object.keys(cont))ok(cont[k]===esperado[k],'Quantidade divergente: '+k);
 const rows=new Map();
 for(const r of revisao.itens){
  const k=ident(r),c=entries.get(k);
  ok(c&&c.item===r.item&&!rows.has(k)&&obj(r.proposta)&&txt(r.fonte),'Critério ausente, duplicado ou divergente');
  rows.set(k,r);
 }
 ok(rows.size===entries.size,'Matriz incompleta');
 return rows;
}
export function prepararDecisoes(revisao,catalogo,hashes,esperado=EXPECTED){
 const rows=indexar(revisao,catalogo,esperado);
 return {estado:'aguardando_decisoes',revisao_sha256:hashes.revisao,catalogo_sha256:hashes.catalogo,responsavel:null,referencia_aprovacao:null,itens:[...rows.values()].map(r=>({
  danca:r.danca,quesito:r.quesito,indice:r.indice,item:r.item,
  decisao:null,tratamento:null,fonte_decisao:null,justificativa:null,
  ...(r.quesito==='correcao'?{pesos:null}:{pesosPorCategoria:null,quem:null,quebraTotal:null})
 }))};
}
export function conferirDecisoes(revisao,catalogo,decisoes,hashes,esperado=EXPECTED){
 const rows=indexar(revisao,catalogo,esperado);
 ok(obj(decisoes)&&decisoes.estado==='decisoes_registradas'&&decisoes.revisao_sha256===hashes.revisao&&decisoes.catalogo_sha256===hashes.catalogo,'Decisões não vinculadas aos arquivos exatos de origem');
 ok(txt(decisoes.responsavel)&&txt(decisoes.referencia_aprovacao)&&Array.isArray(decisoes.itens),'Responsável e referência de aprovação obrigatórios');
 const seen=new Set(),result=Object.fromEntries(Object.entries(catalogo).map(([n,f])=>[n,{correcao:[],harmonia:[],interpretacao:[...f.interpretacao]}]));
 for(const d of decisoes.itens){
  const k=ident(d),r=rows.get(k);
  ok(r&&!seen.has(k)&&r.item===d.item,'Decisão duplicada, desconhecida ou divergente');
  seen.add(k);
  ok(d.decisao==='aprovada'&&['desconto','sem_desconto'].includes(d.tratamento)&&txt(d.fonte_decisao)&&txt(d.justificativa),'Decisão, tratamento, fonte e justificativa obrigatórios: '+k);
  const base={item:r.item,tratamento:d.tratamento,fonte:d.fonte_decisao,justificativa:d.justificativa};
  result[d.danca][d.quesito][d.indice]=d.quesito==='correcao'?{...base,pesos:d.pesos}:{...base,pesosPorCategoria:d.pesosPorCategoria,quem:d.quem,quebraTotal:d.quebraTotal};
 }
 ok(seen.size===rows.size,'Decisões incompletas');
 for(const [n,f] of Object.entries(result))result[n]=validarFichaContextual(f);
 return result;
}
function main(){
 const [acao,r,c,arg,dest]=process.argv.slice(2);
 ok(['preparar','conferir'].includes(acao)&&r&&c&&arg&&(acao==='preparar'?dest===undefined:dest!==undefined),'Uso: preparar REVISAO CATALOGO DIRETORIO_NOVO | conferir REVISAO CATALOGO DECISOES DIRETORIO_NOVO');
 const rb=readFileSync(r),cb=readFileSync(c),revisao=JSON.parse(rb),catalogo=JSON.parse(cb);
 const hashes={revisao:hash(rb),catalogo:hash(cb)};
 const save=(dir,name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
 if(acao==='preparar'){
  const d=prepararDecisoes(revisao,catalogo,hashes);mkdirSync(arg,{mode:0o700});
  save(arg,'decisoes.json',d);console.log('Matriz privada: '+d.itens.length+' decisões pendentes; nenhuma decisão inferida.');
 }else{
  const db=readFileSync(arg),decisoes=JSON.parse(db);
  const cat=conferirDecisoes(revisao,catalogo,decisoes,hashes);
  mkdirSync(dest,{mode:0o700});save(dest,'catalogo-candidato-validado.json',cat);
  const out=readFileSync(join(dest,'catalogo-candidato-validado.json'));
  save(dest,'manifesto-revisao.json',{estado:'validacao_estrutural_declaracoes_registradas_nao_autoriza_producao',...hashes,decisoes_sha256:hash(db),catalogo_resultante_sha256:hash(out),responsavel:decisoes.responsavel,referencia_aprovacao:decisoes.referencia_aprovacao,criterios:decisoes.itens.length});
  console.log('Candidato validado estruturalmente; homologação documental e operacional permanece necessária.');
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{main();}catch(e){console.error('Revisão recusada: '+e.message);process.exitCode=1;}
}
