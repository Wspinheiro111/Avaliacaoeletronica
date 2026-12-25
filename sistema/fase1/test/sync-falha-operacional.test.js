import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sincronizarUm} from '../src/sync-cursor.js';
import {conferirCentral,exigirCentral} from '../src/sync-contrato-central.js';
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
test('central fora do contrato também tem estado próprio, com as restrições que diferem',async()=>{
 const {cursor,calls}=fixture();
 const result=await sincronizarUm({source:null,cursor,secret:null,agora:123,ingestao:async()=>{throw Object.assign(Error('central'),{code:'W9_SYNC_CENTRAL_FORA_DO_CONTRATO',restricoes:['regra_a_mais']});}});
 assert.deepEqual(result,{estado:'central_fora_do_contrato',restricoes:['regra_a_mais']});assert.deepEqual(calls,[]);
});
// Terceira rodada: não basta o nome do tipo aparecer na regra. As regras reais do PostgreSQL são provadas em fase2/test/sync-central.e2e.mjs.
test('contrato do central: formato inteiro da lista de tipos e conjunto exato das demais regras',async()=>{
 const lista=tipos=>tipos.map(t=>`'${t}'::text`).join(', '),check=tipos=>`CHECK ((tipo = ANY (ARRAY[${lista(tipos)}])))`;
 const central=(...defs)=>({query:async()=>({rows:defs.map((def,i)=>({nome:'r'+i,def}))})});
 const {restricoes:todas}=await conferirCentral(central()),outras=todas.filter(x=>x.startsWith('falta CHECK')).map(x=>x.slice(6));
 assert.equal(outras.length,9);assert.ok(todas.includes('falta a lista de tipos aceitos'));
 assert.deepEqual(await conferirCentral(central(check(TIPOS),...outras)),{restricoes:[],tipos:[]});
 assert.deepEqual(await conferirCentral(central(...outras,check(TIPOS.filter(t=>t!=='f2_tpo_decidir')))),{restricoes:[],tipos:['f2_tpo_decidir']});
 assert.deepEqual(await conferirCentral(central(check(['f2_tpo_decidir_x','xf2_tpo_decidir']),...outras),['f2_tpo_decidir']),{restricoes:[],tipos:['f2_tpo_decidir']},'nome parecido não serve');
 assert.deepEqual(await conferirCentral(central(check([...TIPOS,'tipo_futuro']),...outras)),{restricoes:[],tipos:[]},'central mais novo que o servidor serve');
 // Todos os nomes estão no texto e nenhuma destas regras os aceita como o servidor precisa.
 const l=lista(TIPOS);
 for(const def of [`CHECK ((NOT (tipo = ANY (ARRAY[${l}]))))`,`CHECK ((tipo <> ALL (ARRAY[${l}])))`,`CHECK (((tipo = ANY (ARRAY[${l}])) AND (tipo <> 'f2_tpo_decidir'::text)))`,`CHECK (((tipo = ANY (ARRAY[${l}])) OR (alvo = 'x'::text)))`,
  check(TIPOS)+' NOT VALID',check(TIPOS)+' NO INHERIT',`CHECK ((alvo = ANY (ARRAY[${l}])))`,`CHECK (((tipo)::text = ANY (ARRAY[${l}])))`]){
  const r=await conferirCentral(central(def,...outras));assert.deepEqual(r,{restricoes:['r0','falta a lista de tipos aceitos'],tipos:[...TIPOS]},def.slice(0,60));
 }
 assert.deepEqual((await conferirCentral(central(check(TIPOS),check(TIPOS),...outras))).restricoes,['r0','r1'],'duas listas valem ao mesmo tempo');
 assert.deepEqual((await conferirCentral(central(check(TIPOS),...outras,"CHECK ((tipo <> 'enviar'::text))"))).restricoes,['r10'],'regra a mais');
 assert.deepEqual((await conferirCentral(central(check(TIPOS),...outras.slice(1)))).restricoes,['falta '+outras[0]],'regra a menos');
 await exigirCentral(central(check(TIPOS),...outras));
 await assert.rejects(()=>exigirCentral(central(check(['enviar']),...outras),['enviar','salvar']),e=>e.code==='W9_SYNC_CENTRAL_DESATUALIZADA'&&JSON.stringify(e.tipos)==='["salvar"]');
 await assert.rejects(()=>exigirCentral(central(check(['enviar']),...outras.slice(1)),['enviar']),e=>e.code==='W9_SYNC_CENTRAL_FORA_DO_CONTRATO'&&e.restricoes.length===1&&e.tipos===undefined);
});
test('instalação nova e migração do central aceitam todos os tipos que este servidor produz',()=>{
 for(const f of ['sync-central.sql','sync-central-migracao-f2.sql']){
  const sql=readFileSync(new URL('../sql/'+f,import.meta.url),'utf8'),lista=sql.slice(sql.indexOf("CHECK(tipo IN ("));
  assert.deepEqual([...lista.slice(0,lista.indexOf('))')).matchAll(/'([a-z0-9_]+)'/g)].map(m=>m[1]).sort(),[...TIPOS].sort(),f);
 }
});
