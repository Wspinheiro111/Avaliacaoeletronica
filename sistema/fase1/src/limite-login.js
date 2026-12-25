// Limite de logins (auditoria da23173, achados 02 e 07). Só falhas contam, e ficam no banco (tabela tentativa_login): valem para
// todos os processos e sobrevivem a reinício. São três contadores:
//  - conta NAQUELE endereço: depois da 5ª falha a espera cresce a cada nova falha e zera com 10 minutos sem errar ou com um login
//    certo. Quem erra o PIN de outra pessoa trava o próprio endereço, não a conta;
//  - conta inteira, somando os endereços: 30 falhas em uma hora, o mesmo ritmo de adivinhação de antes (5 a cada 10 minutos), para
//    quem troca de endereço a cada poucas tentativas. Não barra o endereço em que a conta entrou nas últimas 24 horas;
//  - endereço, de qualquer conta: 100 falhas em 10 minutos, porque a rede do evento costuma sair por um endereço só.
import {digest} from './fase1-db.js';
const MIN=60000;
const LIVRES=5,ESPERAS=[MIN/2,MIN,2*MIN,5*MIN,10*MIN];
const MAX_ENDERECO=100,JANELA=10*MIN;
const MAX_CONTA=30,JANELA_CONTA=60*MIN;
const CONHECIDO=24*60*MIN;
const conta=(evento,login)=>digest(JSON.stringify([evento,login]));
const chaves=({evento,login,endereco})=>{const c=conta(evento,login),e=digest(endereco);return {endereco:'ip:'+e,conta:'conta:'+c,aqui:'conta-ip:'+c+':'+e,conhecido:'entrou:'+c+':'+e};};

// Reserva uma tentativa ANTES de conferir o PIN (pedidos simultâneos não passam do limite). Devolve 0, ou quanto falta esperar em
// milissegundos. Quem está esperando não tem o PIN conferido, então insistir não gasta limite nenhum nem aumenta a espera.
export function reservarTentativa(db,quem){
 const k=chaves(quem),t=quem.agora;
 db.prepare("DELETE FROM tentativa_login WHERE desde<=? OR (desde<=? AND chave NOT LIKE 'entrou:%') OR (desde<=? AND chave NOT LIKE 'entrou:%' AND chave NOT LIKE 'conta:%')").run(t-CONHECIDO,t-JANELA_CONTA,t-JANELA);
 const ler=chave=>db.prepare('SELECT desde,quantidade FROM tentativa_login WHERE chave=?').get(chave);
 const falta=(linha,limite,espera)=>linha&&linha.quantidade>=limite?linha.desde+espera-t:0;
 const aqui=ler(k.aqui);
 const espera=Math.max(0,
  falta(ler(k.endereco),MAX_ENDERECO,JANELA),
  falta(aqui,LIVRES,ESPERAS[Math.min((aqui?.quantidade??0)-LIVRES,ESPERAS.length-1)]),
  ler(k.conhecido)?0:falta(ler(k.conta),MAX_CONTA,JANELA_CONTA));
 if(espera)return espera;
 const contar=db.prepare('INSERT INTO tentativa_login VALUES(?,?,1) ON CONFLICT(chave) DO UPDATE SET quantidade=tentativa_login.quantidade+1');
 contar.run(k.endereco,t);contar.run(k.conta,t);
 // A espera desta conta neste endereço corre desde a última falha; as janelas dos outros dois, desde a primeira.
 db.prepare('INSERT INTO tentativa_login VALUES(?,?,1) ON CONFLICT(chave) DO UPDATE SET quantidade=tentativa_login.quantidade+1,desde=excluded.desde').run(k.aqui,t);
 return 0;
}
// Login certo: devolve a tentativa reservada ao endereço e à conta, zera as falhas da conta neste endereço e marca o endereço.
export function registrarEntrada(db,quem){
 const k=chaves(quem);
 db.prepare('DELETE FROM tentativa_login WHERE chave=? OR (chave IN (?,?) AND quantidade<=1)').run(k.aqui,k.endereco,k.conta);
 db.prepare('UPDATE tentativa_login SET quantidade=quantidade-1 WHERE chave IN (?,?) AND quantidade>1').run(k.endereco,k.conta);
 db.prepare('INSERT INTO tentativa_login VALUES(?,?,1) ON CONFLICT(chave) DO UPDATE SET desde=excluded.desde').run(k.conhecido,quem.agora);
}
// PIN novo: a conta recomeça sem espera em qualquer endereço e sem endereço conhecido.
export function esquecerConta(db,evento,login){
 const c=conta(evento,login);
 db.prepare('DELETE FROM tentativa_login WHERE chave=? OR chave LIKE ? OR chave LIKE ?').run('conta:'+c,'conta-ip:'+c+':%','entrou:'+c+':%');
}
export function avisoEspera(ms){
 const s=Math.ceil(ms/1000);
 return 'Muitas tentativas; aguarde '+(s>60?Math.ceil(s/60)+' minutos':s===1?'1 segundo':s+' segundos')+' e tente de novo';
}
