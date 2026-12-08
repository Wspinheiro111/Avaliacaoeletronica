// Teste destrutivo SOMENTE em banco descartável dedicado, jamais em produção.
// Usa psql e credenciais PG* do ambiente. Também executa o ensaio do runtime PostgreSQL após importação.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {openDb,seedDemo,transaction} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';
import {vincularChave} from '../src/vincular-chave.js';
import {gerarPar,assinarDesafio} from '../public/assinatura-local.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {validarRuntimePostgres} from './validar-runtime-postgres.mjs';
import {catalogoSintetico} from './catalogo-sintetico.mjs';
import {bancoDescartavel,papelRuntime,pg} from './postgres-fixture.mjs';
import {openPostgres} from '../src/postgres-db.js';
import {execFileSync} from 'node:child_process';
import {setTimeout as esperar} from 'node:timers/promises';
import {validarSupervisor} from './validar-supervisor-postgres.mjs';
import {validarSyncPostgres} from './validar-sync-postgres.mjs';

bancoDescartavel();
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
 const papel=papelRuntime();
 try{
  papel.grants();
  const dsn=papel.dsn().href;
  const admin=new URL(dsn);
  admin.username=process.env.PGUSER;
  admin.password=process.env.PGPASSWORD;
  assert.throws(()=>openPostgres(admin.href),error=>error.code==='W9_SCHEMA_ACESSO');
  openPostgres(admin.href,{administrativo:true}).close();
  const deriva=(mudanca,correcao,codigo)=>{
   pg('-c',mudanca);
   try{assert.throws(()=>openPostgres(dsn),error=>error.code===codigo);}
   finally{pg('-c',correcao);}
  };
  deriva('ALTER TABLE w9_avaliacao.planilha ADD CONSTRAINT limite_teste CHECK (versao >= 0)',
   'ALTER TABLE w9_avaliacao.planilha DROP CONSTRAINT limite_teste','W9_SCHEMA_RESTRICOES');
  deriva('ALTER TABLE w9_avaliacao.planilha DISABLE TRIGGER bloquear_enviada',
   'ALTER TABLE w9_avaliacao.planilha ENABLE TRIGGER bloquear_enviada','W9_SCHEMA_GATILHOS');
  deriva('ALTER FUNCTION w9_avaliacao.fn_bloquear_enviada() COST 1',
   'ALTER FUNCTION w9_avaliacao.fn_bloquear_enviada() COST 100','W9_SCHEMA_FUNCOES');
  deriva(`GRANT UPDATE(payload) ON w9_avaliacao.registro_enviado TO "${papel.user}"`,
   `REVOKE UPDATE(payload) ON w9_avaliacao.registro_enviado FROM "${papel.user}"`,'W9_SCHEMA_PRIVILEGIOS_COLUNAS');
  deriva(`GRANT TRUNCATE ON w9_avaliacao.auditoria TO "${papel.user}"`,
   `REVOKE TRUNCATE ON w9_avaliacao.auditoria FROM "${papel.user}"`,'W9_SCHEMA_PRIVILEGIOS');
  deriva(`GRANT TEMPORARY ON DATABASE "${process.env.PGDATABASE}" TO "${papel.user}"`,
   `REVOKE TEMPORARY ON DATABASE "${process.env.PGDATABASE}" FROM "${papel.user}"`,'W9_SCHEMA_ACESSO');
  const fk=pg('-c',`SELECT quote_ident(t.tgname) FROM pg_trigger t
   JOIN pg_constraint k ON k.oid=t.tgconstraint
   WHERE t.tgrelid='w9_avaliacao.sessao'::regclass AND t.tgisinternal AND k.contype='f'
   ORDER BY t.tgname LIMIT 1`);
  assert.match(fk,/^"RI_ConstraintTrigger_[a-z]_[0-9]+"$/);
  deriva('ALTER TABLE w9_avaliacao.sessao DISABLE TRIGGER '+fk,
   'ALTER TABLE w9_avaliacao.sessao ENABLE TRIGGER '+fk,'W9_SCHEMA_GATILHOS_INTERNOS');
  const role=ident(papel.user);
   deriva(`ALTER ROLE ${role} SET session_replication_role='replica'`,
    `ALTER ROLE ${role} RESET session_replication_role`,'W9_SCHEMA_SESSAO');
   const reconectar=openPostgres(dsn);
   try{
    assert.equal(reconectar.prepare("SELECT current_setting('session_replication_role') AS papel").get().papel,'origin');
    pg('-c',`ALTER ROLE ${role} SET session_replication_role='replica'`);
    await esperar(11500);
    assert.throws(()=>reconectar.prepare('SELECT 1 AS ok').get(),e=>e.code==='W9_SCHEMA_SESSAO');
    assert.throws(()=>reconectar.prepare('SELECT 1 AS ok').get(),e=>e.code==='W9_PG_INDISPONIVEL');
   }finally{
    reconectar.close();
    pg('-c',`ALTER ROLE ${role} RESET session_replication_role`);
   }
   console.log('Manifesto PostgreSQL v8: oito divergências recusadas; sessão replica também recusada após checkout novo');
   // Defaults de papel/banco e reconexão não podem produzir COMMIT assíncrono.
   const banco=ident(process.env.PGDATABASE);
   deriva(`ALTER ROLE ${role} SET synchronous_commit='off'`,
    `ALTER ROLE ${role} RESET synchronous_commit`,'W9_PG_DURABILIDADE');
   pg('-c',`ALTER DATABASE ${banco} SET synchronous_commit='off'`);
   try{
    assert.throws(()=>openPostgres(dsn),e=>e.code==='W9_PG_DURABILIDADE');
    assert.throws(()=>openPostgres(admin.href,{administrativo:true}),e=>e.code==='W9_PG_DURABILIDADE');
   }finally{pg('-c',`ALTER DATABASE ${banco} RESET synchronous_commit`);}
   const duravel=openPostgres(dsn);
   try{
    assert.equal(duravel.prepare("SELECT current_setting('synchronous_commit') AS valor").get().valor,'on');
    pg('-c',`ALTER ROLE ${role} SET synchronous_commit='off'`);
    await esperar(11500);
    assert.throws(()=>duravel.prepare('SELECT 1 AS ok').get(),e=>e.code==='W9_PG_DURABILIDADE');
    assert.throws(()=>duravel.prepare('SELECT 1 AS ok').get(),e=>e.code==='W9_PG_INDISPONIVEL');
   }finally{duravel.close();pg('-c',`ALTER ROLE ${role} RESET synchronous_commit`);}
   const tentativa=openPostgres(dsn),marcador='durabilidade-'+randomBytes(8).toString('hex');
   try{
    assert.throws(()=>transaction(tentativa,()=>{
     tentativa.prepare('INSERT INTO tentativa_login(chave,desde,quantidade) VALUES(?,?,?)').run(marcador,Date.now(),1);
     tentativa.prepare("SELECT set_config('synchronous_commit','off',true)").get();
    }),e=>e.code==='W9_PG_DURABILIDADE'||e instanceof AggregateError&&e.errors.some(x=>x.code==='W9_PG_DURABILIDADE'));
   }finally{tentativa.close();}
   const conferir=openPostgres(dsn);
   try{assert.equal(conferir.prepare('SELECT count(*) AS n FROM tentativa_login WHERE chave=?').get(marcador).n,0);}
   finally{conferir.close();}
   // ALTER SYSTEM é restrito ao serviço descartável explicitamente criado pelo CI.
   if(process.env.W9_PG_CI_CLUSTER_DISPOSABLE==='1'){
    assert.equal(process.env.GITHUB_ACTIONS,'true');
    assert.equal(process.env.PGDATABASE,'w9_test_ci');
    assert.equal(process.env.PGUSER,'w9_ci');
    async function aguardarGuc(nome,valor){
     const limite=Date.now()+10000;
     while(Date.now()<limite){
      if(pg('-c','SHOW '+nome)===valor)return;
      await esperar(100);
     }
     throw Error('Reload de configuração descartável não confirmado: '+nome);
    }
    for(const nome of ['fsync','full_page_writes']){
     assert.equal(pg('-c','SHOW '+nome),'on');
     assert.equal(pg('-c',`SELECT count(*) FROM pg_settings WHERE name='${nome}' AND sourcefile LIKE '%postgresql.auto.conf'`),'0');
     pg('-c',`ALTER SYSTEM SET ${nome}='off'`);
     try{
      assert.equal(pg('-c','SELECT pg_reload_conf()'),'t');
      await aguardarGuc(nome,'off');
      assert.throws(()=>openPostgres(dsn),e=>e.code==='W9_PG_DURABILIDADE');
      assert.throws(()=>openPostgres(admin.href,{administrativo:true}),e=>e.code==='W9_PG_DURABILIDADE');
     }finally{
      pg('-c','ALTER SYSTEM RESET '+nome);
      assert.equal(pg('-c','SELECT pg_reload_conf()'),'t');
      await aguardarGuc(nome,'on');
     }
    }
    console.log('Durabilidade PostgreSQL: fsync e full_page_writes divergentes recusados no cluster isolado');
   }
   console.log('Durabilidade PostgreSQL: ROLE, DATABASE, reconexão e rollback antes de COMMIT validados');

  await validarRuntimePostgres({secret,key,primeira:a.id,segunda:b.id,tokenAntigo:token,dados,dsn});
   await validarSupervisor({dsn,secret,papel:papel.user});
   // Exercita os entrypoints reais com credenciais do proprietário, sem publicar PIN.
   const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PG[A-Z_]+$/.test(k)
    &&!['DATABASE_URL','W9_DB','W9_MODO'].includes(k))),
    W9_DB_BACKEND:'postgresql',W9_PG_DEMO:'1',W9_DATABASE_URL:admin.href};
   const cli=(...args)=>JSON.parse(execFileSync(process.execPath,args,{env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000}));
   assert.equal(cli('src/vincular-chave.js','demo','a1',key.spki,key.fingerprint).repeticao,true);
   const pinNovo=cli('src/reemitir-pin.js','demo','a2');
   assert.match(pinNovo.pin,/^\d{6}$/);
   assert.ok(pinNovo.sessoes_revogadas>=1);
   console.log('CLIs administrativas PostgreSQL: vínculo idempotente e reemissão de PIN com revogação aprovados');
   await validarSyncPostgres({dsn,secret});
 }finally{papel.close();}
}finally{if(app?.listening)await new Promise(r=>app.close(r));db?.close();rmSync(dir,{recursive:true,force:true});}
