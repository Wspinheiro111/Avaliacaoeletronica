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
  let bloqueada=false;
  const req=indexedDB.open('w9-rascunhos',2);
  req.onupgradeneeded=e=>{if(e.oldVersion===0)req.result.createObjectStore(STORE);};
  req.onblocked=()=>{bloqueada=true;reject(Error('Feche as abas antigas do W9 e reabra a ficha.'));};
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result;
   if(bloqueada){db.close();return;}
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
 }).catch(error=>{
  if(error?.name==='QuotaExceededError')throw Object.assign(Error('Armazenamento do aparelho sem espaço disponível. Libere espaço e tente guardar novamente.'),{code:'W9_RASCUNHO_ESPACO'});
  throw error;
 });
}

export const conflitoLocal=()=>Object.assign(Error('Cópia local alterada em outra aba. Reabra a ficha.'),{code:'W9_RASCUNHO_CONFLITO'});

function gravar(address,revisao,raw,{incerto=false,reconciliado=false}={}){
 return operar(address,atual=>{
  if(atual.revisao!==revisao)throw conflitoLocal();
  if(atual.incerto&&!reconciliado)throw Error('Envio anterior sem confirmação. Reabra a ficha e reconcilie o envio.');
  return {raw,incerto,revisao:hex(crypto.getRandomValues(new Uint8Array(16)))};
 });
}

// A cópia antiga permanece até o COMMIT do IndexedDB. Divergências ficam preservadas.
async function migrar(address,validar){
 const raw=localStorage.getItem(address);
 const atual=await operar(address);
 if(raw===null)return {...atual,legado:null};
 await validar(raw);
 if(atual.raw!==raw&&atual.revisao!==null){
  throw Error('Conflito com cópia do navegador anterior. Ambas foram preservadas.');
 }
 const registro=atual.raw===raw?atual:await gravar(address,atual.revisao,raw);
 if(localStorage.getItem(address)!==raw)throw conflitoLocal();
 localStorage.removeItem(address);
 return {...registro,legado:null};
}

export function reservarLocal(address,tarefa){
 if(!address||!navigator.locks?.request)throw Error('Reserva local indisponível. Use um navegador compatível em conexão segura.');
 return navigator.locks.request(address,{ifAvailable:true},async lock=>{
  if(!lock)throw Object.assign(Error('Ficha em uso em outra aba. Aguarde o envio e reabra a ficha.'),{code:'W9_RASCUNHO_OCUPADO'});
  return tarefa({
   async ler(){return {...await operar(address),legado:localStorage.getItem(address)};},
   migrar:validar=>migrar(address,validar),
   trocar(revisao,raw,opcoes){
    if(address.startsWith('w9:draft:')&&localStorage.getItem(address)!==null)throw conflitoLocal();
    return gravar(address,revisao,raw,opcoes);
   },
   async descartar(revisao,legado,opcoes){
    if(localStorage.getItem(address)!==legado)throw conflitoLocal();
    const registro=await gravar(address,revisao,null,opcoes);
    if(legado!==null&&localStorage.getItem(address)===legado)localStorage.removeItem(address);
    return registro;
   }
  });
 });
}

export const lerRegistro=address=>operar(address);
export const migrarLocal=(address,validar)=>reservarLocal(address,copia=>copia.migrar(validar));
export const trocarLocal=(address,revisao,raw)=>reservarLocal(address,copia=>copia.trocar(revisao,raw));
