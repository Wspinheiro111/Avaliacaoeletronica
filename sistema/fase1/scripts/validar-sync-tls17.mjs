// Exercita a mesma ingestão em PostgreSQL 17 com TLS verificado, sem Supabase remoto.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {pg,bancoDescartavel,papelRuntime} from './postgres-fixture.mjs';
import {ingerir} from '../src/sync-central.js';
import {verificarPapelCentral} from '../src/sync-privilegios.js';
import {ZERO,validarEnvelope} from '../src/sync-outbox.js';
import {sha256} from '../src/seguranca-registros.js';
import driver from 'pg';
import {validarAssinaturaCentralPg} from './validar-assinatura-central-pg.mjs';
import {validarCliSyncTls} from './validar-cli-sync-tls.mjs';

bancoDescartavel();
assert.equal(pg('-c',"SELECT current_setting('server_version_num')::int/10000"),'17');
assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_sync'"),'0');
assert.equal(pg('-c','SHOW ssl'),'on');
const ca=readFileSync(process.env.W9_TEST_TLS_CA,'utf8');
let a,b,one,two,schemaCriado=false;
const papeisAssinatura=[];
const conectar=async(role,options={})=>{
 const c=new driver.Client({connectionString:role.dsn().href,ssl:{ca,rejectUnauthorized:true,servername:'localhost'},connectionTimeoutMillis:5000,statement_timeout:5000,...options});
 try{await c.connect();return c;}catch(e){await c.end().catch(()=>{});throw e;}
};
function envelope({org='org-tls-a',evento='evento-tls-a',seq=1,auditId=1,anterior=ZERO,epoca=1}={}){
 const tipo='provisionar_demo',alvo=evento,ator='coord-tls',em='2026-12-05T12:00:00.000Z',antes=null;
 const regulamento='reg-tls',versaoRegulamento='teste-1';
 const depois=JSON.stringify({org_id:org,regulamento_id:regulamento,versao:versaoRegulamento});
 const e={esquema:1,org,evento,epoca,seq,auditId,anterior,hashOrigem:sha256(JSON.stringify([auditId,evento,ator,tipo,alvo,antes,depois,em])),tipo,alvo,ator,em,regulamento,versaoRegulamento,versao:null,antes,depois,registro:null};
 const corpo=JSON.stringify(Object.fromEntries(Object.entries(e).sort(([x],[y])=>x<y?-1:x>y?1:0)));
 const env={corpo,hash:sha256(corpo)};validarEnvelope(env);return env;
}
try{
 a=papelRuntime();b=papelRuntime();
 pg('-f',fileURLToPath(new URL('../sql/sync-central.sql',import.meta.url)));schemaCriado=true;
 for(const role of [a,b])pg('-v','sync_role='+role.user,'-f',fileURLToPath(new URL('../sql/sync-central-permissoes.sql',import.meta.url)));
 pg('-c',"INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('org-tls-a','evento-tls-a',1,'"+a.user+"','reg-tls','teste-1'),('org-tls-b','evento-tls-b',1,'"+b.user+"','reg-tls','teste-1')");
 await assert.rejects(()=>conectar(a,{ssl:{rejectUnauthorized:true}}),e=>['DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(e.code));
 await assert.rejects(()=>conectar(a,{ssl:{ca,rejectUnauthorized:true,servername:'nome-incorreto.invalid'}}),e=>e.code==='ERR_TLS_CERT_ALTNAME_INVALID');
 one=await conectar(a);two=await conectar(b);
 for(const c of [one,two]){
  const {rows:[r]}=await c.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
  assert.equal(r.ssl,true);assert.match(r.version,/^TLSv1\.[23]$/);
 }
 const event=envelope();
 await verificarPapelCentral(one);await verificarPapelCentral(two);
 const admin=new driver.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),database:process.env.PGDATABASE,user:process.env.PGUSER,password:process.env.PGPASSWORD,ssl:{ca,rejectUnauthorized:true,servername:'localhost'}});
 await admin.connect();
 try{await assert.rejects(()=>ingerir(admin,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{await admin.end();}
 pg('-c','GRANT UPDATE ON w9_sync.evento TO '+a.user);
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','REVOKE UPDATE ON w9_sync.evento FROM '+a.user);}
 pg('-c','ALTER ROLE '+a.user+' BYPASSRLS');
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','ALTER ROLE '+a.user+' NOBYPASSRLS');}
 pg('-c','GRANT '+b.user+' TO '+a.user);
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','REVOKE '+b.user+' FROM '+a.user);}
 pg('-c','CREATE POLICY drift ON w9_sync.evento USING(true)');
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','DROP POLICY drift ON w9_sync.evento');}
 pg('-c','ALTER POLICY evento_proprio ON w9_sync.evento USING (true)');
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c',"ALTER POLICY evento_proprio ON w9_sync.evento USING(EXISTS(SELECT 1 FROM w9_sync.autoridade a WHERE a.org=evento.org AND a.evento=evento.evento AND a.papel=current_user))");}
 pg('-c','CREATE TABLE public.w9_alheio(id int); GRANT SELECT ON public.w9_alheio TO '+a.user);
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','DROP TABLE public.w9_alheio');}
 pg('-c','GRANT USAGE ON SCHEMA w9_sync TO anon');
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','REVOKE USAGE ON SCHEMA w9_sync FROM anon');}
 pg('-c','ALTER TABLE w9_sync.evento DISABLE TRIGGER ordem_evento');
 try{await assert.rejects(()=>ingerir(one,event),e=>e.code==='W9_SYNC_PRIVILEGIOS');}finally{pg('-c','ALTER TABLE w9_sync.evento ENABLE TRIGGER ordem_evento');}
 await verificarPapelCentral(one);
 assert.deepEqual(await ingerir(two,event),{status:'negado',codigo:'AUTORIDADE'});
 const ack=await ingerir(one,event);
 assert.equal(ack.status,'confirmado');assert.equal(ack.hash,event.hash);
 assert.equal((await ingerir(one,event)).repeticao,true);
 const second=envelope({org:'org-tls-b',evento:'evento-tls-b'});
 assert.equal((await ingerir(two,second)).status,'confirmado');
 for(const [client,expected] of [[one,event],[two,second]]){
  const {rows}=await client.query('SELECT corpo,hash FROM w9_sync.evento');
  assert.deepEqual(rows,[expected]);
 }
 const gap=envelope({seq:3,auditId:3,anterior:event.hash});
 assert.deepEqual(await ingerir(one,gap),{status:'conflito',codigo:'LACUNA'});
 await assert.rejects(()=>one.query('UPDATE w9_sync.autoridade SET bloqueada=false'),e=>e.code==='23514');
 for(const role of ['anon','authenticated','service_role']){
  // Os papéis simulam os papéis da plataforma no cluster descartável.
  assert.equal(pg('-c',"SELECT has_schema_privilege('"+role+"','w9_sync','USAGE')"),'f');
  assert.equal(pg('-c',"SELECT has_table_privilege('"+role+"','w9_sync.evento','SELECT')"),'f');
 }
 await validarAssinaturaCentralPg(conectar,papeisAssinatura);
 await validarCliSyncTls(papeisAssinatura);
 console.log('PostgreSQL 17/TLS: CA confiável e identidade verificada, certificado não confiável e hostname incorreto recusados; RLS, recusa de papel excessivamente privilegiado, idempotência e quarentena aprovados');
}finally{
 await Promise.allSettled([one?.end(),two?.end()]);
 if(schemaCriado)pg('-c','DROP SCHEMA w9_sync CASCADE');
 a?.close();b?.close();for(const role of papeisAssinatura)role.close();
}
