// Exclusivamente fixture de teste, sem transcrição de material oficial.
import {writeFileSync} from 'node:fs';
export const catalogoSintetico=()=>Object.fromEntries(Array.from({length:28},(_,i)=>[`Dança fictícia ${i+1}`,{correcao:[{item:'Figura fictícia',pesos:[.1]}],harmonia:[{item:'Outros',pesos:[.02]}],interpretacao:Array.from({length:9},(_,j)=>`Critério fictício ${j+1}`)}]));
if(process.argv[1]?.endsWith('catalogo-sintetico.mjs')){
 if(process.argv.length!==3)throw Error('Informe arquivo novo');
 writeFileSync(process.argv[2],JSON.stringify(catalogoSintetico()),{flag:'wx',mode:0o600});
}
