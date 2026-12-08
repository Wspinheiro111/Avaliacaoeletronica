// Relatório privado de diferenças: jamais modifica o catálogo ou o banco.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {normalizarHarmonia} from './avaliacao.js';
import {sha256} from './seguranca-registros.js';
export function revisarCatalogo(raw){
 const cat=JSON.parse(raw);if(!cat||typeof cat!=='object'||Array.isArray(cat)||!Object.keys(cat).length)throw Error('Catálogo inválido');
 const diferencas=[];let itens=0;
 for(const [danca,f] of Object.entries(cat)){const revisada=normalizarHarmonia(f.harmonia);itens+=revisada.length;for(const [i,x] of revisada.entries()){const antes=f.harmonia[i].pesos,depois=x.pesos;if(JSON.stringify(antes)===JSON.stringify(depois))continue;diferencas.push({danca,item_numero:i+1,item:x.item,pesos_origem:antes,pesos_demo:depois,removidos:antes.filter(v=>!depois.includes(v)),quem_demo:x.quem,quebra_total_demo:x.quebraTotal,estado:'pendente_conferencia',fonte_oficial:null,decisao:null});}}
 return {estado:'demonstracao',sha256_origem:sha256(raw),dancas:Object.keys(cat).length,itens_harmonia:itens,total_diferencas:diferencas.length,diferencas};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{if(process.argv.length!==3)throw Error('Uso: node src/revisar-catalogo.js CATALOGO.json');console.log(JSON.stringify(revisarCatalogo(readFileSync(process.argv[2],'utf8')),null,2));}catch(e){console.error(e.message);process.exitCode=1;}}
