// Regressões de semântica central via ingestão real PostgreSQL/TLS.
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {pg,papelRuntime,bancoDescartavel} from './postgres-fixture.mjs';
import {ingerir} from '../src/sync-central.js';
import {ZERO,validarEnvelope} from '../src/sync-outbox.js';
import {sha256} from '../src/seguranca-registros.js';
import {hashChave} from '../src/assinatura-individual.js';
const instante=n=>new Date(Date.UTC(2026,0,1,0,0,n)).toISOString();
const chave=()=>{const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const spki=publicKey.export({format:'der',type:'spki'}).toString('base64');return {spki,privateKey,fingerprint:hashChave(spki)};};
export async function validarAssinaturaCentralPg(conectar,roles){
 bancoDescartavel();
 const grants=fileURLToPath(new URL('../sql/sync-central-permissoes.sql',import.meta.url));
 for(const caso of ['sem_prova','chave_alheia','revogada','recuperada']){
  const role=papelRuntime();roles.push(role); // limpeza após DROP do schema pelo chamador
  const org='org-ass-'+caso,evento='evento-ass-'+caso,ator='avaliador-ass',regulamento='reg-ass',versaoRegulamento='teste-1';
  pg('-v','sync_role='+role.user,'-f',grants);
  pg('-c',"INSERT INTO w9_sync.autoridade(org,evento,epoca,papel,regulamento,versao_regulamento) VALUES('"+org+"','"+evento+"',1,'"+role.user+"','"+regulamento+"','"+versaoRegulamento+"')");
  const c=await conectar(role);
  let seq=0,anterior=ZERO;
  const construir=(tipo,alvo,d,{antes=null,registro=null,versao=null,quem=ator}={})=>{
   const n=seq+1,em=instante(n),depois=JSON.stringify(d),antesTexto=antes===null?null:JSON.stringify(antes);
   const e={esquema:1,org,evento,epoca:1,seq:n,auditId:n,anterior,hashOrigem:sha256(JSON.stringify([n,evento,quem,tipo,alvo,antesTexto,depois,em])),tipo,alvo,ator:quem,em,regulamento,versaoRegulamento,versao,antes:antesTexto,depois,registro};
   // Mesmo contrato canônico recursivo da origem; os payloads assinados permanecem strings intactas.
   const canonical=v=>Array.isArray(v)?v.map(canonical):v!==null&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
   const corpo=JSON.stringify(canonical(e));
   const env={corpo,hash:sha256(corpo)};validarEnvelope(env);return env;
  };
  const confirmar=async env=>{const ack=await ingerir(c,env);assert.equal(ack.status,'confirmado');seq++;anterior=env.hash;return ack;};
  const vinc=(k,tipo='vincular_chave_local',antes=null)=>{
   const em=instante(seq+1),payload=JSON.stringify({em,fingerprint:k.fingerprint,spki:k.spki});
   return construir(tipo,ator,{em,fingerprint:k.fingerprint},{antes,registro:{payload,hash:sha256(payload),assinatura:null}});
  };
  const enviar=(k,alvo)=>{
   const snapshot={esquema:1,status:'enviada',versao:1,cabecalho:{id:alvo,evento_id:evento,regulamento_id:regulamento,usuario_id:ator},em:instante(seq+1),nota:1,dados:{teste:true}};
   if(k)snapshot.assinatura_individual={algoritmo:'ECDSA-P256-SHA256-P1363',spki:k.spki,fingerprint:k.fingerprint,assinatura:sign('sha256',Buffer.from(JSON.stringify(snapshot)),{key:k.privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')};
   const payload=JSON.stringify(snapshot),assinatura='a'.repeat(64);
   return construir('enviar',alvo,{status:'enviada',versao:1,nota:1,dados:snapshot.dados,payload,assinatura},{versao:1,registro:{payload,hash:sha256(payload),assinatura}});
  };
  try{
   await confirmar(construir('provisionar_demo',evento,{org_id:org,regulamento_id:regulamento,versao:versaoRegulamento},{quem:'coord'}));
   await confirmar(construir('exigir_assinatura_local',evento,{em:instante(seq+1),motivo:'teste'},{quem:'coord'}));
   const k=chave(),outra=chave();
   await confirmar(vinc(k));
   await confirmar(enviar(k,'valida'));
   if(caso==='revogada'||caso==='recuperada'){
    await confirmar(construir('revogar_chave_local',ator,{em:instante(seq+1),fingerprint:k.fingerprint},{antes:{estado:'ativa',fingerprint:k.fingerprint}}));
   }
   if(caso==='recuperada'){
    await confirmar(vinc(outra,'recuperar_chave_local',{estado:'revogada',fingerprint:k.fingerprint}));
    await confirmar(enviar(outra,'nova-valida'));
   }
   const ruim=enviar(caso==='sem_prova'?null:caso==='chave_alheia'?outra:k,'invalida');
   assert.deepEqual(await ingerir(c,ruim),{status:'conflito',codigo:'CONFLITO'});
   const {rows:[a]}=await c.query('SELECT seq,bloqueada FROM w9_sync.autoridade');
   assert.equal(Number(a.seq),seq);assert.equal(a.bloqueada,true);
   const {rows:[n]}=await c.query("SELECT count(*) AS n FROM w9_sync.evento WHERE alvo='invalida'");
   assert.equal(Number(n.n),0);
   const {rows:[q]}=await c.query('SELECT count(*) AS n FROM w9_sync.quarentena');
   assert.equal(Number(q.n),1);
  }finally{await c.end();}
 }
 console.log('Assinatura central PostgreSQL/TLS: 4 fluxos isolados, prova obrigatória, chave alheia, revogação e recuperação, rollback de ficha inválida e quarentena confirmados');
}
