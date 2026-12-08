import {vinculoSnapshotValido,historicoChaves} from './assinatura-individual.js';
// Auditoria offline e somente leitura. Não reemite assinaturas, não imprime dados pessoais.
import {configuracaoBanco} from './configuracao-banco.js';
import {transaction,openConfiguredDb} from './fase1-db.js';
import {previa} from './apuracao.js';
import {ordenar,montarRelatorio} from './classificacao.js';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chaveRegistro, sha256, equalHex, verificarFicha } from './seguranca-registros.js';
export function auditarRegistros(path,secret){
 const db=new DatabaseSync(path,{readOnly:true});
 try{db.exec('PRAGMA query_only=ON; BEGIN;');return auditarRegistrosDb(db,secret,{sqlite:true});}finally{db.close();}
}
// O chamador PostgreSQL precisa abrir uma transação para obter uma visão estável
// em relação a todos os escritores W9 (advisory lock). Não é um teste físico do PG.
export function auditarPostgres(db,secret){if(db.backend!=='postgresql')throw Error('Backend PostgreSQL obrigatório');return transaction(db,()=>auditarRegistrosDb(db,secret));}
function auditarRegistrosDb(db,secret,{sqlite=false}={}){
 const mac=chaveRegistro(secret);
 const all=(s,...a)=>db.prepare(s).all(...a),get=(s,...a)=>db.prepare(s).get(...a);
 const falhas=[],avisos=[],contagens={enviadas:0,verificadas:0,rascunhos:0,manifestos:0,classificacoes:0};
 const add=(tipo,id,motivo)=>falhas.push({tipo,id,motivo});
 if(sqlite&&all('PRAGMA integrity_check').some(x=>x.integrity_check!=='ok'))add('banco',null,'integridade SQLite');
 if(sqlite&&all('PRAGMA foreign_key_check').length)add('banco',null,'chaves estrangeiras inválidas');
 for(const u of all('SELECT id,evento_id FROM usuario')){try{historicoChaves(db,u);}catch{add('chave',u.id,'histórico de chave inválido');}}
 const transicoes=all('SELECT * FROM ciclo_chave_avaliador'),logsChave=all("SELECT * FROM auditoria WHERE acao IN ('revogar_chave_local','recuperar_chave_local')");
 const corresponde=(c,a)=>{try{const b=JSON.parse(a.antes),d=JSON.parse(a.depois);return a.usuario_id===c.usuario_id&&a.evento_id===c.evento_id&&a.alvo===c.usuario_id&&a.acao===c.acao+'_chave_local'&&b.fingerprint===c.anterior&&d.em===c.em&&d.fingerprint===(c.fingerprint??c.anterior)&&d.motivo===c.motivo;}catch{return false;}};
 for(const c of transicoes)if(logsChave.filter(a=>corresponde(c,a)).length!==1)add('chave',c.id,'transição sem log único correspondente');
 for(const a of logsChave)if(transicoes.filter(c=>corresponde(c,a)).length!==1)add('chave',a.id,'log sem transição única correspondente');
 const politicas=all('SELECT * FROM politica_assinatura_evento'),logsPolitica=all("SELECT * FROM auditoria WHERE acao='exigir_assinatura_local'");
 const correspondePolitica=(p,a)=>{try{const d=JSON.parse(a.depois);return a.evento_id===p.evento_id&&a.alvo===p.evento_id&&a.usuario_id===p.operador_id&&d.em===p.em&&d.motivo===p.motivo;}catch{return false;}};
 for(const p of politicas)if(logsPolitica.filter(a=>correspondePolitica(p,a)).length!==1)add('politica',p.evento_id,'política sem log único correspondente');
 for(const a of logsPolitica)if(politicas.filter(p=>correspondePolitica(p,a)).length!==1)add('politica',a.id,'log sem política única correspondente');
 const logsEnvio=new Map();for(const a of all("SELECT * FROM auditoria WHERE acao='enviar'")){const list=logsEnvio.get(a.alvo)??[];list.push(a);logsEnvio.set(a.alvo,list);}
 for(const p of all('SELECT * FROM planilha')){const s=get('SELECT * FROM escala WHERE id=?',p.escala_id),r=get('SELECT * FROM registro_enviado WHERE escala_id=?',p.escala_id);if(p.status==='enviada')contagens.enviadas++;else contagens.rascunhos++;
  const v=verificarFicha(s,p,r,mac);if(v.estado==='verificado'){
   const logs=logsEnvio.get(p.escala_id)??[];
   const matches=logs.filter(a=>{try{const d=JSON.parse(a.depois);return a.evento_id===s.evento_id&&a.usuario_id===s.usuario_id&&d.payload===r.payload&&d.assinatura===r.assinatura&&d.status===p.status&&d.versao===p.versao&&d.nota===p.nota&&d.assinado_em===p.assinado_em&&JSON.stringify(d.dados)===p.dados;}catch{return false;}});
   if(logs.length!==1||matches.length!==1)add('auditoria',p.escala_id,'ficha autenticada sem log único e correspondente');
   contagens.verificadas++;if(!vinculoSnapshotValido(db,v.snapshot))add('ficha',p.escala_id,'chave individual divergente do vínculo');const h=v.snapshot.cabecalho,m=get('SELECT id,hash FROM apresentacao_manifesto WHERE grupo_id=?',s.grupo_id);
   if((h.apresentacao_id??null)!==(m?.id??null)||(h.manifesto_hash??null)!==(m?.hash??null))add('ficha',p.escala_id,'manifesto divergente do snapshot autenticado');
  }else if(v.estado!=='nao_enviada')add('ficha',p.escala_id,v.estado);
 }
 for(const r of all('SELECT r.escala_id FROM registro_enviado r LEFT JOIN planilha p ON p.escala_id=r.escala_id WHERE p.escala_id IS NULL'))add('ficha',r.escala_id,'registro órfão');
 for(const row of all('SELECT * FROM apresentacao_manifesto')){contagens.manifestos++;try{const m=JSON.parse(row.manifesto);const actual=all('SELECT id,usuario_id,quesito,danca_id FROM escala WHERE grupo_id=? ORDER BY id',row.grupo_id);const shape=a=>a.map(x=>[x.id,x.usuario_id,x.quesito,x.danca_id]).sort((a,b)=>a[0].localeCompare(b[0]));if(sha256(row.manifesto)!==row.hash||m.esquema!==1||['id','evento_id','grupo_id','grupo_origem_id','etapa','categoria'].some(k=>m[k]!==row[k])||JSON.stringify(shape(actual))!==JSON.stringify(shape(m.esperado)))throw Error();}catch{add('manifesto',row.id,'hash, identificação ou escala incompatível');}}
 // Reproduz o ranking histórico exclusivamente a partir das fichas autenticadas e dos descontos gravados.
 // Não usa o universo atual: novos manifestos não invalidam classificações históricas.
 for(const row of all('SELECT * FROM classificacao_demo')){
  contagens.classificacoes++;
  try{
   const s=JSON.parse(row.payload);
   if(!equalHex(row.hash,sha256(row.payload))||!equalHex(row.assinatura,mac(row.payload))||s.esquema!==1||s.homologavel!==false||['id','evento_id','usuario_id','etapa','categoria','criado_em'].some(k=>s[k]!==row[k]))throw Error('assinatura ou identificação inválida');
   if(!Array.isArray(s.universo)||!s.universo.length||!Array.isArray(s.ranking)||s.ranking.length!==s.universo.length||new Set(s.universo.map(m=>m.id)).size!==s.universo.length)throw Error('universo histórico inválido');
   const u={id:row.usuario_id,evento_id:row.evento_id,perfil:'coordenador'};
   const verify=id=>{const e=get('SELECT * FROM escala WHERE id=? AND evento_id=?',id,row.evento_id);const v=verificarFicha(e,get('SELECT * FROM planilha WHERE escala_id=?',id),get('SELECT * FROM registro_enviado WHERE escala_id=?',id),mac);return v.estado==='verificado'&&!vinculoSnapshotValido(db,v.snapshot)?{estado:'invalido'}:v;};
   const resultados=s.universo.map(m=>{
    const found=get('SELECT hash,etapa,categoria FROM apresentacao_manifesto WHERE id=? AND evento_id=?',m.id,row.evento_id);
    if(found?.hash!==m.hash||found.etapa!==row.etapa||found.categoria!==row.categoria)throw Error('manifesto histórico ausente ou divergente');
    const matches=s.ranking.filter(r=>r.apresentacao_id===m.id);
    if(matches.length!==1)throw Error('apresentação duplicada ou ausente no ranking');
    const r=previa(db,u,m.id,matches[0].descontos,verify);
    if(!r.completa)throw Error('fichas históricas ausentes ou inválidas');
    return r;
   });
   const ranking=ordenar(resultados);
   // Compara todos os campos, incluindo notas descartadas, descontos, identificação e hashes.
   if(JSON.stringify(ranking)!==JSON.stringify(s.ranking)||JSON.stringify(montarRelatorio(ranking))!==JSON.stringify(s.relatorio))throw Error('ranking ou relatório diverge das fichas autenticadas');
  }catch(e){add('classificacao',row.id,e.message||'classificação inválida');}
 }

 for(const r of all('SELECT a.id FROM auditoria a JOIN usuario u ON u.id=a.usuario_id WHERE a.evento_id<>u.evento_id'))add('auditoria',r.id,'usuário de outro evento');
 for(const a of all("SELECT alvo FROM auditoria a WHERE acao='enviar' AND NOT EXISTS(SELECT 1 FROM planilha p WHERE p.escala_id=a.alvo AND p.status='enviada')"))add('auditoria',a.alvo,'envio registrado sem ficha enviada');
 for(const a of all("SELECT alvo FROM auditoria a WHERE acao='salvar' AND NOT EXISTS(SELECT 1 FROM planilha p WHERE p.escala_id=a.alvo)"))add('auditoria',a.alvo,'rascunho registrado sem ficha');
 if(!contagens.enviadas&&!contagens.classificacoes)avisos.push('Nenhum registro assinado: não é possível comprovar a chave fornecida.');
 avisos.push('HMAC comprova integridade com chave do servidor, não assinatura individual nem ausência de exclusão por administrador. Manifestos têm hash, não HMAC. Não homologa regulamento ou competição.');
 return {ok:falhas.length===0,contagens,falhas,avisos};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{let r;if(process.argv[2]==='--postgres'&&process.argv.length===3){if(configuracaoBanco().backend!=='postgresql')throw Error('Configure explicitamente o backend PostgreSQL antes de auditar');const db=openConfiguredDb();try{r=auditarPostgres(db,process.env.W9_SIGNING_KEY);}finally{db.close();}}else{if(process.argv.length!==3)throw Error('Uso: W9_SIGNING_KEY=... node src/auditar-registros.js BANCO | --postgres');r=auditarRegistros(process.argv[2],process.env.W9_SIGNING_KEY);}console.log(JSON.stringify(r,null,2));if(!r.ok)process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=1;}}
