// Comprovante interno de demonstração. Não é modelo oficial ou assinatura certificada.
import QRCode from '../vendor/qr/index.js';
import levels from '../vendor/qr/QRErrorCorrectLevel.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const pattern=/^W9-FICHA-V1:([a-zA-Z0-9_-]{1,120}):([a-f0-9]{64})$/;
export function lerCodigo(codigo){const m=typeof codigo==='string'&&codigo.match(pattern);if(!m)fail(400,'Código de comprovante inválido');return {id:m[1],hash:m[2]};}
export function comprovante(v,id){if(v.estado!=='verificado')fail(409,'Ficha não enviada ou integridade não confirmada');const codigo=`W9-FICHA-V1:${id}:${v.hash}`;lerCodigo(codigo);const qr=new QRCode(-1,levels.M);qr.addData(codigo);qr.make();const matriz=Array.from({length:qr.getModuleCount()},(_,i)=>Array.from({length:qr.getModuleCount()},(_,j)=>qr.isDark(i,j)));return {estado:'demonstracao',codigo,hash:v.hash,matriz,snapshot:v.snapshot,aviso:v.snapshot.assinatura_individual?'Assinatura individual ECDSA verificada no registro. Demonstração, sem certificado ICP-Brasil ou homologação.':'Comprovante interno: compare os dados e a nota com o registro autenticado. Sem assinatura individual, não homologado.'};}
