// Smoke autenticado, somente laboratório local explícito.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openConfiguredDb} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
const dir=process.argv[2];
assert.ok(dir&&process.argv.length===3);
const manifest=JSON.parse(readFileSync(join(dir,'pronto.json'),'utf8'));
assert.equal(manifest.estado,'laboratorio_sintetico');
const u=new URL(process.env.W9_DATABASE_URL);
assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/w9_demo_lab');assert.equal(u.username,'w9_lab_runtime');
const creds=JSON.parse(readFileSync(join(dir,'credenciais-sinteticas.json'),'utf8'));
const db=openConfiguredDb();let app;
try{
 app=createApp({db,secret:process.env.W9_SIGNING_KEY});
 await new Promise((resolve,reject)=>{app.once('error',reject);app.listen(0,'127.0.0.1',resolve);});
 const base='http://127.0.0.1:'+app.address().port+'/api/';
 const a=creds.contas.find(c=>c.login==='a1');
 const login=await fetch(base+'login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({evento:creds.evento,...a})});
 assert.equal(login.status,200);
 const {token}=await login.json();assert.ok(token);
 const lista=await fetch(base+'planilhas',{headers:{Authorization:'Bearer '+token}});assert.equal(lista.status,200);
 assert.equal((await lista.json()).length,3);
 const anon=await fetch(base+'planilhas');assert.equal(anon.status,401);
 console.log('Laboratório Compose: login real, 3 fichas do avaliador e acesso anônimo recusado; PostgreSQL restrito confirmado');
}finally{if(app)await new Promise(resolve=>app.close(resolve));db.close();}
