// Verificação do schema w9_fase2 no runtime PostgreSQL (D1). O runtime só executa DML: a fase 2 não cria nem
// altera objetos. Ela MEDE o schema aplicado por sql/fase2-postgres.sql e recusa o banco se divergir do
// manifesto versionado (sql/schema-fase2-postgres-v3.json), da mesma forma que a fase 1 faz com w9_avaliacao.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SCHEMA = 'w9_fase2';
export const TABELAS = ['f2_config_evento', 'f2_revisao_acao', 'f2_liberacao', 'f2_tablado', 'f2_reabertura', 'f2_ficha_versao', 'f2_tpo_decisao'];
export const MANIFESTO = JSON.parse(readFileSync(new URL('../sql/schema-fase2-postgres-v3.json', import.meta.url), 'utf8'));

const S = `'${SCHEMA}'`;
const PRIV_TABELA = "ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','SELECT WITH GRANT OPTION','INSERT WITH GRANT OPTION','UPDATE WITH GRANT OPTION','DELETE WITH GRANT OPTION','TRUNCATE WITH GRANT OPTION','REFERENCES WITH GRANT OPTION','TRIGGER WITH GRANT OPTION']";

// Cada consulta devolve linhas deterministicamente ordenadas; o hash é do JSON das linhas.
export const CONSULTAS = {
  tabelas: `SELECT c.relname, c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity, c.relreplident, c.reloptions
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${S} AND c.relkind IN ('r','p','v','m','f','S') ORDER BY c.relname COLLATE "C"`,
  colunas: `SELECT c.relname, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod) tipo, a.attnotnull, a.attidentity, a.attgenerated,
      co.collname, pg_get_expr(d.adbin, d.adrelid) padrao
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    LEFT JOIN pg_collation co ON co.oid = a.attcollation
    WHERE n.nspname = ${S} AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname COLLATE "C", a.attnum`,
  restricoes: `SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) definicao, k.convalidated
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${S} ORDER BY c.relname COLLATE "C", k.conname COLLATE "C"`,
  indices: `SELECT c.relname, pg_get_indexdef(c.oid) definicao, i.indisvalid, i.indisready, i.indislive
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${S} ORDER BY c.relname COLLATE "C"`,
  // P2-006-02: propriedades estruturais das sequências de identidade (seq define a ordem cronológica dos registros).
  // Não inclui o valor corrente (muda a cada INSERT); inclui tipo, início, incremento, limites, cache, ciclo e a coluna dona.
  sequencias: `SELECT c.relname, c.relpersistence, format_type(s.seqtypid, NULL) tipo, s.seqstart::text seqstart, s.seqincrement::text seqincrement, s.seqmin::text seqmin, s.seqmax::text seqmax, s.seqcache::text seqcache, s.seqcycle,
      (SELECT string_agg(t.relname || '.' || a.attname || ':' || d.deptype::text, ',' ORDER BY t.relname, a.attname)
         FROM pg_depend d JOIN pg_class t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
        WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('i','a')) dona
    FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${S} ORDER BY c.relname COLLATE "C"`,
  gatilhos: `SELECT c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) definicao
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${S} AND NOT t.tgisinternal ORDER BY c.relname COLLATE "C", t.tgname COLLATE "C"`,
  funcoes: `SELECT p.proname, pg_get_function_identity_arguments(p.oid) args, pg_get_functiondef(p.oid) definicao, p.prosecdef
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ${S} ORDER BY p.proname COLLATE "C", pg_get_function_identity_arguments(p.oid) COLLATE "C"`,
  // Sem nenhum privilégio para PUBLIC: lista vazia.
  publico: `SELECT 'tabela' tipo, c.relname objeto, a.privilege_type
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
      WHERE n.nspname = ${S} AND a.grantee = 0
    UNION ALL SELECT 'schema', n.nspname, a.privilege_type FROM pg_namespace n, aclexplode(n.nspacl) a WHERE n.nspname = ${S} AND a.grantee = 0
    UNION ALL SELECT 'funcao', p.proname, a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) a
      WHERE n.nspname = ${S} AND a.grantee = 0
    ORDER BY 1, 2, 3`,
  acesso: `SELECT has_schema_privilege(current_user, ${S}, 'USAGE') uso, has_schema_privilege(current_user, ${S}, 'CREATE') criacao`,
  privilegios_tabelas: `SELECT c.relname, p.acao, has_table_privilege(c.oid, p.acao) permitido
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN unnest(${PRIV_TABELA}) p(acao)
    WHERE n.nspname = ${S} AND c.relkind = 'r' ORDER BY c.relname COLLATE "C", p.acao COLLATE "C"`,
  privilegios_colunas: `SELECT c.relname, a.attname, p.acao, has_column_privilege(c.oid, a.attnum, p.acao) permitido
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
    CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(acao)
    WHERE n.nspname = ${S} AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname COLLATE "C", a.attnum, p.acao COLLATE "C"`,
  privilegios_sequencias: `SELECT c.relname, p.acao, has_sequence_privilege(c.oid, p.acao) permitido
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN unnest(ARRAY['USAGE','SELECT','UPDATE','USAGE WITH GRANT OPTION','SELECT WITH GRANT OPTION','UPDATE WITH GRANT OPTION']) p(acao)
    WHERE n.nspname = ${S} AND c.relkind = 'S' ORDER BY c.relname COLLATE "C", p.acao COLLATE "C"`,
  privilegios_funcoes: `SELECT p.proname, has_function_privilege(p.oid, 'EXECUTE') executa, has_function_privilege(p.oid, 'EXECUTE WITH GRANT OPTION') delega
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ${S} ORDER BY p.proname COLLATE "C"`,
};

// Papéis da Data API do Supabase nunca podem enxergar o schema (verificação por valor, não por hash,
// porque esses papéis não existem num PostgreSQL comum).
const CONSULTA_DATA_API = `SELECT r.rolname, has_schema_privilege(r.oid, ${S}, 'USAGE') uso
  FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','authenticator') ORDER BY r.rolname`;

const erro = (code, message) => Object.assign(new Error(message), { code, status: 503 });

export function medirSchemaFase2(db) {
  const partes = {};
  for (const [nome, sql] of Object.entries(CONSULTAS)) {
    const linhas = db.prepare(sql).all();
    partes[nome] = createHash('sha256').update(JSON.stringify(linhas)).digest('hex');
  }
  return partes;
}

export function verificarSchemaFase2(db) {
  if (db?.backend !== 'postgresql') throw erro('W9_FASE2_BACKEND', 'verificarSchemaFase2 exige PostgreSQL');
  const major = Math.floor(Number(db.prepare("SELECT current_setting('server_version_num') AS v").get().v) / 10000);
  const esperado = MANIFESTO.postgresql[major];
  if (!esperado) throw erro('W9_FASE2_PG_VERSAO', `PostgreSQL ${major} sem manifesto da fase 2`);
  const existe = db.prepare("SELECT count(*) AS n FROM pg_namespace WHERE nspname = 'w9_fase2'").get().n;
  if (Number(existe) !== 1) throw erro('W9_FASE2_SCHEMA_AUSENTE', 'Schema w9_fase2 ausente: aplique sql/fase2-postgres.sql e sql/fase2-permissoes-runtime.sql');
  const atual = medirSchemaFase2(db);
  for (const [nome, hash] of Object.entries(atual)) {
    if (esperado[nome] !== hash) throw erro('W9_FASE2_SCHEMA_' + nome.toUpperCase(), 'Schema w9_fase2 diverge do manifesto: ' + nome);
  }
  for (const r of db.prepare(CONSULTA_DATA_API).all()) {
    if (r.uso === true) throw erro('W9_FASE2_DATA_API', 'Papel da Data API com acesso a w9_fase2: ' + r.rolname);
  }
  return { major, schema: SCHEMA, tabelas: TABELAS };
}
