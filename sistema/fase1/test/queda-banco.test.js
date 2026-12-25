// Auditoria da23173, achado 03: depois de perder a conexão com o PostgreSQL o processo ficava no ar recusando tudo até alguém
// reiniciá-lo. Agora a perda é avisada na hora, mesmo sem pedido em curso, e o processo encerra com erro para ser reiniciado.
// A queda de uma conexão real é ensaiada em fase2/test/postgres.e2e.mjs, fase3/test/postgres.e2e.mjs e no supervisor local.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as esperar} from 'node:timers/promises';
import {canalWorker} from '../src/postgres-protocolo.js';
import {encerrarSemBanco} from '../src/queda-banco.js';
import {openDb} from '../src/fase1-db.js';
const fixture=new URL('../scripts/fixtures/postgres-perda-fixture.mjs',import.meta.url);
function canal(t,opcoes){let avisos=0;const c=canalWorker(fixture,{},{timeout:5000,...opcoes});t.after(()=>c.abortar());c.aoPerder(()=>avisos++);return {c,avisos:()=>avisos};}
async function ate(cond){for(let i=0;i<100&&!cond();i++)await esperar(20);return cond();}

for(const op of ['cair','morrer','falhar'])test('Canal: perda sem pedido em curso avisa uma vez e recusa o próximo pedido ('+op+')',async t=>{
 const {c,avisos}=canal(t);
 assert.equal(c.call(op),op);assert.equal(avisos(),0);
 assert.ok(await ate(()=>avisos()>0));await esperar(100);
 assert.equal(avisos(),1);
 assert.throws(()=>c.call('oi'),e=>e.code==='W9_PG_INDISPONIVEL');
});

test('Canal: erro fatal e tempo esgotado avisam depois da resposta ao pedido, uma vez; quem se registra depois também é avisado',async t=>{
 const a=canal(t),b=canal(t,{timeout:300});
 assert.throws(()=>a.c.call('fatal'),/W9_FAKE_FATAL/);assert.throws(()=>b.c.call('silencio'),/Tempo limite/);
 assert.equal(a.avisos()+b.avisos(),0,'o pedido em curso termina antes do aviso');
 await esperar(100);
 assert.equal(a.avisos(),1);assert.equal(b.avisos(),1);
 let tarde=0;a.c.aoPerder(()=>tarde++);await esperar(20);assert.equal(tarde,1);
});

test('Canal: fechar ou abortar de propósito não é perda',async t=>{
 const a=canal(t),b=canal(t);a.c.call('oi');b.c.call('oi');a.c.close();b.c.abortar();
 await esperar(150);
 assert.equal(a.avisos()+b.avisos(),0);
});

test('Canal aberto não segura um programa que terminou',t=>{
 const dir=mkdtempSync(join(tmpdir(),'w9-canal-')),arquivo=join(dir,'programa.mjs');t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const codigo=`import {canalWorker} from ${JSON.stringify(new URL('../src/postgres-protocolo.js',import.meta.url).href)};const c=canalWorker(new URL(${JSON.stringify(fixture.href)}),{});console.log(c.call('oi'));`;
 writeFileSync(arquivo,codigo);
 const r=spawnSync(process.execPath,[arquivo],{encoding:'utf8',timeout:10000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/^oi/);
});

async function servidor(t,rota){const app=createServer(rota);await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>{app.closeAllConnections();app.close();});return {app,url:'http://127.0.0.1:'+app.address().port};}
function bancoFalso(){let fn;return {aoPerderConexao:f=>{fn=f;},cair:()=>fn()};}
test('Encerramento: o pedido em curso ainda é respondido, conexões novas são recusadas e o processo sai',async t=>{
 let responderPedido;const {app,url}=await servidor(t,(q,r)=>{responderPedido=()=>{r.writeHead(503);r.end('banco indisponível');};});
 const db=bancoFalso(),linhas=[];let saiu=0;encerrarSemBanco(db,app,{sair:()=>saiu++,log:l=>linhas.push(l),prazoMs:5000});
 const emCurso=fetch(url,{headers:{Connection:'close'}});assert.ok(await ate(()=>responderPedido));
 db.cair();await esperar(50);
 assert.equal(saiu,0,'espera o pedido em curso');
 await assert.rejects(fetch(url));
 responderPedido();assert.equal((await emCurso).status,503);
 assert.ok(await ate(()=>saiu>0));
 assert.equal(linhas.length,1);assert.match(linhas[0],/PostgreSQL perdida/);
 app.closeAllConnections();
});
test('Encerramento: fluxo ao vivo aberto não impede a saída depois do prazo',async t=>{
 const {app,url}=await servidor(t,(q,r)=>{r.writeHead(200);r.write('aberto');});
 const db=bancoFalso();let saiu=0;encerrarSemBanco(db,app,{sair:()=>saiu++,log:()=>{},prazoMs:200});
 const corte=new AbortController(),r=await fetch(url,{signal:corte.signal});assert.equal(r.status,200);
 db.cair();await esperar(50);assert.equal(saiu,0);assert.ok(await ate(()=>saiu>0));
 corte.abort();
});
test('SQLite local não tem conexão a perder: nada muda',()=>{const db=openDb(':memory:');try{encerrarSemBanco(db,null);}finally{db.close();}});
