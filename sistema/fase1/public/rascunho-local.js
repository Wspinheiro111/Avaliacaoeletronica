// Cópia local cifrada. Não persiste credencial, PIN, chave ou token de sessão.
const enc=new TextEncoder(),dec=new TextDecoder();
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const bytes=h=>{if(typeof h!=='string'||h.length%2||!/^[a-f0-9]+$/.test(h))throw Error('Cópia local inválida');return Uint8Array.from(h.match(/../g),v=>parseInt(v,16));};
export const chaveLocal=async h=>{if(!/^[a-f0-9]{64}$/.test(h))throw Error('Chave local inválida');return crypto.subtle.importKey('raw',bytes(h),'AES-GCM',false,['encrypt','decrypt']);};
export const enderecoLocal=(scope,id)=>{if(!/^[a-f0-9]{64}$/.test(scope)||typeof id!=='string'||!id||id.length>120)throw Error('Escopo inválido');return 'w9:draft:v1:'+scope+':'+encodeURIComponent(id);};
const aad=address=>enc.encode(address);
export async function cifrarLocal(key,address,payload){const clear=enc.encode(JSON.stringify(payload));if(clear.length>128000)throw Error('Cópia local excede 128 KB');const iv=crypto.getRandomValues(new Uint8Array(12));const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(address)},key,clear);return JSON.stringify({v:1,iv:hex(iv),ciphertext:hex(ciphertext)});}
export async function abrirLocal(key,address,raw){if(typeof raw!=='string'||raw.length>260000)throw Error('Cópia local inválida');const r=JSON.parse(raw);if(r.v!==1||typeof r.iv!=='string'||r.iv.length!==24)throw Error('Cópia local inválida');const p=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(r.iv),additionalData:aad(address)},key,bytes(r.ciphertext))));if(!p||!Number.isInteger(p.versao)||p.versao<0||!(p.manifesto_hash===null||typeof p.manifesto_hash==='string')||!p.dados||typeof p.dados!=='object'||Array.isArray(p.dados)||!(p.requisicao===null||typeof p.requisicao==='string'&&/^[a-f0-9]{32}$/.test(p.requisicao)))throw Error('Conteúdo local inválido');return p;}
export const compativelLocal=(p,v,h)=>p.versao===v&&p.manifesto_hash===(h??null);

const STORE='fichas';
let abertura;
function abrirBanco(){
 if(abertura)return abertura;
 abertura=new Promise((resolve,reject)=>{
  const req=indexedDB.open('w9-rascunhos',1);
  req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result;
   db.onversionchange=()=>{db.close();abertura=null;};
   resolve(db);
  };
 }).catch(error=>{abertura=null;throw error;});
 return abertura;
}

async function operar(address,mutacao){
 const db=await abrirBanco();
 return new Promise((resolve,reject)=>{
  const tx=mutacao?db.transaction(STORE,'readwrite',{durability:'strict'}):db.transaction(STORE,'readonly');
  const store=tx.objectStore(STORE);
  const read=store.get(address);
  let resultado, falha;
  tx.oncomplete=()=>resolve(resultado);
  tx.onabort=()=>reject(falha??tx.error??Error('Gravação local abortada'));
  read.onsuccess=()=>{
   try{
    const atual=read.result??{revisao:null,raw:null};
    resultado=mutacao?mutacao(atual):atual;
    if(mutacao&&resultado!==atual)store.put(resultado,address);
   }catch(error){falha=error;tx.abort();}
  };
 });
}

// A revisão muda inclusive ao excluir, evitando reutilização de uma revisão antiga.
export function trocarLocal(address,revisao,raw){
 return operar(address,atual=>{
  if(atual.revisao!==revisao){
   throw Object.assign(Error('Cópia local alterada em outra aba. Reabra a ficha.'),{code:'W9_RASCUNHO_CONFLITO'});
  }
  return {raw,revisao:hex(crypto.getRandomValues(new Uint8Array(16)))};
 });
}

// A cópia antiga permanece até o COMMIT do IndexedDB. Divergências ficam preservadas.
export async function migrarLocal(address,validar,legado=localStorage){
 const raw=legado.getItem(address);
 if(raw===null)return operar(address);
 await validar(raw);
 const registro=await operar(address,atual=>{
  if(atual.raw===raw)return atual;
  if(atual.revisao!==null)throw Error('Conflito com cópia do navegador anterior. Ambas foram preservadas.');
  return {raw,revisao:hex(crypto.getRandomValues(new Uint8Array(16)))};
 });
 if(legado.getItem(address)===raw)legado.removeItem(address);
 return registro;
}

export const lerRegistro=address=>operar(address);
export const lerLocal=(address,key)=>migrarLocal(address,raw=>abrirLocal(key,address,raw));
