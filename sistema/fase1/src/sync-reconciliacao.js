// Reconciliação do prefixo confirmado da MESMA autoridade, sem transferência de época.
import {verificarPapelCentral} from './sync-privilegios.js';
import {identidade,lerProximoEvento,cursorInicial,cursorDoEnvelope,validarEnvelope} from './sync-outbox.js';
const fail=m=>{throw Object.assign(Error(m),{code:'W9_SYNC_RECONCILIACAO'});};
const safe=x=>{const n=Number(x);if(!Number.isSafeInteger(n)||n<0)fail('Cursor central inválido');return n;};
export async function reconciliarPrefixo(client,source,scope,secret){
 const i=identidade(scope);
 // A troca de época ainda não tem protocolo homologado. Não mascarar esse limite.
 if(i.epoca!==1)fail('Troca de época exige procedimento de contingência homologado');
 let cursor=cursorInicial(),total=0;
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  await verificarPapelCentral(client);
  const {rows:[a]}=await client.query('SELECT epoca,seq,audit_id,hash,ativa,bloqueada,regulamento,versao_regulamento FROM w9_sync.autoridade WHERE org=$1 AND evento=$2 AND papel=current_user',[i.org,i.evento]);
  const local=source.prepare('SELECT e.regulamento_id,r.versao FROM evento e JOIN regulamento r ON r.id=e.regulamento_id AND r.org_id=e.org_id WHERE e.id=? AND e.org_id=?').get(i.evento,i.org);
  if(!local||!a||safe(a.epoca)!==i.epoca||a.regulamento!==local.regulamento_id||a.versao_regulamento!==local.versao)fail('Autoridade ou regulamento divergente');
  const esperado=safe(a.seq);
  if(esperado>100000)fail('Reconciliação excede limite operacional');
  const {rows:[count]}=await client.query('SELECT count(*) AS n FROM w9_sync.evento WHERE org=$1 AND evento=$2',[i.org,i.evento]);
  if(safe(count.n)!==esperado)fail('Quantidade central diverge do cursor');
  while(total<esperado){
   const {rows}=await client.query('SELECT seq,audit_id,hash,corpo FROM w9_sync.evento WHERE org=$1 AND evento=$2 AND epoca=$3 AND seq>$4 ORDER BY seq LIMIT 100',[i.org,i.evento,i.epoca,total]);
   if(!rows.length)fail('Lacuna na réplica central');
   for(const r of rows){
    const e=lerProximoEvento(source,i,cursor,secret);
    if(!e||e.hash!==r.hash||e.corpo!==r.corpo||validarEnvelope(e).seq!==safe(r.seq)||validarEnvelope(e).auditId!==safe(r.audit_id))fail('Histórico central diverge da origem');
    cursor=cursorDoEnvelope(e);total++;
   }
  }
  if(total!==esperado||cursor.auditId!==safe(a.audit_id)||cursor.hash!==a.hash)fail('Cursor central diverge da cadeia de eventos');
  const pendenciasLocais=lerProximoEvento(source,i,cursor,secret)!==null;
  const committed=await client.query('COMMIT');
  if(committed.command!=='COMMIT')fail('Snapshot central não confirmado');
  return {cursor,total,pendenciasLocais,ativa:a.ativa,bloqueada:a.bloqueada};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
}
