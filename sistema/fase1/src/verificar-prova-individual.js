// Verifica uma prova exportada, sem banco nem segredo do servidor.
import {lerCodigo} from './comprovante.js';import {sha256,equalHex} from './seguranca-registros.js';
import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {verificarProvaSnapshot} from './assinatura-individual.js';
export function verificarProvaIndividual(snapshot,fingerprintConfiavel){
 if(!snapshot||snapshot.esquema!==1||snapshot.status!=='enviada'||!snapshot.cabecalho?.usuario_id||!snapshot.cabecalho?.evento_id||!snapshot.cabecalho?.id||!snapshot.assinatura_individual||typeof fingerprintConfiavel!=='string'||!/^[a-f0-9]{64}$/.test(fingerprintConfiavel))return false;
 return snapshot.assinatura_individual.fingerprint===fingerprintConfiavel&&verificarProvaSnapshot(snapshot);
}
// Vincula prova exportada ao QR impresso, sem consultar o servidor. O fingerprint deve vir de fonte confiável externa.
export function verificarProvaComQR(snapshot,fingerprintConfiavel,codigo){
 try{const c=lerCodigo(codigo);return verificarProvaIndividual(snapshot,fingerprintConfiavel)&&c.id===snapshot.cabecalho.id&&equalHex(c.hash,sha256(JSON.stringify(snapshot)));}catch{return false;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{if(![4,5].includes(process.argv.length))throw Error('Uso: node src/verificar-prova-individual.js PROVA.json FINGERPRINT_CONFERIDO_PRESENCIALMENTE [CODIGO_QR]');const data=JSON.parse(readFileSync(process.argv[2],'utf8'));const ok=process.argv.length===5?verificarProvaComQR(data,process.argv[3],process.argv[4]):verificarProvaIndividual(data,process.argv[3]);console.log(ok?'Prova criptográfica válida para a chave informada. Não homologa o resultado.':'Prova inválida ou chave divergente.');if(!ok)process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=1;}}
