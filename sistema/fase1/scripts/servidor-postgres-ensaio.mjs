// Mesmo handler da aplicação, com métricas de teste apenas pelo canal IPC.
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {openConfiguredDb} from '../src/fase1-db.js';
import {createApp} from '../src/server.js';

const delay=monitorEventLoopDelay({resolution:10});
delay.enable();
const db=openConfiguredDb();
const app=createApp({db,secret:process.env.W9_SIGNING_KEY});
process.on('message',()=>{
 process.send({p99:+(delay.percentile(99)/1e6).toFixed(1),max:+(delay.max/1e6).toFixed(1)});
 delay.reset();
});
app.listen(0,'127.0.0.1',()=>console.log('W9 local: http://127.0.0.1:'+app.address().port));
