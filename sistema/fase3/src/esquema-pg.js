// Fase 3 no runtime PostgreSQL da fase 1 (schema próprio w9_fase3, sql/fase3-postgres.sql). Mesmo modelo da fase 2:
// o runtime só executa DML; ao montar, a fase 3 MEDE o schema aplicado contra o manifesto versionado
// (sql/schema-fase3-postgres-v2.json) e recusa o banco se divergir. As consultas de medição são as da fase 2, apontadas
// para w9_fase3.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CONSULTAS as CONSULTAS_F2 } from '../../fase2/src/esquema-pg.js';

export const SCHEMA = 'w9_fase3';
export const MANIFESTO = JSON.parse(readFileSync(new URL('../sql/schema-fase3-postgres-v2.json', import.meta.url), 'utf8'));
export const CONSULTAS = Object.fromEntries(Object.entries(CONSULTAS_F2).map(([k, v]) => {
  const sql = v.replaceAll("'w9_fase2'", "'" + SCHEMA + "'");
  if (sql === v) throw Error('Consulta de medição da fase 2 sem o nome do schema: ' + k);
  return [k, sql];
}));
const CONSULTA_DATA_API = `SELECT r.rolname, has_schema_privilege(r.oid, '${SCHEMA}', 'USAGE') uso
  FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','authenticator') ORDER BY r.rolname`;

const erro = (code, message) => Object.assign(new Error(message), { code, status: 503 });

export function medirSchemaFase3(db) {
  const partes = {};
  for (const [nome, sql] of Object.entries(CONSULTAS)) partes[nome] = createHash('sha256').update(JSON.stringify(db.prepare(sql).all())).digest('hex');
  return partes;
}

export function verificarSchemaFase3(db) {
  if (db?.backend !== 'postgresql') throw erro('W9_FASE3_BACKEND', 'verificarSchemaFase3 exige PostgreSQL');
  const major = Math.floor(Number(db.prepare("SELECT current_setting('server_version_num') AS v").get().v) / 10000);
  const esperado = MANIFESTO.postgresql[major];
  if (!esperado) throw erro('W9_FASE3_PG_VERSAO', `PostgreSQL ${major} sem manifesto da fase 3`);
  if (Number(db.prepare("SELECT count(*) AS n FROM pg_namespace WHERE nspname = 'w9_fase3'").get().n) !== 1)
    throw erro('W9_FASE3_SCHEMA_AUSENTE', 'Schema w9_fase3 ausente: aplique sql/fase3-postgres.sql e sql/fase3-permissoes-runtime.sql');
  for (const [nome, hash] of Object.entries(medirSchemaFase3(db))) {
    if (esperado[nome] !== hash) throw erro('W9_FASE3_SCHEMA_' + nome.toUpperCase(), 'Schema w9_fase3 diverge do manifesto: ' + nome);
  }
  for (const r of db.prepare(CONSULTA_DATA_API).all()) if (r.uso === true) throw erro('W9_FASE3_DATA_API', 'Papel da Data API com acesso a w9_fase3: ' + r.rolname);
  return { major, schema: SCHEMA };
}

// Adaptação do SQL da fase 3 ao PostgreSQL, em um único ponto (o SQL das regras continua idêntico nos dois backends):
//  * tabelas f3_* qualificadas com w9_fase3 (o runtime fixa search_path=pg_catalog,w9_avaliacao);
//  * rowid -> seq (coluna identity das tabelas que o código ordena por ordem de inclusão);
//  * arquivo (Buffer) vai como texto base64 e a coluna conteudo volta como Buffer.
export function adaptadorPg(tabelas) {
  const nomes = new RegExp('\\b(' + [...tabelas].sort((a, b) => b.length - a.length).join('|') + ')\\b', 'g');
  const qualificar = sql => sql.replace(nomes, SCHEMA + '.$1').replace(/\bf3_criar_conta_(entidade|portaria)\b/g, SCHEMA + '.f3_criar_conta_$1').replace(/\browid\b/g, 'seq');
  const param = v => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v);
  const linha = r => (r && typeof r.conteudo === 'string' ? { ...r, conteudo: Buffer.from(r.conteudo, 'base64') } : r);
  return { qualificar, preparar: (alvo, sql) => {
    const st = alvo.prepare(qualificar(sql));
    return { get: (...a) => linha(st.get(...a.map(param))), all: (...a) => st.all(...a.map(param)).map(linha), run: (...a) => st.run(...a.map(param)) };
  } };
}
