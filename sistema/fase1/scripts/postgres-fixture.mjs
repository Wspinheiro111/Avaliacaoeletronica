import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const pg=(...args)=>execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-qAt',...args],
 {encoding:'utf8',maxBuffer:32*1024*1024,timeout:30000}).trim();
export function bancoDescartavel(){
 assert.equal(process.env.W9_PG_TEST_DISPOSABLE,'1');
 assert.equal(process.env.PGHOST,'127.0.0.1');
 assert.match(process.env.PGDATABASE??'',/^w9_test_[a-z0-9_]{1,40}$/);
 assert.ok(!process.env.PGSERVICE&&!process.env.PGSERVICEFILE);
 assert.equal(pg('-c','SELECT current_database()'),process.env.PGDATABASE);
}

export function papelRuntime(){
 const user='w9_runtime_'+randomBytes(8).toString('hex');
 const password=randomBytes(32).toString('hex');
 try{
  execFileSync('psql',['-X','-v','ON_ERROR_STOP=1','-q'],{
   input:`CREATE ROLE "${user}" LOGIN PASSWORD '${password}';`,
   stdio:['pipe','ignore','ignore'],timeout:30000
  });
 }catch{throw Error('Criação do papel PostgreSQL de teste falhou');}
 function dsn(database=process.env.PGDATABASE){
  const url=new URL('postgresql://127.0.0.1:'+process.env.PGPORT+'/'+database);
  url.username=user;
  url.password=password;
  return url;
 }
 function grants(database=process.env.PGDATABASE){
  pg('-d',database,'-v','runtime_role='+user,
   '-f',fileURLToPath(new URL('../sql/permissoes-runtime.sql',import.meta.url)));
 }
 function close(){pg('-c',`DROP OWNED BY "${user}"; DROP ROLE "${user}"`);}
 return {user,dsn,grants,close};
}
