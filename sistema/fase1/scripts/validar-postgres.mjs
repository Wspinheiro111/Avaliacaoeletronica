// Teste destrutivo SOMENTE em banco descartável dedicado, jamais em produção.
// Usa psql e credenciais PG* do ambiente. Também executa o ensaio do runtime PostgreSQL após importação.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {openDb,seedDemo} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
import {vincularChave} from '../src/vincular-chave.js';
import {gerarPar,assinarDesafio} from '../public/assinatura-local.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {validarRuntimePostgres} from './validar-runtime-postgres.mjs';
import {catalogoSintetico} from './catalogo-sintetico.mjs';
if(process.env.W9_PG_TEST_DISPOSABLE!=='1'||!/^w9_test_[a-z0-9_]+$/.test(process.env.PGDATABASE??'')||process.env.PGHOST!=='127.0.0.1'||process.env.PGSERVICE||process.env.PGSERVICEFILE)throw Error('Exige confirmação de banco descartável local w9_test_* sem serviço PG externo');
const pg=(...args)=>execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-qAt',...args],{encoding:'utf8',maxBuffer:32*1024*1024,timeout:30000}).trim();
assert.equal(pg('-c','SELECT current_database()'),process.env.PGDATABASE);
assert.equal(pg('-c',"SELECT count(*) FROM information_schema.schemata WHERE schema_name='w9_avaliacao'"),'0','Schema já existe; não será sobrescrito');
const dir=mkdtempSync(join(tmpdir(),'w9-pg-ci-')),file=join(dir,'demo.sqlite'),out=join(dir,'snapshot.sql'),secret=randomBytes(32).toString('hex');
let db,app;
const ident=s=>{assert.match(s,/^[a-z_][a-z0-9_]*$/);return '"'+s+'"';};
const normalize=rows=>rows.map(r=>JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a],[b])=>a.localeCompare(b))))).sort();
try{
 db=openDb(file);seedDemo(db,catalogoSintetico(),['112233','223344','334455','445566','556677','667788','778899','889900','990011']);
 const key=await gerarPar();vincularChave(db,'demo','a1',key.spki,key.fingerprint);
 app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+app.address().port+'/api/';let token;
 const req=async(p,method='GET',body)=>{const r=await fetch(base+p,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200);return r.json();};
 token=(await req('login','POST',{evento:'demo',login:'a1',pin:'112233'})).token;
 const [a,b]=await req('planilhas');const dados={itens:[{estado:'zero',ocorrencias:[],descritivo:''}],parecer:'Teste sintético — ação, aspas e emoji 🌟'};
 const body={versao:0,dados,requisicao:randomBytes(16).toString('hex')};const path='planilhas/'+a.id+'/enviar';
 const p=await req(path,'POST',{...body,preparar_assinatura:true});await req(path,'POST',{...body,prova:await assinarDesafio(key,p)});
 await req('planilhas/'+b.id,'PUT',{versao:0,dados});
 const info=exportarPostgres(file,out,secret);assert.equal(info.auditoria.verificadas,1);assert.equal(info.sessoesMigradas,0);
 pg('-f',out);
 for(const [name,count] of Object.entries(info.tabelas)){
  const table=ident(name);const rows=name==='sessao'?[]:db.prepare(`SELECT * FROM ${table}`).all();
  const actual=JSON.parse(pg('-c',`SELECT COALESCE(json_agg(t),'[]'::json) FROM w9_avaliacao.${table} t`));
  assert.equal(actual.length,count,`contagem: ${name}`);assert.deepEqual(normalize(actual),normalize(rows),`conteúdo: ${name}`);
 }
 assert.equal(Number(pg('-c',"SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_avaliacao' AND NOT t.tgisinternal AND t.tgenabled='O'")),info.triggers);
 // Subtransações impedem que o teste modifique a fixture mesmo se uma proteção falhar.
 const rejects=(sql,code)=>pg('-c',`BEGIN; SET LOCAL search_path TO w9_avaliacao,pg_catalog; DO $test$ BEGIN BEGIN ${sql}; RAISE EXCEPTION 'Operação indevida aceita'; EXCEPTION WHEN SQLSTATE '${code}' THEN NULL; END; END; $test$; ROLLBACK;`);
 rejects("UPDATE planilha SET nota=0 WHERE status='enviada'",'23514');
 rejects('DELETE FROM registro_enviado','23514');rejects('DELETE FROM auditoria','23514');rejects('UPDATE chave_avaliador SET fingerprint=fingerprint','23514');
 rejects("INSERT INTO sessao VALUES('teste','usuario-inexistente',1)",'23503');
 rejects('INSERT INTO escala SELECT * FROM escala LIMIT 1','23505');
 assert.equal(pg('-c',"SELECT count(*) FROM w9_avaliacao.sessao"),'0');
 console.log(`PostgreSQL: ${Object.keys(info.tabelas).length} tabelas, ${info.triggers} gatilhos, snapshot integral, seis recusas verificadas`);
 const runtimeUser='w9_runtime_'+randomBytes(8).toString('hex');
 const runtimePassword=randomBytes(32).toString('hex');
 try{
  execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-q'],{
   input:`CREATE ROLE ${ident(runtimeUser)} LOGIN PASSWORD '${runtimePassword}';`,
   stdio:['pipe','ignore','ignore'],timeout:30000
  });
 }catch{throw Error('Criação do papel PostgreSQL de teste falhou');}
 try{
  pg('-v','runtime_role='+runtimeUser,'-f',fileURLToPath(new URL('../sql/permissoes-runtime.sql',import.meta.url)));
  const grants=pg('-c',`SELECT has_schema_privilege('${runtimeUser}','w9_avaliacao','CREATE'),
                    has_table_privilege('${runtimeUser}','w9_avaliacao.registro_enviado','UPDATE'),
                    has_table_privilege('${runtimeUser}','w9_avaliacao.auditoria','TRUNCATE')`);
  assert.equal(grants,'f|f|f');
  await validarRuntimePostgres({secret,key,primeira:a.id,segunda:b.id,tokenAntigo:token,dados,runtimeUser,runtimePassword});
 }finally{
  pg('-c',`DROP OWNED BY ${ident(runtimeUser)}; DROP ROLE ${ident(runtimeUser)}`);
 }
}finally{if(app?.listening)await new Promise(r=>app.close(r));db?.close();rmSync(dir,{recursive:true,force:true});}
