import test from 'node:test';
import assert from 'node:assert/strict';
import {sincronizarUm} from '../src/sync-cursor.js';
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
