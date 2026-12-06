// Verificação efetiva da credencial central. Nunca executar migração por este caminho.
// Um LOGIN dedicado não pode possuir o schema, tabelas ou funções, herdar papéis,
// ignorar RLS, criar papéis ou bancos, ou modificar o diário replicado.
const fail=()=>{throw Object.assign(Error('Credencial central não atende ao perfil de ingestão restrito'),{code:'W9_SYNC_PRIVILEGIOS'});};
export async function verificarPapelCentral(client){
 const {rows:[r]}=await client.query(
  "SELECT current_user=session_user AS identidade, " +
  "p.rolcanlogin AND NOT (p.rolsuper OR p.rolbypassrls OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication) AS restrito, " +
  "NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=p.oid) AS sem_membros, " +
  "NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='w9_sync' AND n.nspowner=p.oid) AS sem_schema, " +
  "NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_sync' AND c.relowner=p.oid) AS sem_objetos, " +
  "NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='w9_sync' AND f.proowner=p.oid) AS sem_funcoes, " +
  "has_schema_privilege(current_user,'w9_sync','USAGE') AND NOT has_schema_privilege(current_user,'w9_sync','CREATE') AS schema_ok, " +
  "NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_sync' AND c.relkind IN ('r','p') AND (NOT c.relrowsecurity OR has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,TRIGGER,REFERENCES'))) AS tabelas_ok, " +
  "NOT has_any_column_privilege(current_user,'w9_sync.evento','UPDATE') AND NOT has_any_column_privilege(current_user,'w9_sync.quarentena','UPDATE') AS diario_ok, " +
  "NOT has_any_column_privilege(current_user,'w9_sync.autoridade','INSERT') " +
  "AND NOT EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='w9_sync.autoridade'::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attname NOT IN ('seq','audit_id','hash','bloqueada') AND has_column_privilege(current_user,a.attrelid,a.attnum,'UPDATE')) AS autoridade_ok " +
  "FROM pg_roles p WHERE p.rolname=current_user");
 if(!r||Object.values(r).some(v=>v!==true))fail();
 await verificarIsolamentoCentral(client);
}

// Valida o contrato de políticas, não apenas a flag RLS. A normalização remove
// somente formatação do deparser; as expressões esperadas contêm apenas AND.
const norm=v=>typeof v==='string'?v.replace(/\bw9_sync\./g,'').replace(/[\s()]/g,'').toLowerCase():null;
const autoridade='papel = CURRENT_USER';
const propria=t=>`EXISTS (SELECT 1 FROM autoridade a WHERE a.org = ${t}.org AND a.evento = ${t}.evento AND a.papel = CURRENT_USER)`;
const esperadas={
 autoridade:[autoridade,autoridade],
 evento:[propria('evento'),propria('evento').slice(0,-1)+' AND a.epoca = evento.epoca AND a.ativa AND NOT a.bloqueada)'],
 quarentena:[propria('quarentena'),propria('quarentena')]
};
export async function verificarIsolamentoCentral(client){
 const {rows}=await client.query("SELECT tablename,policyname,permissive,roles::text AS roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='w9_sync'");
 if(rows.length!==3)fail();
 const vistos=new Set();
 for(const p of rows){
  const esperado=esperadas[p.tablename];
  if(!esperado||vistos.has(p.tablename)||p.policyname!==p.tablename+'_propria'&&p.policyname!==p.tablename+'_proprio'||p.permissive!=='PERMISSIVE'||p.roles!=='{public}'||p.cmd!=='ALL'||norm(p.qual)!==norm(esperado[0])||norm(p.with_check)!==norm(esperado[1]))fail();
  vistos.add(p.tablename);
 }
 const {rows:[r]}=await client.query(`SELECT
 NOT EXISTS(SELECT 1 FROM pg_roles p WHERE p.rolname IN ('anon','authenticated','service_role') AND
 (has_schema_privilege(p.oid,'w9_sync','USAGE,CREATE') OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_sync' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(p.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(p.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))) AS api_roles,
 NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('w9_sync','information_schema','pg_catalog') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','f') AND has_schema_privilege(current_user,n.oid,'USAGE') AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS sem_acesso_alheio,
 (SELECT count(*)=3 AND bool_and(t.tgenabled IN ('O','A')) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='w9_sync' AND NOT t.tgisinternal AND (c.relname,t.tgname) IN (('evento','ordem_evento'),('evento','evento_confirmado'),('autoridade','cursor_autoridade'))) AS gatilhos_ok`);
 if(!r||Object.values(r).some(v=>v!==true))fail();
}
