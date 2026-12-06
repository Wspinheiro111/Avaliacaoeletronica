// Supervisor local: jamais muda o banco, repete uma escrita ou inicia outro filho antes do encerramento.
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {configuracaoBanco} from './configuracao-banco.js';
import {configuracaoRede} from './rede-local.js';

const cfg=configuracaoBanco();
if(cfg.backend!=='postgresql')throw Error('Supervisor exige o PostgreSQL local explícito');
const rede=configuracaoRede();
if(rede.port===0)throw Error('Supervisor exige PORT fixa para preservar a origem dos tablets');
let filho=null,parando=false,reinicio=null,sequencia=0,falhas=0;
let pronto=false,saudavel=false,pendente=null,prazo=0,desde=0,forcar=null;
const log=(evento,info={})=>console.log('[w9-supervisor] '+JSON.stringify({evento,...info}));
function terminar(motivo){
 if(!filho||forcar)return;
 log('encerrando',{pid:filho.pid,motivo});
 const atual=filho;
 atual.kill('SIGTERM');
 forcar=setTimeout(()=>{if(filho===atual)atual.kill('SIGKILL');},10000);
}
function iniciar(){
 if(parando||filho)return;
 pronto=false;saudavel=false;pendente=null;desde=performance.now();prazo=desde+25000;
 const atual=fork(fileURLToPath(new URL('./server.js',import.meta.url)),[],{
  env:{...process.env,W9_SUPERVISIONADO:'1'},stdio:['ignore','inherit','inherit','ipc']
 });
 filho=atual;
 log('iniciando',{pid:atual.pid});
 atual.on('error',()=>{if(filho===atual)terminar('erro_processo');});
 atual.on('message',m=>{
  if(filho!==atual||parando||forcar)return;
  if(m?.tipo==='w9-ready'&&!pronto){
   pronto=true;pendente=null;log('pronto',{pid:atual.pid,url:m.url});
   verificar();
  }else if(m?.tipo==='w9-health'&&pendente!==null&&m.id===pendente){
   pendente=null;
   if(m.ok!==true){terminar('banco_indisponivel');return;}
   if(!saudavel){saudavel=true;log('saudavel',{pid:atual.pid});}
  }
 });
 atual.once('close',(codigo,sinal)=>{
  if(filho!==atual)return;
  clearTimeout(forcar);forcar=null;filho=null;pendente=null;
  log('encerrado',{pid:atual.pid,codigo,sinal});
  if(parando){clearInterval(tick);return;}
  if(saudavel&&performance.now()-desde>=60000)falhas=0;
  const atraso=Math.min(30000,500*2**Math.min(falhas++,6));
  log('reinicio',{atraso_ms:atraso});
  reinicio=setTimeout(()=>{reinicio=null;iniciar();},atraso);
 });
}
function verificar(){
 if(!filho||parando||forcar)return;
 const agora=performance.now();
 if(!pronto){if(agora>=prazo)terminar('timeout_inicializacao');return;}
 if(pendente!==null){if(agora>=prazo)terminar('timeout_health');return;}
 pendente=++sequencia;prazo=agora+20000;
 const atual=filho;
 try{atual.send({tipo:'w9-health',id:pendente},erro=>{if(erro&&filho===atual)terminar('ipc_indisponivel');});}
 catch{terminar('ipc_indisponivel');}
}
function parar(){
 if(parando)return;
 parando=true;clearTimeout(reinicio);
 if(filho)terminar('parada_solicitada');else clearInterval(tick);
}
process.on('SIGINT',parar);
process.on('SIGTERM',parar);
const tick=setInterval(verificar,2000);
iniciar();
