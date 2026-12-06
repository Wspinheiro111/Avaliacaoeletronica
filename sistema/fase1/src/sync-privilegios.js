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
}
