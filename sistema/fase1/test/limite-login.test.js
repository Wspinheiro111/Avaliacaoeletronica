// Auditoria da23173, achado 02: o limite de logins por endereço conta só falhas e, atrás do proxy da própria máquina, conta por
// quem acessa. Antes, 30 logins certos em 10 minutos, de qualquer pessoa, bloqueavam a entrada de todos.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb,seedDemo,digest} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
import {configuracaoRede,enderecoCliente} from '../src/rede-local.js';
const catalog=Object.fromEntries(Array.from({length:28},(_,i)=>['D'+i,{correcao:[{item:'Figura',pesos:[.1]}]}]));
const pins=['112233','223344','334455'];
async function subir(t,opcoes={}){
 const db=openDb(':memory:');seedDemo(db,catalog,pins);
 const app=createApp({db,secret:'test-only-secret-0123456789abcdef',...opcoes});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>app.close(r));db.close();});
 const entrar=async(login,pin,de)=>(await fetch(`http://127.0.0.1:${app.address().port}/api/login`,{method:'POST',headers:{'Content-Type':'application/json',...(de?{'X-Forwarded-For':de}:{})},body:JSON.stringify({evento:'demo',login,pin})})).status;
 const falhas=endereco=>db.prepare('SELECT quantidade FROM tentativa_login WHERE chave=?').get('ip:'+digest(endereco))?.quantidade??0;
 const forcar=(endereco,n)=>db.prepare('UPDATE tentativa_login SET quantidade=? WHERE chave=?').run(n,'ip:'+digest(endereco));
 return {db,entrar,falhas,forcar};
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

test('Limite por conta continua em 5 falhas, também com logins certos de outras contas no mesmo endereço',async t=>{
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
