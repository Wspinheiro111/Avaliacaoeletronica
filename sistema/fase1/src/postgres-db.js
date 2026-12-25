import {canalWorker} from './postgres-protocolo.js';
import {sqlPostgres} from './postgres-sql.js';
// Transitional runtime: preserves the existing synchronous domain transaction
// contract without maintaining a second implementation of the scoring engine.
// Demonstration only. Worker bridge blocks the caller until each query returns.
export function openPostgres(dsn,{administrativo=false}={}){
 const channel=canalWorker(new URL('./postgres-worker.js',import.meta.url),{dsn,administrativo},{initTimeout:15000});
 try{channel.call('init');}catch(e){channel.abortar();throw e;}
 return {
  backend:'postgresql',
  prepare(sql){const query=args=>channel.call('query',{sql:sqlPostgres(sql,args.length),params:args});return {get(...args){return query(args).rows[0];},all(...args){return query(args).rows;},run(...args){return {changes:query(args).changes};}};},
  exec(sql){const op={'BEGIN IMMEDIATE':'begin','BEGIN READ SNAPSHOT':'snapshot','COMMIT':'commit','ROLLBACK':'rollback'}[sql];if(!op)throw Error('DDL ou comando PostgreSQL não autorizado no runtime');channel.call(op);},
  // A conexão perdida nunca é reaberta aqui (uma gravação pode ter ficado sem resposta): quem abriu decide o que fazer.
  aoPerderConexao(fn){channel.aoPerder(fn);},
  close(){channel.close();}
 };
}
