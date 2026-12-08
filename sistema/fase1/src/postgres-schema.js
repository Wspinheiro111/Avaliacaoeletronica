import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const manifesto=JSON.parse(readFileSync(new URL('../sql/schema-postgres-v8.json',import.meta.url)));
const queries={
 tabelas:`SELECT c.relname,c.relkind,c.relpersistence,c.relrowsecurity,c.relforcerowsecurity,
   c.relreplident,c.reloptions, pg_get_partkeydef(c.oid) particao
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname COLLATE "C"`,
 colunas:`SELECT c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) tipo,
   a.attnotnull,a.attidentity,a.attgenerated,co.collname,pg_get_expr(d.adbin,d.adrelid) padrao
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_attribute a ON a.attrelid=c.oid
  LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  LEFT JOIN pg_collation co ON co.oid=a.attcollation
  WHERE n.nspname='w9_avaliacao' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
  ORDER BY c.relname COLLATE "C",a.attnum`,
 restricoes:`SELECT c.relname,k.conname,pg_get_constraintdef(k.oid) definicao,k.convalidated
  FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY c.relname COLLATE "C",k.conname COLLATE "C"`,
 indices:`SELECT c.relname,pg_get_indexdef(c.oid) definicao,i.indisvalid,i.indisready,i.indislive
  FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY c.relname COLLATE "C"`,
 gatilhos:`SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) definicao
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' AND NOT t.tgisinternal ORDER BY c.relname COLLATE "C",t.tgname COLLATE "C"`,
 gatilhos_internos:`SELECT ns.nspname esquema,c.relname,k.conname,
   kn.nspname esquema_restricao,kc.relname tabela_restricao,k.contype,
   pn.nspname esquema_funcao,p.proname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace
  JOIN pg_constraint k ON k.oid=t.tgconstraint JOIN pg_class kc ON kc.oid=k.conrelid
  JOIN pg_namespace kn ON kn.oid=kc.relnamespace
  JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
  WHERE t.tgisinternal AND (ns.nspname='w9_avaliacao' OR kn.nspname='w9_avaliacao')
  ORDER BY ns.nspname COLLATE "C",c.relname COLLATE "C",kn.nspname COLLATE "C",
    kc.relname COLLATE "C",k.conname COLLATE "C",pn.nspname COLLATE "C",p.proname COLLATE "C",
    t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred`,
 funcoes:`SELECT p.proname,pg_get_function_identity_arguments(p.oid) args,pg_get_functiondef(p.oid) definicao
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY p.proname COLLATE "C",pg_get_function_identity_arguments(p.oid) COLLATE "C"`,
 sequencias:`SELECT c.relname,format_type(s.seqtypid,NULL) tipo,s.seqstart::text,s.seqincrement::text,
   s.seqmin::text,s.seqmax::text,s.seqcache::text,s.seqcycle
  FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY c.relname COLLATE "C"`,
 politicas:`SELECT c.relname,p.polname,p.polcmd,p.polpermissive,p.polroles,
   pg_get_expr(p.polqual,c.oid) filtro,pg_get_expr(p.polwithcheck,c.oid) checagem
  FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY c.relname COLLATE "C",p.polname COLLATE "C"`,
 acesso:`SELECT current_user=session_user identidade,
   NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) restrito,
   NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) sem_papel,
   has_database_privilege(current_database(),'CONNECT') conecta,
   NOT has_database_privilege(current_database(),'CREATE') sem_create_db,
   NOT has_database_privilege(current_database(),'TEMPORARY') sem_temporarias,
   NOT has_parameter_privilege('session_replication_role','SET') sem_desativar_gatilhos,
   has_schema_privilege('w9_avaliacao','USAGE') usa,
   NOT has_schema_privilege('w9_avaliacao','CREATE') sem_create_schema,
   NOT has_schema_privilege('public','CREATE') sem_create_public
  FROM pg_roles r WHERE r.rolname=current_user`,
 privilegios:`SELECT c.relname,p.acao,has_table_privilege(c.oid,p.acao) permitido
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER',
    'SELECT WITH GRANT OPTION','INSERT WITH GRANT OPTION','UPDATE WITH GRANT OPTION',
    'DELETE WITH GRANT OPTION','TRUNCATE WITH GRANT OPTION','REFERENCES WITH GRANT OPTION',
    'TRIGGER WITH GRANT OPTION']) p(acao)
  WHERE n.nspname='w9_avaliacao' AND c.relkind='r' ORDER BY c.relname COLLATE "C",p.acao COLLATE "C"`,
 privilegios_colunas:`SELECT c.relname,a.attname,p.acao,has_column_privilege(c.oid,a.attnum,p.acao) permitido
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_attribute a ON a.attrelid=c.oid
  CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES','SELECT WITH GRANT OPTION',
    'INSERT WITH GRANT OPTION','UPDATE WITH GRANT OPTION','REFERENCES WITH GRANT OPTION']) p(acao)
  WHERE n.nspname='w9_avaliacao' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
  ORDER BY c.relname COLLATE "C",a.attnum,p.acao COLLATE "C"`,
 privilegios_sequencias:`SELECT c.relname,p.acao,has_sequence_privilege(c.oid,p.acao) permitido
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN unnest(ARRAY['USAGE','SELECT','UPDATE','USAGE WITH GRANT OPTION',
    'SELECT WITH GRANT OPTION','UPDATE WITH GRANT OPTION']) p(acao)
  WHERE n.nspname='w9_avaliacao' AND c.relkind='S' ORDER BY c.relname COLLATE "C",p.acao COLLATE "C"`,
 privilegios_funcoes:`SELECT p.proname,has_function_privilege(p.oid,'EXECUTE') executa,
   has_function_privilege(p.oid,'EXECUTE WITH GRANT OPTION') delega
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='w9_avaliacao' ORDER BY p.proname COLLATE "C",pg_get_function_identity_arguments(p.oid) COLLATE "C"`
};

export async function medirSchema(client,{administrativo=false}={}){
 const partes={};
 for(const [nome,query] of Object.entries(queries)){
  if(administrativo&&(nome==='acesso'||nome.startsWith('privilegios')))continue;
  const {rows}=await client.query(query);
  if(nome==='acesso'&&(rows.length!==1||Object.values(rows[0]).some(permissao=>permissao!==true))){
   throw Object.assign(Error(),{code:'W9_SCHEMA_ACESSO'});
  }
  partes[nome]=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
 }
 return partes;
}

// Não basta a permissão: defaults de ROLE/DATABASE podem alterar o valor efetivo.
export async function verificarSessao(client){
 const {rows}=await client.query(`SELECT current_setting('session_replication_role') AS papel,
  current_setting('synchronous_commit') AS commit_sincrono,
  current_setting('fsync') AS fsync,
  current_setting('full_page_writes') AS paginas_completas`);
 if(rows.length!==1||rows[0].papel!=='origin')throw Object.assign(Error('Gatilhos referenciais não garantidos nesta sessão'),{code:'W9_SCHEMA_SESSAO',fatal:true});
 if(rows[0].commit_sincrono!=='on'||rows[0].fsync!=='on'||rows[0].paginas_completas!=='on')
  throw Object.assign(Error('Durabilidade PostgreSQL não garantida nesta sessão'),{code:'W9_PG_DURABILIDADE',fatal:true});
}

export async function verificarSchema(pool,major,administrativo){
 const esperado=manifesto.postgresql[major];
 if(!esperado)throw Object.assign(Error(),{code:'W9_PG_VERSION'});
 const client=await pool.connect();
 try{
  await verificarSessao(client);
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const atual=await medirSchema(client,{administrativo});
  for(const [nome,hash] of Object.entries(atual)){
   if(esperado[nome]!==hash)throw Object.assign(Error(),{code:'W9_SCHEMA_'+nome.toUpperCase()});
  }
 }finally{
  // A sessão de validação nunca é reaproveitada.
  client.release(true);
 }
}
