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
 return {host,port,tls:cert?{cert:readFileSync(cert),key:readFileSync(key),minVersion:'TLSv1.2'}:null};
}
