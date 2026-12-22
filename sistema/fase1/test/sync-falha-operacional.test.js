import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sincronizarUm} from '../src/sync-cursor.js';
import {tiposAusentesNoCentral,exigirTiposCentral} from '../src/sync-central.js';
import {TIPOS} from '../src/sync-outbox.js';
function fixture(){
 const envelope={corpo:'teste',hash:'teste'},calls=[];
 const cursor={reservar:()=>envelope,bloquear:(e,c)=>calls.push(['bloquear',e,c]),falha:(e,t)=>calls.push(['retry',e,t]),confirmar:()=>{throw Error('ACK não deve ocorrer');}};
 return {cursor,envelope,calls};
}
test('drift de privilégios bloqueia fila em vez de repetir indefinidamente',async()=>{
 const {cursor,envelope,calls}=fixture();
 const result=await sincronizarUm({source:null,cursor,secret:null,agora:123,ingestao:async()=>{throw Object.assign(Error('drift'),{code:'W9_SYNC_PRIVILEGIOS'});}});
 assert.deepEqual(result,{estado:'quarentena'});
 assert.deepEqual(calls,[['bloquear',envelope,'PRIVILEGIOS']]);
});
test('falha transitória preserva pendência para retry',async()=>{
 const {cursor,envelope,calls}=fixture();
 const result=await sincronizarUm({source:null,cursor,secret:null,agora:123,ingestao:async()=>{throw Object.assign(Error('rede'),{code:'ECONNRESET'});}});
 assert.deepEqual(result,{estado:'retry'});
 assert.deepEqual(calls,[['retry',envelope,123]]);
});
// Reauditoria do PR 24 (P2-DA23-01): central sem a migração de tipos. Não é rede (retry) nem conflito (quarentena).
test('central desatualizada tem estado próprio e não mexe no cursor: basta migrar o central e repetir',async()=>{
 const {cursor,calls}=fixture();
 const result=await sincronizarUm({source:null,cursor,secret:null,agora:123,ingestao:async()=>{throw Object.assign(Error('central'),{code:'W9_SYNC_CENTRAL_DESATUALIZADA',tipos:['f2_tpo_decidir']});}});
 assert.deepEqual(result,{estado:'central_desatualizada',tipos:['f2_tpo_decidir']});
 assert.deepEqual(calls,[],'sem quarentena e sem espera acumulada');
});
test('tipos que o central não aceita saem do CHECK real; restrição ausente ou duplicada conta como desatualizada',async()=>{
 const client=(...defs)=>({query:async()=>({rows:defs.map(def=>({def}))})}),check=tipos=>"CHECK ((tipo = ANY (ARRAY["+tipos.map(t=>`'${t}'::text`).join(', ')+"])))";
 assert.deepEqual(await tiposAusentesNoCentral(client(check(TIPOS))),[]);
 assert.deepEqual(await tiposAusentesNoCentral(client(check(TIPOS.filter(t=>t!=='f2_tpo_decidir')))),['f2_tpo_decidir']);
 assert.deepEqual(await tiposAusentesNoCentral(client(check(['f2_tpo_decidir_x','xf2_tpo_decidir'])),['f2_tpo_decidir']),['f2_tpo_decidir'],'nome parecido não serve');
 for(const c of [client(),client(check(TIPOS),check(TIPOS))])assert.deepEqual(await tiposAusentesNoCentral(c),[...TIPOS]);
 await exigirTiposCentral(client(check(TIPOS)));
 await assert.rejects(()=>exigirTiposCentral(client(check(['enviar'])),['enviar','salvar']),e=>e.code==='W9_SYNC_CENTRAL_DESATUALIZADA'&&JSON.stringify(e.tipos)==='["salvar"]');
});
test('instalação nova e migração do central aceitam todos os tipos que este servidor produz',()=>{
 for(const f of ['sync-central.sql','sync-central-migracao-f2.sql']){
  const sql=readFileSync(new URL('../sql/'+f,import.meta.url),'utf8'),lista=sql.slice(sql.indexOf("CHECK(tipo IN ("));
  assert.deepEqual([...lista.slice(0,lista.indexOf('))')).matchAll(/'([a-z0-9_]+)'/g)].map(m=>m[1]).sort(),[...TIPOS].sort(),f);
 }
});
