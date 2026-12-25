// Achado 12 da auditoria da23173: a valorização harmônica depende do que foi descontado na mesma ficha.
// Regra e fonte em public/valorizacao-harmonia.js (Painel Técnico 2026 de Harmonia de Conjunto).
import test from 'node:test';
import assert from 'node:assert/strict';
import {avaliar,normalizarHarmonia,regrasDemo} from '../src/avaliacao.js';
import {openDb,seedDemo} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
import {avisosValorizacao,limiteValorizacao} from '../public/valorizacao-harmonia.js';

const harmonia=normalizarHarmonia([
 {item:'Má disposição do grupo de dança na sala',pesos:[.005,.02,.3]},
 {item:'Erro de Par (descontar 0,02 a 0,08 por erro)',pesos:[.02,.08]},
 {item:'Erro individual Peão',pesos:[.01,.05]},
 {item:'Má composição da figura geométrica no mastro',pesos:[.02]},
 {item:'Erro de terno',pesos:[.02]},
]);
const [DISPOSICAO,PAR,INDIVIDUAL,MASTRO,TERNO]=[0,1,2,3,4];
// Ficha com os descontos pedidos ({índice do item: valor}) e a valorização.
const dados=(descontos,valorizacao)=>({parecer:'Parecer',valorizacao,justificativaValorizacao:valorizacao?'Mérito':'',
 itens:harmonia.map((c,i)=>i in descontos?{estado:'desconto',descritivo:'Descrito',ocorrencias:[{valor:descontos[i],quem:c.quem[0]}]}:{estado:'zero',descritivo:'',ocorrencias:[]})});
const nota=(d,enviar=true)=>avaliar('harmonia',{harmonia},d,regrasDemo,'truncar',enviar).nota;

test('Com desconto de má disposição a valorização vai só até 0,015, na prévia, no rascunho e no envio',()=>{
 for(const enviar of [false,true]){
  for(const v of [.016,.03])assert.throws(()=>nota(dados({[DISPOSICAO]:.02},v),enviar),e=>e.status===400&&/Má disposição do grupo de dança na sala.*até 0,015.*Painel/.test(e.message));
  assert.equal(nota(dados({[DISPOSICAO]:.02},.015),enviar),1.995);
  assert.equal(nota(dados({[DISPOSICAO]:.02},0),enviar),1.98);
 }
 // O painel diz "má disposição ou má formação": valem os dois nomes, com ou sem acento; nome só parecido não entra.
 const limite=item=>limiteValorizacao([{item}],[{estado:'desconto'}])?.maximo;
 for(const item of ['Má formação do grupo de danças na sala','MA DISPOSICAO DO GRUPO'])assert.equal(limite(item),.015,item);
 for(const item of ['Má composição da figura geométrica no mastro','Formação do grupo'])assert.equal(limite(item),undefined,item);
});
test('Sem desconto de má disposição o limite continua 0,030, com qualquer outro desconto',()=>{
 assert.equal(nota(dados({},.03)),2);
 assert.equal(nota(dados({[PAR]:.08},.03)),1.95);
 assert.equal(nota(dados({[MASTRO]:.02,[TERNO]:.02},.03)),1.99);
 assert.throws(()=>nota(dados({},.031)),/Valorização inválida/);
});
test('Erro individual ou de par só avisa: a ficha não diz em que figura foi',()=>{
 const avisos=(descontos,v)=>avisosValorizacao(harmonia,dados(descontos,v));
 for(const i of [PAR,INDIVIDUAL])assert.match(avisos({[i]:.05},.03).join(),/^Há desconto por erro individual ou de par: .*figuras/);
 for(const d of [{},{[MASTRO]:.02},{[TERNO]:.02}])assert.deepEqual(avisos(d,.03),[]);
 assert.equal(avisos({[DISPOSICAO]:.02,[PAR]:.02},.03).length,2);
 for(const v of [0,null,NaN])assert.deepEqual(avisos({[DISPOSICAO]:.02,[PAR]:.02},v),[],'sem valorização não há o que avisar');
});
test('HTTP: a recusa explica a regra e nada é gravado; ajustada a valorização, o envio vale',async t=>{
 const ficha={correcao:[{item:'Figura',pesos:[.1]}],harmonia:[{item:'Má disposição do grupo de dança na sala',pesos:[.02]}],interpretacao:Array.from({length:9},(_,i)=>'Item '+(i+1))};
 const db=openDb(':memory:');seedDemo(db,Object.fromEntries(Array.from({length:28},(_,n)=>['D'+n,ficha])),['112233','223344','334455','445566','556677']);
 const server=createApp({db,secret:'test-only-secret-0123456789abcdef'});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));db.close();});
 const root='http://127.0.0.1:'+server.address().port;
 const req=async(path,method,body,token)=>{const r=await fetch(root+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body&&JSON.stringify(body)});return {status:r.status,data:await r.json()};};
 const token=(await req('/api/login','POST',{evento:'demo',login:'h1',pin:'445566'})).data.token;
 const id=(await req('/api/planilhas','GET',undefined,token)).data[0].id;
 const d=v=>({versao:0,dados:{itens:[{estado:'desconto',descritivo:'Descrito',ocorrencias:[{valor:.02,quem:'grupo'}]}],parecer:'Parecer',valorizacao:v,justificativaValorizacao:'Mérito'}});
 for(const [path,method] of [['/calcular','POST'],['','PUT'],['/enviar','POST']]){
  const r=await req('/api/planilhas/'+id+path,method,d(.03),token);
  assert.equal(r.status,400,path);assert.match(r.data.erro,/até 0,015/);
 }
 assert.equal(db.prepare('SELECT COUNT(*) n FROM planilha').get().n,0);
 const ok=await req('/api/planilhas/'+id+'/enviar','POST',d(.015),token);
 assert.equal(ok.status,200,JSON.stringify(ok.data));assert.equal(ok.data.nota,1.995);
 // A tela usa a mesma regra: o módulo é servido junto com ela e entra na cópia que abre sem internet (sem ele a ficha não carrega).
 const m=await fetch(root+'/valorizacao-harmonia.js');
 assert.equal(m.status,200);assert.match(m.headers.get('content-type'),/javascript/);
 assert.match(await (await fetch(root+'/sw.js')).text(),/PATHS=\[[^\]]*'\/valorizacao-harmonia\.js'/);
});
