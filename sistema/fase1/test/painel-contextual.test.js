import test from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIAS} from '../src/calculo.js';
import {PAINEL_CONTEXTUAL,faixaHarmonia2026,validarFichaContextual,fichaPorCategoria} from '../src/painel-contextual.js';
import {avaliar,regrasDemo} from '../src/avaliacao.js';
import {openDb,transaction} from '../src/fase1-db.js';
import {provisionarEvento} from '../src/provisionar.js';
import {cadastrarGrupo,prepararApresentacao,dadosPreparacao} from '../src/preparacao.js';
import {createApp} from '../src/server.js';
const normal=c=>['mirim','juvenil','adulta','veterana'].includes(c);
const evidence={tratamento:'desconto',fonte:'Fixture sintética: decisão documentada',justificativa:'Valores sintéticos discretos para testar a validação'};
const other={item:'Outros',pesos:[],tratamento:'sem_desconto',fonte:'Fixture sintética: decisão explícita',justificativa:'Sem desconto somente nesta fixture'};
const ctx=()=>{const c=structuredClone(regrasDemo);c.harmonia.origemPainel=PAINEL_CONTEXTUAL;return c;};
const map=(a,b)=>Object.fromEntries(CATEGORIAS.map(c=>[c,normal(c)?[...a]:[...b]]));
const cat=()=>({
 correcao:[{item:'Figura',pesos:[.05,.1],...evidence},structuredClone(other)],
 harmonia:[
  {item:'Erro individual Peão',pesosPorCategoria:map([.02,.05],[.01,.05]),quem:['peao'],quebraTotal:false,...evidence},
  {item:'Erro de Par',pesosPorCategoria:map([.03,.08],[.02,.08]),quem:['par'],quebraTotal:false,...evidence},
  {item:'Erro de terno',pesosPorCategoria:map([.03,.1],[.02,.1]),quem:['grupo'],quebraTotal:false,...evidence},
  {item:'Perda de acessório',pesosPorCategoria:map([.005,.03],[.005,.03]),quem:['grupo'],quebraTotal:false,...evidence},
  {item:'Quebra Total',pesosPorCategoria:map([2],[2]),quem:['grupo'],quebraTotal:true,...evidence},
  {item:'Outros',pesosPorCategoria:map([],[]),quem:['grupo'],quebraTotal:false,tratamento:'sem_desconto',fonte:other.fonte,justificativa:other.justificativa}
 ],interpretacao:Array.from({length:9},(_,i)=>'Item '+(i+1))
});
const dados=(valor,idx=0,quem='peao')=>({itens:Array.from({length:6},(_,i)=>i===idx?{estado:'desconto',ocorrencias:[{valor,quem}],descritivo:'Exemplo sintético'}:{estado:'zero',ocorrencias:[],descritivo:''}),parecer:'Parecer sintético',valorizacao:0,justificativaValorizacao:''});
test('Limites documentais específicos por categoria: individual, par, terno, acessórios',()=>{
 for(const c of CATEGORIAS){
  assert.deepEqual(faixaHarmonia2026('Erro individual Prenda',c),{min:normal(c) ? .02:.01,max:.05});
  assert.deepEqual(faixaHarmonia2026('Erro de Par',c),{min:normal(c) ? .03:.02,max:.08});
  assert.deepEqual(faixaHarmonia2026('Erro de terno',c),{min:normal(c) ? .03:.02,max:.1});
  assert.deepEqual(faixaHarmonia2026('Perda de acessório',c),{min:.005,max:.03});
 }
 assert.throws(()=>faixaHarmonia2026('Erro de par','inexistente'),/Categoria/);
});
test('Resolve somente os pesos explícitos da categoria, preserva fonte, não inventa passo ou fallback',()=>{
 const f=cat(),before=structuredClone(f),adulto=fichaPorCategoria(f,ctx(),'adulta'),chiru=fichaPorCategoria(f,ctx(),'chiru');
 assert.deepEqual(f,before);assert.deepEqual(adulto.harmonia[1].pesos,[.03,.08]);assert.deepEqual(chiru.harmonia[1].pesos,[.02,.08]);
 assert.equal(adulto.harmonia[1].fonte,evidence.fonte);assert.ok(!Object.hasOwn(adulto.harmonia[1],'pesosPorCategoria'));
 assert.throws(()=>avaliar('harmonia',adulto,dados(.01),ctx(),'truncar',true),/fora/);
 assert.equal(avaliar('harmonia',chiru,dados(.01),ctx(),'truncar',true).nota,1.99);
 assert.throws(()=>avaliar('harmonia',chiru,dados(.011),ctx(),'truncar',true),/fora/);
 assert.throws(()=>avaliar('harmonia',f,dados(.01),ctx(),'truncar',true),/resolvido/);
 assert.throws(()=>fichaPorCategoria(f,ctx(),'desconhecida'),/Categoria/);
 assert.equal(fichaPorCategoria(f,regrasDemo,'desconhecida'),f);
});
test('Recusa decisão ambígua, outros sem tratamento, peso inválido, categoria faltante/extra, duplicata e quebra incoerente',()=>{
 for(const mod of [
  f=>delete f.harmonia[0].pesosPorCategoria.mirim,
  f=>f.harmonia[0].pesosPorCategoria.extra=[.02],
  f=>f.harmonia[0].pesosPorCategoria.adulta=[.01],
  f=>f.harmonia[1].pesosPorCategoria.veterana=[.02],
  f=>f.harmonia[2].pesosPorCategoria.juvenil=[.02],
  f=>f.harmonia[3].pesosPorCategoria.mirim=[.004],
  f=>f.harmonia[0].pesosPorCategoria.chiru=[.01,.01],
  f=>f.harmonia[0].quem=['prenda'],
  f=>f.harmonia[4].quebraTotal=false,
  f=>f.harmonia[4].pesosPorCategoria.chiru=[.3],
  f=>delete f.harmonia[5].tratamento,
  f=>delete f.correcao[1].fonte,
  f=>f.correcao[1].tratamento='desconto',
  f=>f.correcao[0].pesos=[],
  f=>f.harmonia[0].pesosPorCategoria.adulta=[]
 ]){const f=cat();mod(f);assert.throws(()=>validarFichaContextual(f),e=>e.code==='W9_PAINEL_CONTEXTUAL');}
});
const setup=()=>({organizacao:{id:'ctx',nome:'Organização sintética',estado:'RS'},regulamento:{versao:'ctx-v1',config:ctx()},evento:{id:'ctx-e1',nome:'Evento sintético',promotora:'P',cidade:'C',regiao:'R',estado:'RS'},usuarios:[{login:'c',nome:'Coordenação',perfil:'coordenador'},...['correcao','harmonia','interpretacao','musica','entrada','saida','indumentaria'].map(q=>({login:q,nome:q,perfil:'avaliador',quesito:q}))]});
const catalogo=()=>Object.fromEntries(['D0','D1','D2'].map(n=>[n,cat()]));
test('Provisionamento contextual é atômico, versões imutáveis e sem normalização implícita',t=>{
 const db=openDb(':memory:');t.after(()=>db.close());
 const invalid=catalogo();delete invalid.D0.correcao[1].tratamento;
 assert.throws(()=>provisionarEvento(db,setup(),invalid),/tratamento/);
 assert.equal(db.prepare('SELECT count(*) n FROM org').get().n,0);
 const original=catalogo(),b=setup();const r=provisionarEvento(db,b,original);
 const stored=JSON.parse(db.prepare("SELECT itens FROM danca WHERE nome='D0'").get().itens);
 assert.deepEqual(stored.harmonia[0].pesosPorCategoria.adulta,[.02,.05]);
 const b2=setup();b2.evento.id='ctx-e2';const change=catalogo();change.D0.harmonia[0].pesosPorCategoria.adulta=[.03,.05];
 assert.throws(()=>provisionarEvento(db,b2,change),/catálogo diferente/);
 assert.equal(db.prepare('SELECT count(*) n FROM evento').get().n,1);
 b2.regulamento.versao='ctx-v2';const r2=provisionarEvento(db,b2,change);assert.notEqual(r.regulamento_id,r2.regulamento_id);
 assert.deepEqual(JSON.parse(db.prepare("SELECT itens FROM danca WHERE nome='D0' AND regulamento_id=?").get(r.regulamento_id).itens).harmonia[0].pesosPorCategoria.adulta,[.02,.05]);
});
test('HTTP: leitura, cálculo, PUT, desafio/assinatura e histórico usam o mesmo painel contextual',async t=>{
 const db=openDb(':memory:');const r=provisionarEvento(db,setup(),catalogo());
 const coord=db.prepare("SELECT * FROM usuario WHERE login='c'").get(),p=dadosPreparacao(db,coord);
 const roster=Object.fromEntries(p.avaliadores.map(a=>[a.quesito,[a.id]]));
 const ms={};for(const [i,categoria] of ['adulta','chiru'].entries()){
  const g=transaction(db,()=>cadastrarGrupo(db,coord,{nome:'Grupo '+i,cidade:'C',regiao:'R',estado:'RS',categoria,requisicao:String(i+1).repeat(32)}));
  ms[categoria]=transaction(db,()=>prepararApresentacao(db,coord,{grupo_origem_id:g.id,etapa:'Final',dancas:p.dancas.map(d=>d.id),avaliadores:roster}));
 }
 const app=createApp({db,secret:'segredo-sintetico-apenas-teste-0123456789'});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>app.close(resolve));db.close();});
 const url='http://127.0.0.1:'+app.address().port+'/api/';let token;
 const req=async(path,method='GET',body)=>{const res=await fetch(url+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,data:await res.json()};};
 const login=await req('login','POST',{evento:'ctx-e1',login:'harmonia',pin:r.credenciais.find(x=>x.login==='harmonia').pin});assert.equal(login.status,200);token=login.data.token;
 const adult=ms.adulta.esperado.find(x=>x.quesito==='harmonia'),child=ms.chiru.esperado.find(x=>x.quesito==='harmonia');
 const path=x=>'planilhas/'+x.id;
 const fa=await req(path(adult)),fc=await req(path(child));assert.equal(fa.status,200);assert.equal(fc.status,200);
 assert.deepEqual(fa.data.ficha[1].pesos,[.03,.08]);assert.deepEqual(fc.data.ficha[1].pesos,[.02,.08]);
 const body={versao:0,manifesto_hash:ms.adulta.hash,dados:dados(.02,1,'par')};
 for(const [suffix,method] of [['/calcular','POST'],['','PUT'],['/enviar','POST']]){
  assert.equal((await req(path(adult)+suffix,method,body)).status,400);
 }
 const b={...body,manifesto_hash:ms.chiru.hash,requisicao:'a'.repeat(32)};
 const preview=await req(path(child)+'/calcular','POST',{...b,requisicao:undefined});assert.equal(preview.status,200);assert.equal(preview.data.nota,1.98);
 const draft=await req(path(child),'PUT',{...b,requisicao:undefined});assert.equal(draft.status,200);
 // Vincula chave individual no banco descartável, e prova que o painel contextual integra o payload assinado.
 const {gerarPar,assinarDesafio}=await import('../public/assinatura-local.js');
 const {vincularChave}=await import('../src/vincular-chave.js');
 const chave=await gerarPar();vincularChave(db,'ctx-e1','harmonia',chave.spki,chave.fingerprint);
 const envio={...b,versao:1};
 const preparado=await req(path(child)+'/enviar','POST',{...envio,preparar_assinatura:true});assert.equal(preparado.status,200);
 assert.deepEqual(JSON.parse(preparado.data.payload).ficha[1].pesos,[.02,.08]);
 const sent=await req(path(child)+'/enviar','POST',{...envio,prova:await assinarDesafio(chave,preparado.data)});assert.equal(sent.status,200);assert.equal(sent.data.nota,1.98);
 const proof=await req(path(child)+'/comprovante');assert.equal(proof.status,200);assert.deepEqual(proof.data.snapshot.ficha[1].pesos,[.02,.08]);assert.equal(proof.data.snapshot.cabecalho.categoria,'chiru');
 assert.equal(proof.data.snapshot.assinatura_individual.fingerprint,chave.fingerprint);
 const replay=await req(path(child)+'/enviar','POST',envio);assert.equal(replay.status,200);assert.equal(replay.data.repeticao,true);
 assert.equal(db.prepare("SELECT count(*) n FROM auditoria WHERE acao='enviar' AND alvo=?").get(child.id).n,1);
});
