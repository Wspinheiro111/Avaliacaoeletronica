// Gera referência a partir da exportação canônica do SQLite, em PostgreSQL 16 descartável.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import pgDriver from 'pg';
import {openDb} from '../src/fase1-db.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {medirSchema} from '../src/postgres-schema.js';
import {bancoDescartavel,papelRuntime,pg} from './postgres-fixture.mjs';

bancoDescartavel();
assert.equal(pg('-c',"SELECT count(*) FROM pg_namespace WHERE nspname='w9_avaliacao'"),'0');
const major=Math.floor(Number(pg('-c','SHOW server_version_num'))/10000);
assert.equal(major,16);
const dir=mkdtempSync(join(tmpdir(),'w9-manifesto-'));
const sqlite=join(dir,'schema.sqlite');
const snapshot=join(dir,'schema.sql');
let papel,client;
try{
 openDb(sqlite).close();
 exportarPostgres(sqlite,snapshot,randomBytes(32).toString('hex'));
 pg('-f',snapshot);
 papel=papelRuntime();
 papel.grants();
 client=new pgDriver.Client({connectionString:papel.dsn().href,
  options:'-c search_path=pg_catalog,w9_avaliacao,pg_temp -c standard_conforming_strings=on'});
 await client.connect();
 const hashes=await medirSchema(client);
 console.log(JSON.stringify({schema:8,postgresql:{[major]:hashes}},null,2));
}finally{
 await client?.end();
 papel?.close();
 rmSync(dir,{recursive:true,force:true});
}
