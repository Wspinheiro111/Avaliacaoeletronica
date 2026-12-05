// Cache exclusivamente em memória, vinculado à sessão corrente. Nunca autoriza envio.
export function criarFichasOffline({limite=200,ttlMs=3600000,agora=Date.now}={}) {
 if (!Number.isInteger(limite)||limite<1||!Number.isSafeInteger(ttlMs)||ttlMs<1) throw Error('Limite inválido');
 let geracao=0; const fichas=new Map();
 const limpar=()=>{geracao++;fichas.clear();};
 const conferir=(id,ficha)=>{if(typeof id!=='string'||!id||!ficha||ficha.cabecalho?.id!==id||!Array.isArray(ficha.ficha)||!ficha.regra)throw Error('Ficha incompatível com o cache');};
 const guardar=(id,ficha,epoca=geracao)=>{if(epoca!==geracao)return false;conferir(id,ficha);if(ficha.planilha?.status==='enviada'){fichas.delete(id);return false;}if(!fichas.has(id)&&fichas.size>=limite)return false;fichas.set(id,{ficha:structuredClone(ficha),expira:agora()+ttlMs});return true;};
 const ler=id=>{const item=fichas.get(id);if(!item)return null;if(agora()>=item.expira){fichas.delete(id);return null;}return structuredClone(item.ficha);};
 const remover=id=>fichas.delete(id);
 // Só falha de transporte autoriza abrir cópia. Resposta HTTP, mesmo 503, não autoriza.
 async function obter(id,buscar,{permitir=false}={}){const epoca=geracao;try{const ficha=await buscar(id);if(epoca!==geracao)throw Error('Sessão alterada');if(permitir)guardar(id,ficha,epoca);return {ficha,offline:false};}catch(e){if(epoca!==geracao)throw Error('Sessão alterada');if(e?.falhaRede!==true){if(e?.httpStatus===401||e?.httpStatus===403)limpar();else remover(id);throw e;}const ficha=permitir?ler(id):null;if(!ficha)throw e;return {ficha,offline:true};}}
 async function preparar(ids,buscar){const epoca=geracao;let carregadas=0,falhas=0;for(const id of new Set(ids)){if(epoca!==geracao)return {cancelada:true,carregadas:0,falhas:0};try{const ficha=await buscar(id);if(epoca!==geracao)return {cancelada:true,carregadas:0,falhas:0};if(guardar(id,ficha,epoca))carregadas++;else falhas++;}catch(e){if(epoca!==geracao)return {cancelada:true,carregadas:0,falhas:0};if(e?.httpStatus===401||e?.httpStatus===403){limpar();return {cancelada:true,carregadas:0,falhas:0};}if(e?.falhaRede!==true)remover(id);falhas++;}}return {cancelada:false,carregadas,falhas};}
 return {limpar,guardar,ler,remover,obter,preparar};
}
