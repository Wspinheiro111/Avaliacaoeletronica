// Auditoria da23173, achado 02: o limite de logins por endereço conta só falhas e, atrás do proxy da própria máquina, conta por
// quem acessa. Antes, 30 logins certos em 10 minutos, de qualquer pessoa, bloqueavam a entrada de todos.
// Achado 07: a trava por PIN errado é da conta NAQUELE endereço, com espera crescente. Antes, cinco PINs errados de qualquer
// lugar travavam a conta por 10 minutos também para quem sabe o PIN.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {openDb,seedDemo,digest} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
import {reemitirPin} from '../src/reemitir-pin.js';
import {vincularChave} from '../src/vincular-chave.js';
import {hashChave} from '../src/assinatura-individual.js';
import {revogarChave} from '../src/ciclo-chave.js';
import {configuracaoRede,enderecoCliente} from '../src/rede-local.js';
const catalog=Object.fromEntries(Array.from({length:28},(_,i)=>['D'+i,{correcao:[{item:'Figura',pesos:[.1]}]}]));
const pins=['112233','223344','334455'];
async function subir(t,opcoes={}){
 const db=openDb(':memory:');seedDemo(db,catalog,pins);
 const app=createApp({db,secret:'test-only-secret-0123456789abcdef',...opcoes});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();});
 const pedir=async(login,pin,de)=>{
  const r=await fetch(`http://127.0.0.1:${app.address().port}/api/login`,{method:'POST',headers:{'Content-Type':'application/json',...(de?{'X-Forwarded-For':de}:{})},body:JSON.stringify({evento:'demo',login,pin})});
  return {status:r.status,espera:r.headers.has('retry-after')?Number(r.headers.get('retry-after')):null,erro:(await r.json()).erro};
 };
 const entrar=async(...a)=>(await pedir(...a)).status;
 const errar=async(login,vezes,de)=>{for(let i=0;i<vezes;i++)assert.equal(await entrar(login,'000000',de),401,`falha ${i+1} de ${login} em ${de??'127.0.0.1'}`);};
 // O relógio anda recuando a hora das falhas guardadas, sem espera real nem relógio falso.
 const passar=ms=>db.prepare('UPDATE tentativa_login SET desde=desde-?').run(ms);
 const falhas=endereco=>db.prepare('SELECT quantidade FROM tentativa_login WHERE chave=?').get('ip:'+digest(endereco))?.quantidade??0;
 const forcar=(endereco,n)=>db.prepare('UPDATE tentativa_login SET quantidade=? WHERE chave=?').run(n,'ip:'+digest(endereco));
 return {db,entrar,pedir,errar,passar,falhas,forcar};
}
const req=(remoteAddress,xff)=>({socket:{remoteAddress},headers:xff===undefined?{}:{'x-forwarded-for':xff}});

test('Logins certos não consomem o limite do endereço: 32 seguidos e outra conta ainda entra',async t=>{
 const {entrar,falhas}=await subir(t);
 for(let i=0;i<32;i++)assert.equal(await entrar(i%2?'a1':'a2',i%2?pins[0]:pins[1]),200,'login '+(i+1));
 assert.equal(falhas('127.0.0.1'),0);
 assert.equal(await entrar('coord',pins[2]),200);
});

test('Falhas contam; login certo devolve só a própria tentativa e não zera as falhas do endereço',async t=>{
 const {entrar,falhas,forcar}=await subir(t);
 for(let i=0;i<3;i++)assert.equal(await entrar('a1','000000'),401);
 assert.equal(await entrar('nao-existe','000000'),401);
 assert.equal(falhas('127.0.0.1'),4);
 assert.equal(await entrar('a2',pins[1]),200);
 assert.equal(falhas('127.0.0.1'),4,'as falhas anteriores continuam contando');
 forcar('127.0.0.1',99);
 assert.equal(await entrar('a2',pins[1]),200);
 assert.equal(await entrar('nao-existe','000000'),401,'centésima falha');
 assert.equal(await entrar('a2',pins[1]),429,'endereço com 100 falhas espera 10 minutos');
});

test('No mesmo endereço a conta aceita 5 falhas, também com logins certos de outras contas',async t=>{
 const {entrar}=await subir(t);
 for(let i=0;i<5;i++){assert.equal(await entrar('a1','000000'),401);assert.equal(await entrar('a2',pins[1]),200);}
 assert.equal(await entrar('a1',pins[0]),429);
});

test('Insistir numa conta travada não gasta o limite do endereço: quem está na mesma rede continua entrando',async t=>{
 const {entrar,falhas}=await subir(t);
 for(let i=0;i<5;i++)assert.equal(await entrar('a1','000000'),401);
 for(let i=0;i<8;i++)assert.equal(await entrar('a1',pins[0]),429);
 assert.equal(falhas('127.0.0.1'),5);
 assert.equal(await entrar('a2',pins[1]),200);
});

test('Atrás do proxy local, o bloqueio de um endereço não alcança os outros',async t=>{
 const {entrar,falhas,forcar}=await subir(t,{proxyConfiavel:true});
 assert.equal(await entrar('nao-existe','000000','203.0.113.7'),401);
 forcar('203.0.113.7',100);
 assert.equal(await entrar('a1',pins[0],'203.0.113.7'),429);
 assert.equal(await entrar('a1',pins[0],'198.51.100.9'),200);
 // O cliente escreve o que quiser antes; o proxy acrescenta o endereço real no fim.
 assert.equal(await entrar('a1',pins[0],'198.51.100.9, 203.0.113.7'),429);
 assert.equal(await entrar('nao-existe','000000','203.0.113.7, 198.51.100.9'),401);
 assert.equal(falhas('198.51.100.9'),1);
 assert.equal(falhas('127.0.0.1'),0);
});

test('Sem a opção, o cabeçalho é ignorado: trocar o endereço informado não escapa do limite',async t=>{
 const {entrar,falhas,forcar}=await subir(t);
 for(const de of ['203.0.113.1','203.0.113.2'])assert.equal(await entrar('nao-existe','000000',de),401);
 assert.equal(falhas('127.0.0.1'),2);
 forcar('127.0.0.1',100);
 assert.equal(await entrar('a1',pins[0],'203.0.113.3'),429);
});

test('Endereço do cliente: cabeçalho só vale vindo da própria máquina, última entrada, IP válido; IPv6 por /64',()=>{
 assert.equal(enderecoCliente(req('127.0.0.1','203.0.113.7')),'127.0.0.1','sem proxy confiável');
 assert.equal(enderecoCliente(req('192.168.1.50','203.0.113.7'),true),'192.168.1.50','conexão de outra máquina');
 for(const local of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(enderecoCliente(req(local,' 10.0.0.1 , 203.0.113.7 '),true),'203.0.113.7',local);
 for(const ruim of [undefined,'','desconhecido','203.0.113.7,','1.2.3.4:55'])assert.equal(enderecoCliente(req('127.0.0.1',ruim),true),'127.0.0.1',String(ruim));
 assert.equal(enderecoCliente(req('127.0.0.1','2001:DB8:0:1:aaaa::1'),true),'2001:db8:0:1::/64');
 assert.equal(enderecoCliente(req('127.0.0.1','2001:db8:0:1:ffff:1:2:3'),true),'2001:db8:0:1::/64');
 assert.equal(enderecoCliente(req('127.0.0.1','2001:db8::1'),true),'2001:db8:0:0::/64');
 assert.equal(enderecoCliente(req('fe80::1%eth0')),'fe80:0:0:0::/64');
 assert.equal(enderecoCliente(req(undefined)),'local');
});

test('W9_PROXY_CONFIAVEL: desligado por padrão, valor inválido e escuta fora de loopback recusados',()=>{
 assert.equal(configuracaoRede({}).proxyConfiavel,undefined);
 assert.equal(configuracaoRede({W9_PROXY_CONFIAVEL:'0'}).proxyConfiavel,undefined);
 assert.equal(configuracaoRede({W9_PROXY_CONFIAVEL:'1'}).proxyConfiavel,true);
 assert.throws(()=>configuracaoRede({W9_PROXY_CONFIAVEL:'sim'}),/W9_PROXY_CONFIAVEL/);
 assert.throws(()=>configuracaoRede({W9_PROXY_CONFIAVEL:'1',W9_HOST:'192.168.1.10',W9_TLS_CERT:'c',W9_TLS_KEY:'k',W9_SIGNING_KEY:'0123456789abcdef'.repeat(4)}),/loopback/);
});

const MIN=60000,TERCEIRO='203.0.113.7',DONO='198.51.100.9';
test('Achado 07: cinco PINs errados de um terceiro não travam a conta para quem sabe o PIN em outro endereço',async t=>{
 const {entrar,errar}=await subir(t,{proxyConfiavel:true});
 await errar('coord',5,TERCEIRO);
 assert.equal(await entrar('coord',pins[2],TERCEIRO),429,'no endereço de quem errou a conta espera, mesmo com o PIN certo');
 assert.equal(await entrar('coord',pins[2],DONO),200,'no endereço do dono a conta entra');
 assert.equal(await entrar('coord',pins[2],TERCEIRO),429,'o login do dono não libera o endereço de quem errou');
});

test('Achado 07: no mesmo endereço a espera começa em 30 segundos, cresce até 10 minutos e o servidor diz quanto falta',async t=>{
 const {entrar,pedir,errar,passar}=await subir(t);
 await errar('a1',5);
 for(const [segundos,texto] of [[30,/aguarde \d+ segundos?/],[60,/aguarde \d+ segundos?/],[120,/aguarde 2 minutos/],[300,/aguarde 5 minutos/],[600,/aguarde 10 minutos/]]){
  const r=await pedir('a1',pins[0]);
  assert.equal(r.status,429,segundos+' s: o PIN certo também espera');
  assert.ok(r.espera>segundos-10&&r.espera<=segundos,`espera informada: ${r.espera} de ${segundos}`);
  assert.match(r.erro,texto);
  passar((segundos-10)*1000);assert.equal(await entrar('a1',pins[0]),429,'antes da hora ainda espera');
  passar(10*1000);
  if(segundos<600)await errar('a1',1);
 }
 // Dez minutos sem errar: a conta recomeça do zero naquele endereço.
 await errar('a1',4);
 assert.equal(await entrar('a1',pins[0]),200);
 await errar('a1',5);assert.equal(await entrar('a1',pins[0]),429,'o login certo zerou as falhas anteriores');
});

test('Achado 07: trocar de endereço não abre tentativas sem fim, e o endereço em que a conta já entrou não é barrado',async t=>{
 const {entrar,pedir,errar,passar}=await subir(t,{proxyConfiavel:true});
 assert.equal(await entrar('coord',pins[2],DONO),200);
 for(let i=1;i<=6;i++)await errar('coord',5,'203.0.113.'+i);
 const novo=await pedir('coord',pins[2],'192.0.2.50');
 assert.equal(novo.status,429,'30 falhas somadas: endereço novo espera');
 assert.ok(novo.espera>3500&&novo.espera<=3600,'até uma hora da primeira falha: '+novo.espera);
 assert.equal(await entrar('a1',pins[0],'192.0.2.50'),200,'as outras contas não são afetadas');
 assert.equal(await entrar('coord',pins[2],DONO),200,'a conta entra onde já tinha entrado');
 await errar('coord',5,DONO);
 assert.equal(await entrar('coord',pins[2],DONO),429,'a espera por conta e endereço vale também ali');
 passar(59*MIN);
 assert.equal(await entrar('coord',pins[2],'192.0.2.50'),429);
 passar(MIN);
 assert.equal(await entrar('coord',pins[2],'192.0.2.50'),200,'uma hora depois a conta está livre');
});

test('Achado 07: a entrada anterior vale 24 horas como endereço conhecido',async t=>{
 const {entrar,errar,passar}=await subir(t,{proxyConfiavel:true});
 assert.equal(await entrar('coord',pins[2],DONO),200);
 passar(23*60*MIN);
 for(let i=1;i<=6;i++)await errar('coord',5,'203.0.113.'+i);
 passar(59*MIN);assert.equal(await entrar('coord',pins[2],'192.0.2.50'),429);
 // 23h59 depois: ainda conhecido. O próprio login renova; por isso a conferência do vencimento usa outra conta.
 assert.equal(await entrar('coord',pins[2],DONO),200);
 assert.equal(await entrar('a1',pins[0],DONO),200);
 passar(24*60*MIN);
 for(let i=1;i<=6;i++)await errar('a1',5,'203.0.113.'+i);
 assert.equal(await entrar('a1',pins[0],DONO),429,'24 horas depois o endereço volta a ser novo');
});

test('Achado 07: PIN reemitido libera a espera da conta e esquece os endereços conhecidos',async t=>{
 const {db,entrar,errar}=await subir(t,{proxyConfiavel:true});
 assert.equal(await entrar('a1',pins[0],DONO),200);
 for(let i=1;i<=6;i++)await errar('a1',5,'203.0.113.'+i);
 await errar('a2',5,'203.0.113.1');
 const {pin}=reemitirPin(db,'demo','a1');
 for(const de of ['203.0.113.1','192.0.2.50'])assert.equal(await entrar('a1',pin,de),200,de);
 assert.equal(await entrar('a2',pins[1],'203.0.113.1'),429,'a espera de outra conta continua');
 const {pin:outro}=reemitirPin(db,'demo','a1');
 for(let i=1;i<=6;i++)await errar('a1',5,'203.0.113.'+i);
 assert.equal(await entrar('a1',outro,DONO),429,'endereço conhecido antes da reemissão não vale mais');
});

test('Revogar a chave do aparelho também dá PIN novo e libera a espera da conta',async t=>{
 const {db,entrar,errar}=await subir(t);
 const spki=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'}).toString('base64');
 vincularChave(db,'demo','a1',spki,hashChave(spki));
 await errar('a1',5);
 assert.equal(await entrar('a1',pins[0]),429);
 const {pin}=revogarChave(db,'demo','a1',hashChave(spki),'Perda do tablet');
 assert.equal(await entrar('a1',pin),200);
});

test('Achado 07: pedidos simultâneos não passam das 5 tentativas livres',async t=>{
 const {entrar}=await subir(t);
 const r=await Promise.all(Array.from({length:12},()=>entrar('a1','000000')));
 assert.deepEqual([r.filter(s=>s===401).length,r.filter(s=>s===429).length],[5,7]);
});
