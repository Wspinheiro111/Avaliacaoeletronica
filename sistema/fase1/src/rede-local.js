import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
export function configuracaoRede(env=process.env){
 const host=env.W9_HOST||'127.0.0.1';
 if(!isIP(host))throw Error('W9_HOST deve ser um endereço IP explícito');
 const raw=env.PORT??'3000';if(!/^\d{1,5}$/.test(raw)||Number(raw)>65535)throw Error('PORT inválida');
 const port=Number(raw),loopback=host==='::1'||host.startsWith('127.');
 const cert=env.W9_TLS_CERT,key=env.W9_TLS_KEY;
 if(Boolean(cert)!==Boolean(key))throw Error('Configure W9_TLS_CERT e W9_TLS_KEY juntos');
 if(!loopback&&!cert)throw Error('Acesso pela rede exige HTTPS (certificado e chave TLS)');
 if(!loopback&&(!/^[a-f0-9]{64,}$/i.test(env.W9_SIGNING_KEY??'')||new Set(env.W9_SIGNING_KEY.toLowerCase()).size<8))throw Error('Acesso pela rede exige W9_SIGNING_KEY hexadecimal aleatória de pelo menos 32 bytes');
 const proxy=env.W9_PROXY_CONFIAVEL??'';
 if(!['','0','1'].includes(proxy))throw Error('W9_PROXY_CONFIAVEL deve ser 0 ou 1');
 if(proxy==='1'&&!loopback)throw Error('W9_PROXY_CONFIAVEL exige W9_HOST de loopback: só o proxy da própria máquina pode informar o endereço do cliente');
 return {host,port,tls:cert?{cert:readFileSync(cert),key:readFileSync(key),minVersion:'TLSv1.2'}:null,...(proxy==='1'?{proxyConfiavel:true}:{})};
}
// Forma única do endereço: IPv4 embutido em IPv6 vira IPv4; IPv6 conta pelo prefixo /64, que é o que uma casa ou celular recebe.
function redeDoEndereco(ip){
 const v4=/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]??(isIP(ip)===4?ip:null);
 if(v4)return v4;
 if(isIP(ip)!==6)return ip;
 const [antes,depois]=new URL('http://['+ip.replace(/%.*$/,'')+']').hostname.slice(1,-1).split('::');
 const inicio=antes?antes.split(':'):[],fim=depois?depois.split(':'):[];
 const grupos=depois===undefined?inicio:[...inicio,...Array(8-inicio.length-fim.length).fill('0'),...fim];
 return grupos.slice(0,4).join(':')+'::/64';
}
// Endereço de quem fez o pedido, para o limite de logins. O cabeçalho X-Forwarded-For só vale com proxyConfiavel E quando a
// conexão vem da própria máquina; dele, só a última entrada, escrita pelo proxy (as anteriores o cliente pode inventar).
export function enderecoCliente(req,proxyConfiavel=false){
 const direto=redeDoEndereco(req.socket.remoteAddress||'local');
 if(!proxyConfiavel||!(direto.startsWith('127.')||/^::1$/.test(req.socket.remoteAddress)))return direto;
 const ultimo=String(req.headers['x-forwarded-for']??'').split(',').pop().trim();
 return isIP(ultimo)?redeDoEndereco(ultimo):direto;
}
