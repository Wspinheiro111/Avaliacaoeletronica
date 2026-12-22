import {estadoChave,exigeAssinaturaIndividual,desafio,validarProva,vinculoSnapshotValido} from './assinatura-individual.js';
import {dadosPreparacao,cadastrarGrupo,prepararApresentacao} from './preparacao.js';
import { comprovante, lerCodigo } from './comprovante.js';
import { gerarClassificacao, lerClassificacao } from './classificacao.js';
import { cabecalhoApresentacao, fecharManifesto, listarManifestos, previa } from './apuracao.js';
import { COMPLEMENTARES } from './quesitos-complementares.js';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { configuracaoRede, enderecoCliente } from './rede-local.js';
import { chaveRegistro, equalHex, verificarFicha } from './seguranca-registros.js';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {setTimeout as esperar} from 'node:timers/promises';
import { encerrarSemBanco } from './queda-banco.js';
import { openConfiguredDb, digest, passwordMatches, passwordHash, transaction, audit, now } from './fase1-db.js';
import { avaliar } from './avaliacao.js';
import {fichaPorCategoria} from './painel-contextual.js';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const isText=(v,max=4000)=>typeof v==='string'&&v.length<=max;
export const avaliarCorrecao=(ficha,dados,regra,enviar=false)=>avaliar('correcao',ficha,dados,regra,'truncar',enviar);
const dummy=passwordHash('000000');
// Limite de logins: só falhas contam. O endereço é compartilhado (rede do evento), por isso aceita mais falhas que a conta.
const LOGIN_JANELA_MS=600000,LOGIN_MAX_ENDERECO=100,LOGIN_MAX_CONTA=5;
export function createApp({db,secret,tls=null,proxyConfiavel=false}){
 const mac=chaveRegistro(secret);

 const html=readFileSync(new URL('../public/fase1.html',import.meta.url));
 const js=readFileSync(new URL('../public/fase1.js',import.meta.url));
 const localJs=readFileSync(new URL('../public/rascunho-local.js',import.meta.url));
 const signingJs=readFileSync(new URL('../public/assinatura-local.js',import.meta.url));
 const offlineJs=readFileSync(new URL('../public/fichas-offline.js',import.meta.url));
 const pacoteJs=readFileSync(new URL('../public/pacote-offline.js',import.meta.url));
 const workerJs=readFileSync(new URL('../public/sw.js',import.meta.url));
 const proofJs=readFileSync(new URL('../public/comprovante-layout.js',import.meta.url));
 const get=(sql,...a)=>db.prepare(sql).get(...a);
 const all=(sql,...a)=>db.prepare(sql).all(...a);
 const scope=`SELECT s.*,COALESCE(d.nome,'Apresentação do grupo') danca,d.itens,g.nome grupo,g.cidade grupo_cidade,g.regiao grupo_regiao,g.estado grupo_estado,g.categoria,e.nome evento,e.promotora,e.cidade,e.regiao,e.estado,e.arredondamento,o.nome mtg,r.versao regulamento,r.config,u.nome avaliador FROM escala s LEFT JOIN danca d ON d.id=s.danca_id JOIN grupo g ON g.id=s.grupo_id JOIN evento e ON e.id=s.evento_id JOIN org o ON o.id=e.org_id JOIN regulamento r ON r.id=e.regulamento_id JOIN usuario u ON u.id=s.usuario_id`;
 const access=(u,id)=>{const s=get(scope+' WHERE s.id=? AND s.evento_id=?',id,u.evento_id);if(!s||!(u.perfil==='coordenador'||u.perfil==='avaliador'&&u.id===s.usuario_id&&u.quesito===s.quesito))fail(404,'Ficha indisponível');return s;};
 const fichaEfetiva=s=>COMPLEMENTARES.includes(s.quesito)?JSON.parse(s.itens):fichaPorCategoria(JSON.parse(s.itens),JSON.parse(s.config),s.categoria);
 const liveSheet=s=>{const {itens,config,...cabecalho}=s;const regra=JSON.parse(config)[s.quesito];return {cabecalho:{...cabecalho,...cabecalhoApresentacao(db,s.grupo_id)},ficha:COMPLEMENTARES.includes(s.quesito)?regra?.itens:fichaEfetiva(s)[s.quesito],regra};};
 const conferirManifesto=(s,b)=>{const atual=cabecalhoApresentacao(db,s.grupo_id).manifesto_hash??null;if((b.manifesto_hash??null)!==atual)fail(409,'Manifesto alterado; reabra a ficha antes de confirmar');};
 const verify=(s,p)=>{const v=verificarFicha(s,p,get('SELECT * FROM registro_enviado WHERE escala_id=?',s.id),mac);return v.estado==='verificado'&&!vinculoSnapshotValido(db,v.snapshot)?{estado:'invalido'}:v;};
 const sheet=s=>{const p=get('SELECT * FROM planilha WHERE escala_id=?',s.id);const v=verify(s,p);if(v.estado==='invalido')fail(409,'Integridade do registro não confirmada');const {snapshot,...integridade}=v;const base=snapshot?{cabecalho:snapshot.cabecalho,ficha:snapshot.ficha,regra:snapshot.regra}:liveSheet(s);return {...base,integridade,planilha:p?{...p,dados:JSON.parse(p.dados)}:null};};
 const session=req=>{const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!token)fail(401,'Login necessário');const u=get('SELECT u.* FROM sessao s JOIN usuario u ON u.id=s.usuario_id WHERE s.token=? AND s.expira>?',digest(token),Date.now());if(!u)fail(401,'Sessão inválida');return u;};
 async function body(req){if(req.headers['content-type']?.split(';')[0]!=='application/json')fail(415,'Use JSON');let size=0;const chunks=[];for await(const x of req){size+=x.length;if(size>128000)fail(413,'Dados excessivos');chunks.push(x);}try{return JSON.parse(Buffer.concat(chunks));}catch{fail(400,'JSON inválido');}}
 function send(res,status,data,type='application/json; charset=utf-8'){res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'Referrer-Policy':'no-referrer',...(tls?{'Strict-Transport-Security':'max-age=86400'}:{})});res.end(type.startsWith('application/json')?JSON.stringify(data):data);}
 const indisponivelPg=e=>e instanceof AggregateError?e.errors.some(indisponivelPg):
  /^(W9_PG_INDISPONIVEL|W9_PG_ESCRITOR_OCUPADO|W9_CONEXAO_ENCERRADA|W9_SCHEMA_SESSAO|W9_PG_DURABILIDADE|08[A-Z0-9]{3}|57P0[123]|53300|55P03|57014|ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT)$/.test(e.code??'');
 const snapshot=fn=>transaction(db,fn,{leitura:true});
 // Só aguarda de forma assíncrona se o banco recusou o lock antes de executar o callback.
 // Falhas de consulta ou COMMIT nunca são repetidas pelo servidor.
 const escrever=async fn=>{
  const prazo=performance.now()+1500;
  for(;;){
   try{return transaction(db,fn);}
   catch(e){
    if(e.code!=='W9_PG_ESCRITOR_OCUPADO'||performance.now()>=prazo)throw e;
    await esperar(25);
   }
  }
 };
 const handler=async(req,res)=>{try{
  const path=new URL(req.url,'http://localhost').pathname,m=req.method;
  if(m==='GET'&&path==='/')return send(res,200,html,'text/html; charset=utf-8');
  if(m==='GET'&&path==='/pacote-offline.js')return send(res,200,pacoteJs,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/sw.js')return send(res,200,workerJs,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/fichas-offline.js')return send(res,200,offlineJs,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/fase1.js')return send(res,200,js,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/rascunho-local.js')return send(res,200,localJs,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/assinatura-local.js')return send(res,200,signingJs,'text/javascript; charset=utf-8');
  if(m==='GET'&&path==='/comprovante-layout.js')return send(res,200,proofJs,'text/javascript; charset=utf-8');
  if(m==='POST'&&path==='/api/login'){
   const b=await body(req);if(!b||!isText(b.evento,100)||!isText(b.login,100)||typeof b.pin!=='string'||!/^\d{6}$/.test(b.pin))fail(400,'Credenciais inválidas');
   const t=Date.now(),chaveEndereco='ip:'+digest(enderecoCliente(req,proxyConfiavel)),chaveConta='conta:'+digest(JSON.stringify([b.evento,b.login]));
   // Limite compartilhado por processos e preservado após reinício do servidor. A tentativa é contada ANTES de conferir o PIN
   // (pedidos simultâneos não passam do limite) e devolvida ao endereço quando o login dá certo.
   const allowed=await escrever(()=>{
    db.prepare('DELETE FROM tentativa_login WHERE desde<=?').run(t-LOGIN_JANELA_MS);
    const bump=db.prepare('INSERT INTO tentativa_login VALUES(?,?,1) ON CONFLICT(chave) DO UPDATE SET quantidade=tentativa_login.quantidade+1');
    const count=k=>get('SELECT quantidade FROM tentativa_login WHERE chave=?',k)?.quantidade||0;
    // Insistir numa conta já travada não confere PIN nenhum, então também não gasta o limite do endereço.
    if(count(chaveEndereco)>=LOGIN_MAX_ENDERECO||count(chaveConta)>=LOGIN_MAX_CONTA)return false;
    bump.run(chaveEndereco,t);bump.run(chaveConta,t);
    return true;
   });
   if(!allowed)fail(429,'Muitas tentativas; aguarde 10 minutos');
   const u=get('SELECT * FROM usuario WHERE evento_id=? AND login=?',b.evento,b.login);if(!passwordMatches(b.pin,u?.hash||dummy)||!u)fail(401,'Credenciais inválidas');
   const token=randomBytes(32).toString('hex');await escrever(()=>{const current=get('SELECT * FROM usuario WHERE id=? AND evento_id=? AND login=?',u.id,b.evento,b.login);if(!current||current.hash!==u.hash||current.perfil!==u.perfil||current.quesito!==u.quesito)fail(401,'Credenciais alteradas; entre novamente');db.prepare('DELETE FROM sessao WHERE expira<=?').run(t);db.prepare('INSERT INTO sessao VALUES(?,?,?)').run(digest(token),u.id,t+8*3600000);audit(db,u,'login',u.id);db.prepare('DELETE FROM tentativa_login WHERE chave=? OR (chave=? AND quantidade<=1)').run(chaveConta,chaveEndereco);db.prepare('UPDATE tentativa_login SET quantidade=quantidade-1 WHERE chave=? AND quantidade>1').run(chaveEndereco);});const identity=JSON.stringify([u.evento_id,u.id]);return send(res,200,{token,perfil:u.perfil,nome:u.nome,...(u.perfil==='avaliador'?{localScope:mac('w9:local-scope:v1:'+identity),localKey:mac('w9:local-key:v1:'+identity),chaveIndividual:estadoChave(db,u).estado==='ativa'?estadoChave(db,u).ultima.fingerprint:null,estadoChave:estadoChave(db,u).estado,chaveAnterior:estadoChave(db,u).ultima?.fingerprint??null,assinaturaObrigatoria:exigeAssinaturaIndividual(db,u.evento_id)}:{})});
  }
  if(m==='GET'&&path==='/api/planilhas')return send(res,200,snapshot(()=>{
   const u=session(req);
   if(!['avaliador','coordenador'].includes(u.perfil))fail(403,'Sem acesso');
   return all("SELECT s.id,s.quesito,COALESCE(d.nome,'Apresentação do grupo') danca,g.nome grupo,u.nome avaliador,p.status,p.nota FROM escala s LEFT JOIN danca d ON d.id=s.danca_id JOIN grupo g ON g.id=s.grupo_id JOIN usuario u ON u.id=s.usuario_id LEFT JOIN planilha p ON p.escala_id=s.id WHERE s.evento_id=?"+(u.perfil==='avaliador'?' AND s.usuario_id=? AND s.quesito=?':''),... (u.perfil==='avaliador'?[u.evento_id,u.id,u.quesito]:[u.evento_id])).map(row=>{if(row.status!=='enviada')return row;const v=verify(access(u,row.id),get('SELECT * FROM planilha WHERE escala_id=?',row.id));if(v.estado!=='verificado')return {...row,nota:null,integridade:v.estado};const h=v.snapshot.cabecalho;return {...row,danca:h.danca,grupo:h.grupo,avaliador:h.avaliador,integridade:v.estado};});
  }));
  if(m==='POST'&&path==='/api/comprovantes/verificar'){
   const b=await body(req);
   const c=lerCodigo(b?.codigo);
   return send(res,200,snapshot(()=>{
    const s=access(session(req),c.id);
    const v=verify(s,get('SELECT * FROM planilha WHERE escala_id=?',s.id));
    if(v.estado!=='verificado'||!equalHex(c.hash,v.hash))fail(409,'Código não corresponde ao registro autenticado');
    return comprovante(v,s.id);
   }));
  }
  const match=path.match(/^\/api\/planilhas\/([^/]+)(?:\/(enviar|calcular|integridade|comprovante))?$/);
  if(match&&m==='GET'&&[undefined,'integridade','comprovante'].includes(match[2])){
   return send(res,200,snapshot(()=>{
    const s=access(session(req),match[1]);
    if(!match[2])return sheet(s);
    const v=verify(s,get('SELECT * FROM planilha WHERE escala_id=?',s.id));
    if(match[2]==='comprovante')return comprovante(v,s.id);
    const {snapshot:_,...integridade}=v;
    return integridade;
   }));
  }
  const u=session(req);
  if(m==='POST'&&path==='/api/logout'){await escrever(()=>{const atual=session(req);db.prepare('DELETE FROM sessao WHERE token=?').run(digest(req.headers.authorization.slice(7)));audit(db,atual,'logout',atual.id);});return send(res,200,{ok:true});}
  if(m==='GET'&&path==='/api/preparacao')return send(res,200,dadosPreparacao(db,u));
  if(m==='POST'&&['/api/preparacao/grupos','/api/preparacao/apresentacoes'].includes(path)){
   if(u.perfil!=='coordenador')fail(403,'Somente coordenação');const b=await body(req);const fresh=session(req);
   const result=await escrever(()=>{const locked=session(req);if(locked.id!==fresh.id||locked.evento_id!==fresh.evento_id)fail(401,'Sessão alterada');return path.endsWith('/grupos')?cadastrarGrupo(db,locked,b):prepararApresentacao(db,locked,b);});return send(res,result.repeticao?200:201,result);
  }
  if(m==='GET'&&path==='/api/apresentacoes')return send(res,200,listarManifestos(db,u));
  if(m==='POST'&&path==='/api/apresentacoes'){if(u.perfil!=='coordenador')fail(403,'Somente coordenação');const b=await body(req);const fresh=session(req);return send(res,201,await escrever(()=>fecharManifesto(db,session(req),b)));}
  const ap=path.match(/^\/api\/apresentacoes\/([^/]+)\/previa$/);
  if(m==='POST'&&ap){if(u.perfil!=='coordenador')fail(403,'Somente coordenação');const b=await body(req);const fresh=session(req);return send(res,200,await escrever(()=>{const locked=session(req);if(locked.id!==fresh.id||locked.evento_id!==fresh.evento_id||locked.perfil!=='coordenador')fail(401,'Sessão alterada');return previa(db,locked,ap[1],b,id=>{const s=access(locked,id);return verify(s,get('SELECT * FROM planilha WHERE escala_id=?',id));});}));}
  if(m==='POST'&&path==='/api/classificacoes-demo'){if(u.perfil!=='coordenador')fail(403,'Somente coordenação');const b=await body(req);const fresh=session(req);const result=await escrever(()=>gerarClassificacao(db,session(req),b,id=>{const s=access(fresh,id);return verify(s,get('SELECT * FROM planilha WHERE escala_id=?',id));},mac));return send(res,result.ranking?201:200,result);}
  const cl=path.match(/^\/api\/classificacoes-demo\/([^/]+)$/);
  if(m==='GET'&&cl)return send(res,200,lerClassificacao(db,u,cl[1],(p,a)=>equalHex(a,mac(p))));
  if(m==='GET'&&path==='/api/dancas'){if(!['avaliador','coordenador'].includes(u.perfil))fail(403,'Sem acesso');return send(res,200,all('SELECT d.id,d.nome FROM danca d JOIN evento e ON e.regulamento_id=d.regulamento_id WHERE e.id=? ORDER BY d.nome',u.evento_id));}
  if(match){const s=access(u,match[1]);if(u.perfil!=='avaliador'||u.id!==s.usuario_id)fail(403,'Somente avaliador designado');const b=await body(req);const fresh=session(req);if(fresh.id!==u.id||fresh.evento_id!==u.evento_id||fresh.perfil!==u.perfil||fresh.quesito!==u.quesito)fail(401,'Sessão alterada');if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'Dados inválidos');
   // Escala e regra são novamente lidas dentro da transação; a nota jamais vem do cliente.
   if(m==='POST'&&match[2]==='calcular'){const current=access(fresh,s.id);conferirManifesto(current,b);if(get('SELECT status FROM planilha WHERE escala_id=?',s.id)?.status==='enviada')fail(409,'Ficha já enviada');return send(res,200,avaliar(current.quesito,fichaEfetiva(current),b.dados,JSON.parse(current.config),current.arredondamento));}
   if(!(m==='PUT'&&!match[2]||m==='POST'&&match[2]==='enviar'))fail(405,'Método inválido');
   const result=await escrever(()=>{const locked=session(req);if(locked.id!==fresh.id||locked.evento_id!==fresh.evento_id||locked.perfil!=='avaliador'||locked.quesito!==fresh.quesito)fail(401,'Sessão alterada');const current=access(locked,s.id);conferirManifesto(current,b);const old=get('SELECT * FROM planilha WHERE escala_id=?',s.id);const enviar=match[2]==='enviar';const requisicao=b.requisicao===undefined?null:b.requisicao;if(requisicao!==null&&(!enviar||typeof requisicao!=='string'||!/^[-a-zA-Z0-9_]{16,100}$/.test(requisicao)))fail(400,'Identificador de envio inválido');const requestHash=requisicao===null?null:digest(JSON.stringify({versao:b.versao,manifesto_hash:b.manifesto_hash??null,dados:b.dados}));if(old?.status==='enviada'){if(enviar&&requisicao!==null){const v=verify(current,old);if(v.estado==='verificado'&&v.snapshot.requisicao?.id===requisicao){if(v.snapshot.requisicao.hash!==requestHash)fail(409,'Identificador de envio reutilizado com dados diferentes');return {...old,dados:JSON.parse(old.dados),repeticao:true};}}fail(409,'Ficha já enviada');}if(!Number.isInteger(b.versao)||b.versao!==(old?.versao||0))fail(409,'Versão desatualizada; recarregue');const r=avaliar(current.quesito,fichaEfetiva(current),b.dados,JSON.parse(current.config),current.arredondamento,enviar);const estado=enviar?estadoChave(db,locked):null;if(estado?.estado==='revogada')fail(409,'Chave individual revogada; procure a coordenação para recuperação presencial');const chave=estado?.ultima??null;if(enviar&&!chave&&exigeAssinaturaIndividual(db,locked.evento_id))fail(409,'Evento exige assinatura individual; vincule a chave antes de enviar');if(!enviar&&(b.preparar_assinatura!==undefined||b.prova!==undefined))fail(400,'Assinatura somente no envio');if(b.preparar_assinatura!==undefined&&b.preparar_assinatura!==true)fail(400,'Preparação inválida');if(chave&&requisicao===null)fail(400,'Identificador de envio obrigatório para assinatura individual');if(b.preparar_assinatura&&b.prova!==undefined)fail(400,'Preparação não recebe assinatura');if(b.prova!==undefined&&(!b.prova||typeof b.prova.em!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(b.prova.em)))fail(400,'Horário do desafio inválido');const versao=b.versao+1, status=enviar?'enviada':'rascunho',em=enviar?(b.prova?.em??now()):null;let payload=enviar?JSON.stringify({esquema:1,...liveSheet(current),...r,versao,status,em,...(requisicao===null?{}:{requisicao:{id:requisicao,hash:requestHash}})}):null;if(b.preparar_assinatura)return chave?{modo:'individual',payload,desafio:desafio(mac,payload),fingerprint:chave.fingerprint,em,nota:r.nota}:{modo:'interno',nota:r.nota};if(enviar){const prova=validarProva({chave,prova:b.prova,payload,mac,equalHex});if(prova)payload=JSON.stringify({...JSON.parse(payload),assinatura_individual:prova});}const assinatura=enviar?mac(payload):null;const registro={...r,versao,status,assinatura,assinado_em:em};db.prepare('INSERT INTO planilha VALUES(?,?,?,?,?,?,?) ON CONFLICT(escala_id) DO UPDATE SET dados=excluded.dados,nota=excluded.nota,versao=excluded.versao,status=excluded.status,assinatura=excluded.assinatura,assinado_em=excluded.assinado_em').run(s.id,JSON.stringify(r.dados),r.nota,versao,status,assinatura,em);if(enviar)db.prepare('INSERT INTO registro_enviado VALUES(?,?,?,?)').run(s.id,payload,digest(payload),assinatura);audit(db,u,enviar?'enviar':'salvar',s.id,old,{...registro,payload:enviar?payload:null});return registro;});return send(res,200,result);
  }
  fail(404,'Rota inexistente');
 }catch(e){
   if(res.headersSent)return;
   if(db.backend==='postgresql'&&indisponivelPg(e)){
    return send(res,503,{erro:'Banco local indisponível. Preserve a cópia local e confirme o estado antes de reenviar.'});
   }
   if(!e.status)console.error(e);
   send(res,e.status||500,{erro:e.status?e.message:'Erro interno'});
  }};
 const server=tls?createHttpsServer(tls,handler):createServer(handler);
 server.requestTimeout=30000;server.headersTimeout=10000;server.keepAliveTimeout=5000;return server;
}
if(process.argv[1]?.endsWith('server.js')){
 const rede=configuracaoRede(),db=openConfiguredDb();
 try{
  const app=createApp({db,secret:process.env.W9_SIGNING_KEY,tls:rede.tls,proxyConfiavel:rede.proxyConfiavel});
  app.once('close',()=>db.close());
  encerrarSemBanco(db,app);
  const supervisionado=process.env.W9_SUPERVISIONADO==='1'&&typeof process.send==='function';
  if(supervisionado){
   let encerrando=false;
   const shutdown=()=>{
    if(encerrando)return;
    encerrando=true;
    app.close(()=>process.exit(0));
   };
   process.on('SIGTERM',shutdown);
   process.on('SIGINT',shutdown);
   process.on('disconnect',shutdown);
   process.on('message',m=>{
    if(m?.tipo!=='w9-health'||!Number.isSafeInteger(m.id)||encerrando)return;
    let ok=false;
    try{ok=app.listening&&db.prepare('SELECT 1 AS ok').get()?.ok===1;}catch{/* sem segredos na telemetria */}
    if(process.connected)process.send({tipo:'w9-health',id:m.id,ok});
   });
  }
  if(supervisionado&&!process.connected){db.close();process.exit(1);}
  app.listen(rede.port,rede.host,()=>{
   const url=(rede.tls?'https':'http')+'://'+(rede.host.includes(':')?'['+rede.host+']':rede.host)+':'+app.address().port;
   console.log('W9 local: '+url);
   if(supervisionado&&process.connected)process.send({tipo:'w9-ready',url});
  });
 }catch(e){db.close();throw e;}
}
