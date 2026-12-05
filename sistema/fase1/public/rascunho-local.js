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
// Compare-and-set impede uma aba antiga de apagar/sobrescrever a cópia de outra aba.
// localStorage não fornece transação entre processos: não é garantia de exclusão distribuída.
export function trocarLocal(storage,address,expected,next){if(storage.getItem(address)!==expected)throw Error('Cópia local alterada em outra aba. Reabra a ficha.');if(next===null)storage.removeItem(address);else storage.setItem(address,next);}
