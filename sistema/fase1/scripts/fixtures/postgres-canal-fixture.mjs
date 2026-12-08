import {parentPort} from 'node:worker_threads';
import {responder} from '../../src/postgres-protocolo.js';
parentPort.on('message',({op,buffer})=>{
 if(op==='silence')return;
 if(op==='error')return responder(buffer,{ok:false,code:'23514'});
 if(op==='fatal')return responder(buffer,{ok:false,code:'W9_FAKE_FATAL',fatal:true});
 if(op==='large')return responder(buffer,{ok:true,value:'x'.repeat(17*1024*1024)});
 responder(buffer,{ok:true,value:{op,text:'Ação 🌟',n:123}});
});
