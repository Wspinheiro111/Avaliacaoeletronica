// Teste destrutivo SOMENTE em banco descartável dedicado (PGDATABASE=w9_test_*, W9_PG_TEST_DISPOSABLE=1), jamais em produção.
// Migração v9 no PostgreSQL (perfil 'portaria'): ida e volta entre os manifestos v8 e v9, com dados, e recusas.
//   1. snapshot SQLite v9 exportado confere com sql/schema-postgres-v9.json;
//   2. a reversão leva o schema exatamente ao manifesto v8 (o que está hoje em produção) e 'portaria' é recusado;
//   3. a migração leva de volta exatamente ao v9, sem mudar nenhuma linha, e 'portaria' passa a ser aceito;
//   4. migração repetida, reversão com conta de portaria e CHECK adulterado são recusados sem alterar nada;
//   5. o runtime da fase 1 abre o banco migrado (confere o manifesto v9) e a conta de portaria entra.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import pgDriver from 'pg';
import {openDb,seedDemo,passwordHash} from '../src/fase1-db.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {medirSchema} from '../src/postgres-schema.js';
import {openPostgres} from '../src/postgres-db.js';
import {createApp} from '../src/server.js';
import {catalogoSintetico} from './catalogo-sintetico.mjs';
import {bancoDescartavel,papelRuntime,pg} from './postgres-fixture.mjs';

const arquivo=n=>fileURLToPath(new URL('../sql/'+n,import.meta.url));
const V9=JSON.parse(readFileSync(arquivo('schema-postgres-v9.json'))).postgresql['16'];
// Manifesto v8 (código anterior à v9): igual ao v9 exceto o hash de restrições.
const V8={...V9,restricoes:'3f72ebb44db2bae859b9c1459f7f9db2ad9f7209929dcededddf576be3a2c9b0'};
const falha=(...a)=>{try{pg(...a);}catch{return true;}return false;};

bancoDescartavel();
assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_avaliacao'"),'0','Schema já existe; não será sobrescrito');
const dir=mkdtempSync(join(tmpdir(),'w9-v9-pg-')),file=join(dir,'demo.sqlite'),out=join(dir,'snapshot.sql'),secret=randomBytes(32).toString('hex');
let papel,client,db,app;
const medir=async()=>medirSchema(client);
const linhas=()=>pg('-c',"SELECT string_agg(id||':'||perfil||':'||hash,',' ORDER BY id) FROM w9_avaliacao.usuario");
try{
 const local=openDb(file);seedDemo(local,catalogoSintetico(),['112233','223344','334455']);local.close();
 exportarPostgres(file,out,secret);pg('-f',out);
 papel=papelRuntime();papel.grants();
 client=new pgDriver.Client({connectionString:papel.dsn().href,options:'-c search_path=pg_catalog,w9_avaliacao,pg_temp -c standard_conforming_strings=on'});
 await client.connect();
 assert.deepEqual(await medir(),V9,'snapshot v9 exportado confere com o manifesto v9');
 const antes=linhas();

 pg('-f',arquivo('migracao-v9-reverter.sql'));
 assert.deepEqual(await medir(),V8,'reversão volta exatamente ao manifesto v8');
 assert.ok(falha('-c',"INSERT INTO w9_avaliacao.usuario VALUES('p0','demo','P','p0','x','portaria',NULL)"),'v8 recusa portaria');
 assert.ok(falha('-f',arquivo('migracao-v9-reverter.sql')),'reversão repetida é recusada');
 assert.deepEqual(await medir(),V8);

 pg('-f',arquivo('migracao-v9-perfil-portaria.sql'));
 assert.deepEqual(await medir(),V9,'migração leva exatamente ao manifesto v9');
 assert.equal(linhas(),antes,'nenhuma linha de usuario muda');
 assert.ok(falha('-f',arquivo('migracao-v9-perfil-portaria.sql')),'migração repetida é recusada');
 assert.ok(falha('-c',"INSERT INTO w9_avaliacao.usuario VALUES('x1','demo','X','x1','x','fiscal',NULL)"),'perfil desconhecido continua recusado');
 pg('-c',`INSERT INTO w9_avaliacao.usuario VALUES('p1','demo','Portaria 1','portaria1','${passwordHash('445566')}','portaria',NULL)`);
 assert.ok(falha('-f',arquivo('migracao-v9-reverter.sql')),'reversão com conta de portaria é recusada');
 assert.deepEqual(await medir(),V9,'recusas não alteram o schema');

 // CHECK adulterado: a migração não o sobrescreve.
 pg('-c',"BEGIN; ALTER TABLE w9_avaliacao.usuario DROP CONSTRAINT usuario_perfil_check; ALTER TABLE w9_avaliacao.usuario ADD CONSTRAINT usuario_perfil_check CHECK (perfil IN ('avaliador','coordenador','revisor','entidade','telao','portaria','fiscal')); COMMIT;");
 assert.ok(falha('-f',arquivo('migracao-v9-perfil-portaria.sql')));
 assert.ok(falha('-f',arquivo('migracao-v9-reverter.sql')));
 pg('-c',"BEGIN; ALTER TABLE w9_avaliacao.usuario DROP CONSTRAINT usuario_perfil_check; ALTER TABLE w9_avaliacao.usuario ADD CONSTRAINT usuario_perfil_check CHECK (perfil IN ('avaliador','coordenador','revisor','entidade','telao','portaria')); COMMIT;");
 assert.deepEqual(await medir(),V9);

 db=openPostgres(papel.dsn().href);
 app=createApp({db,secret});await new Promise(r=>app.listen(0,'127.0.0.1',r));
 const r=await fetch(`http://127.0.0.1:${app.address().port}/api/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({evento:'demo',login:'portaria1',pin:'445566'})});
 assert.equal(r.status,200);const s=await r.json();assert.equal(s.perfil,'portaria');
 const p=await fetch(`http://127.0.0.1:${app.address().port}/api/planilhas`,{headers:{Authorization:'Bearer '+s.token}});
 assert.equal(p.status,403);
 console.log('Migração v9 PostgreSQL: v9 → v8 → v9 exatos, linhas preservadas, recusas sem efeito, runtime abre e portaria entra sem acesso à avaliação');
}finally{
 if(app)await new Promise(r=>app.close(r));
 db?.close?.();
 await client?.end();
 papel?.close();
 rmSync(dir,{recursive:true,force:true});
}
