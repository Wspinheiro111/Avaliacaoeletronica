// Worker sintético de test/queda-banco.test.js: responde e, depois, perde a conexão ou morre sem ninguém ter pedido.
import {parentPort} from 'node:worker_threads';
import {responder} from '../../src/postgres-protocolo.js';
parentPort.on('message',({op,buffer})=>{
 if(op==='silencio')return;
 responder(buffer,op==='fatal'?{ok:false,code:'W9_FAKE_FATAL',fatal:true}:{ok:true,value:op});
 if(op==='cair')setTimeout(()=>{for(let i=0;i<3;i++)parentPort.postMessage({tipo:'w9-conexao-perdida'});},20);
 if(op==='morrer')setTimeout(()=>process.exit(0),20);
 if(op==='falhar')setTimeout(()=>{throw Error('falha sintética');},20);
});
