import { rejeitarRodapeCorrecao } from './validar-catalogo.js';
// Provisionamento local de eventos de demonstração, por operador com acesso ao banco.
import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { openConfiguredDb, transaction, id, passwordHash, audit } from './fase1-db.js';
import { avaliar, normalizarHarmonia } from './avaliacao.js';
import {PAINEL_CONTEXTUAL,painelContextual,validarFichaContextual,fichaPorCategoria} from './painel-contextual.js';
import {CATEGORIAS} from './calculo.js';
const Q=['correcao','harmonia','interpretacao','musica','entrada','saida','indumentaria'];
const str=(v,max=120)=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v);
const slug=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(v);
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
const get=(db,s,...a)=>db.prepare(s).get(...a);
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const canonical=v=>JSON.stringify(stable(v));
const validUF=v=>typeof v==='string'&&/^[A-Z]{2}$/.test(v);
const zero={estado:'zero',ocorrencias:[],descritivo:''};
const pessoas=['peao','prenda','par','grupo','nao_aplicavel'];
function harmoniaConfigurada(items){
 ensure(Array.isArray(items)&&items.length>0&&items.length<=100,'Harmonia configurada ausente');
 return items.map(x=>{
  ensure(str(x?.item,500)&&Array.isArray(x.pesos)&&x.pesos.length>0&&new Set(x.pesos).size===x.pesos.length&&x.pesos.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=2&&Math.abs(v*1000-Math.round(v*1000))<1e-8),'Pesos explícitos de Harmonia inválidos');
  ensure(Array.isArray(x.quem)&&x.quem.length>0&&new Set(x.quem).size===x.quem.length&&x.quem.every(v=>pessoas.includes(v))&&typeof x.quebraTotal==='boolean','Identificação e quebra total devem ser explícitas');
  ensure(!x.quebraTotal||(x.pesos.length===1&&x.pesos[0]===2),'Quebra total incompatível com o motor existente');
  return {item:x.item,pesos:[...x.pesos],quem:[...x.quem],quebraTotal:x.quebraTotal};
 });
}
function validarPainel(config,catalog,modo){
 ensure(config?.motor==='enart-legado'&&config.estado==='rascunho','Somente regulamento demonstrativo suportado');
 ensure(config.harmonia?.origemPainel===undefined||['normalizacao-demo','configurado',PAINEL_CONTEXTUAL].includes(config.harmonia.origemPainel),'Origem do painel de Harmonia inválida');
 const explicito=config.harmonia?.origemPainel==='configurado',contextual=painelContextual(config);
 ensure(['correcao','harmonia','interpretacao'].every(q=>config[q]?.agregacao==='soma'),'Agregação por média ainda não suportada na apuração');
 ensure(catalog&&typeof catalog==='object'&&!Array.isArray(catalog)&&Object.keys(catalog).length>=3&&Object.keys(catalog).length<=100,'Catálogo exige de 3 a 100 danças distintas');
 const clean=[];const avisos=[];
 for(const [nome,f] of Object.entries(catalog)){
  rejeitarRodapeCorrecao(f?.correcao,nome);
  ensure(str(nome)&&f&&Array.isArray(f.correcao)&&f.correcao.length>0&&f.correcao.length<=100&&f.correcao.every(x=>str(x?.item,500)&&Array.isArray(x.pesos)&&x.pesos.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=3&&Math.abs(v*1000-Math.round(v*1000))<1e-8)),`Correção inválida: ${nome}`);
  ensure(Array.isArray(f.interpretacao)&&f.interpretacao.length===9&&f.interpretacao.every(x=>str(x,500)),`Interpretação inválida: ${nome}`);
  if(contextual){
   const ficha=validarFichaContextual(f);
   for(const categoria of CATEGORIAS){
    const efetiva=fichaPorCategoria(ficha,config,categoria);
    for(const q of ['correcao','harmonia'])avaliar(q,efetiva,{itens:efetiva[q].map(()=>zero),parecer:'Teste de configuração contextual',valorizacao:0,justificativaValorizacao:''},config,modo,true);
   }
   avaliar('interpretacao',ficha,{itens:ficha.interpretacao.map(()=>({valor:3,descritivo:''})),parecer:'Teste de configuração',tradicionalidade:0,descritivoTradicionalidade:''},config,modo,true);
   clean.push({nome,ficha});continue;
  }
  ensure(!f.harmonia?.some(x=>Object.hasOwn(x,'pesosPorCategoria')),'Pesos contextuais exigem versão de painel contextual');
  const harmonia=explicito?harmoniaConfigurada(f.harmonia):normalizarHarmonia(f.harmonia);ensure(harmonia.length<=100&&harmonia.every(x=>str(x.item,500)),`Harmonia inválida: ${nome}`);
  for(let i=0;!explicito&&i<harmonia.length;i++)if(canonical(f.harmonia[i].pesos)!==canonical(harmonia[i].pesos))avisos.push(`${nome} — ${harmonia[i].item}: pesos filtrados pela normalização demonstrativa existente`);
  const ficha={correcao:f.correcao.map(x=>({item:x.item,pesos:[...new Set(x.pesos)]})),harmonia,interpretacao:[...f.interpretacao]};
  for(const q of ['correcao','harmonia'])avaliar(q,ficha,{itens:ficha[q].map(()=>zero),parecer:'Teste de configuração',valorizacao:0,justificativaValorizacao:''},config,modo,true);
  avaliar('interpretacao',ficha,{itens:ficha.interpretacao.map(()=>({valor:3,descritivo:''})),parecer:'Teste de configuração',tradicionalidade:0,descritivoTradicionalidade:''},config,modo,true);
  clean.push({nome,ficha});
 }
 for(const q of ['musica','entrada','saida','indumentaria']){
  ensure(Array.isArray(config[q]?.itens),`Configuração ausente: ${q}`);
  const itens=config[q].itens.map(()=>q==='musica'?zero:{valor:0,descritivo:''});
  avaliar(q,{}, {itens,parecer:'Teste de configuração',estadoFiscalizacao:'zero',fiscalizacao:[]},config,modo,true);
 }
 return {clean,avisos};
}
export function provisionarEvento(db,b,catalog){
 const o=b?.organizacao,r=b?.regulamento,e=b?.evento,users=b?.usuarios;
 ensure(slug(o?.id)&&str(o.nome)&&validUF(o.estado),'Organização inválida');
 ensure(str(r?.versao)&&r.config,'Regulamento inválido');
 ensure(slug(e?.id)&&['nome','promotora','cidade','regiao'].every(k=>str(e[k]))&&validUF(e.estado)&&['truncar','arredondar'].includes(e.arredondamento??'truncar'),'Evento inválido');
 ensure(Array.isArray(users)&&users.length>=1&&users.length<=150&&users.every(u=>slug(u?.login)&&str(u.nome)&&((u.perfil==='coordenador'&&u.quesito==null)||(['avaliador','revisor'].includes(u.perfil)&&Q.includes(u.quesito))))&&users.some(u=>u.perfil==='coordenador')&&new Set(users.map(u=>u.login)).size===users.length,'Contas inválidas ou sem coordenação');
 const modo=e.arredondamento??'truncar';const {clean,avisos}=validarPainel(r.config,catalog,modo);
 ensure(!avisos.length||r.aceitarNormalizacaoDemo===true,`Normalização demonstrativa alteraria ${avisos.length} listas de pesos; revise o catálogo e autorize explicitamente aceitarNormalizacaoDemo para testes.`);
 return transaction(db,()=>{
  ensure(!get(db,'SELECT id FROM evento WHERE id=?',e.id),'Evento já existe; não será sobrescrito');
  const oldOrg=get(db,'SELECT * FROM org WHERE id=?',o.id);
  if(oldOrg)ensure(oldOrg.nome===o.nome&&oldOrg.estado===o.estado,'Organização existente tem identificação diferente');else db.prepare('INSERT INTO org VALUES(?,?,?)').run(o.id,o.nome,o.estado);
  const oldReg=get(db,'SELECT * FROM regulamento WHERE org_id=? AND versao=?',o.id,r.versao);const rid=oldReg?.id??id();
  if(oldReg){
   ensure(canonical(JSON.parse(oldReg.config))===canonical(r.config),'Versão de regulamento existente tem configuração diferente');
   const expected=Object.fromEntries(clean.map(x=>[x.nome,x.ficha]));const actual=Object.fromEntries(db.prepare('SELECT nome,itens FROM danca WHERE regulamento_id=?').all(rid).map(x=>[x.nome,JSON.parse(x.itens)]));
   ensure(canonical(expected)===canonical(actual),'Versão de regulamento existente tem catálogo diferente');
  }else{db.prepare('INSERT INTO regulamento VALUES(?,?,?,?)').run(rid,o.id,r.versao,JSON.stringify(r.config));const add=db.prepare('INSERT INTO danca VALUES(?,?,?,?)');for(const x of clean)add.run(id(),rid,x.nome,JSON.stringify(x.ficha));}
  db.prepare('INSERT INTO evento VALUES(?,?,?,?,?,?,?,?,?)').run(e.id,o.id,rid,e.nome,e.promotora,e.cidade,e.regiao,e.estado,modo);
  const pins=new Set(),credenciais=[];let coord;
  for(const u of users){let pin;do{pin=String(randomInt(100000,1000000));}while(pins.has(pin));pins.add(pin);const uid=id();db.prepare('INSERT INTO usuario VALUES(?,?,?,?,?,?,?)').run(uid,e.id,u.nome,u.login,passwordHash(pin),u.perfil,u.quesito??null);credenciais.push({login:u.login,pin,perfil:u.perfil,quesito:u.quesito??null});if(!coord&&u.perfil==='coordenador')coord={id:uid,evento_id:e.id};}
  audit(db,coord,'provisionar_demo',e.id,null,{origem:'operador_local',org_id:o.id,regulamento_id:rid,versao:r.versao,contas:users.length,dancas:clean.length,avisos});
  return {estado:'demonstracao',evento_id:e.id,regulamento_id:rid,dancas:clean.length,avisos,credenciais};
 });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let db;try{ensure(process.argv.length===4,'Uso: node src/provisionar.js configuracao.json catalogo.json');const b=JSON.parse(readFileSync(process.argv[2],'utf8')),cat=JSON.parse(readFileSync(process.argv[3],'utf8'));db=openConfiguredDb(process.env,{administrativo:true});const r=provisionarEvento(db,b,cat);console.log(JSON.stringify(r,null,2));console.error('Credenciais exibidas uma vez; mantenha-as privadas. Evento exclusivamente demonstrativo.');}catch(e){console.error(e.message);process.exitCode=1;}finally{db?.close();}
}
