// Apuração demonstrativa. Nunca publica ou homologa resultados.
import { notaFinal, validas } from './calculo.js';
import { id, now, audit, digest } from './fase1-db.js';
const QD=['correcao','interpretacao','harmonia','musica'];
const QG=['indumentaria','entrada','saida'];
const MAX={correcao:3,interpretacao:4,harmonia:2,musica:1,indumentaria:10,entrada:10,saida:10};
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const get=(db,sql,...args)=>db.prepare(sql).get(...args);
const all=(db,sql,...args)=>db.prepare(sql).all(...args);
const str=(x,max=120)=>typeof x==='string'&&x.trim().length>0&&x===x.trim()&&x.length<=max;
const mil=(x,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=max&&Math.abs(x*1000-Math.round(x*1000))<1e-8;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function instalarApuracao(db){
 db.exec(`CREATE TABLE IF NOT EXISTS apresentacao_manifesto(
 id TEXT PRIMARY KEY, evento_id TEXT NOT NULL, grupo_id TEXT NOT NULL UNIQUE, grupo_origem_id TEXT NOT NULL, etapa TEXT NOT NULL, categoria TEXT NOT NULL, manifesto TEXT NOT NULL, hash TEXT NOT NULL, criado_em TEXT NOT NULL,
 FOREIGN KEY(evento_id,grupo_id) REFERENCES grupo(evento_id,id), FOREIGN KEY(evento_id,grupo_origem_id) REFERENCES grupo(evento_id,id), UNIQUE(evento_id,grupo_origem_id,etapa,categoria));
 CREATE TRIGGER IF NOT EXISTS manifesto_sem_update BEFORE UPDATE ON apresentacao_manifesto BEGIN SELECT RAISE(ABORT,'manifesto imutável'); END;
 CREATE TRIGGER IF NOT EXISTS manifesto_sem_delete BEFORE DELETE ON apresentacao_manifesto BEGIN SELECT RAISE(ABORT,'manifesto imutável'); END;
 CREATE TRIGGER IF NOT EXISTS manifesto_escala_insert BEFORE INSERT ON escala WHEN EXISTS(SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=NEW.grupo_id) BEGIN SELECT RAISE(ABORT,'manifesto fechado'); END;
 CREATE TRIGGER IF NOT EXISTS manifesto_escala_delete BEFORE DELETE ON escala WHEN EXISTS(SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=OLD.grupo_id) BEGIN SELECT RAISE(ABORT,'manifesto fechado'); END;
 CREATE TRIGGER IF NOT EXISTS manifesto_grupo_update BEFORE UPDATE OF categoria,evento_id,id ON grupo WHEN EXISTS(SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=OLD.id OR grupo_origem_id=OLD.id) BEGIN SELECT RAISE(ABORT,'participação fechada'); END;`);
}
export function cabecalhoApresentacao(db,grupo){const p=get(db,'SELECT id,etapa,grupo_origem_id,hash FROM apresentacao_manifesto WHERE grupo_id=?',grupo);return p?{apresentacao_id:p.id,etapa:p.etapa,grupo_origem_id:p.grupo_origem_id,manifesto_hash:p.hash}:{};}
function coord(u){if(u.perfil!=='coordenador')fail(403,'Somente coordenação');}
// Deve ser chamado dentro de BEGIN IMMEDIATE, antes de qualquer ficha da participação.
// Guardas de fechamento (D4): módulos acoplados (ex.: fase 2) registram, por banco, uma verificação que roda DENTRO da
// transação do manifesto, depois das validações da fase 1 e antes de gravar. Sem guarda registrada, nada muda.
const guardasManifesto=new WeakMap();
export const guardaManifestoRegistrada=(db,guarda)=>guardasManifesto.get(db)?.has(guarda)===true;
export function registrarGuardaManifesto(db,guarda){
 if(typeof guarda!=='function')throw Error('Guarda de manifesto inválida');
 const lista=guardasManifesto.get(db)??new Set();lista.add(guarda);guardasManifesto.set(db,lista);
 return ()=>lista.delete(guarda);
}
export function fecharManifesto(db,u,b){
 coord(u);
 if(!b||!str(b.grupo_id)||!str(b.grupo_origem_id)||!str(b.etapa)||!Array.isArray(b.dancas)||b.dancas.length!==3||!b.dancas.every(x=>str(x))||new Set(b.dancas).size!==3||!b.avaliadores||typeof b.avaliadores!=='object'||Array.isArray(b.avaliadores)||Object.keys(b.avaliadores).sort().join(',')!==[...QD,...QG].sort().join(','))fail(400,'Manifesto exige grupo, origem, etapa, três danças distintas e os sete quesitos explícitos');
 const g=get(db,'SELECT * FROM grupo WHERE id=? AND evento_id=?',b.grupo_id,u.evento_id), origem=get(db,'SELECT * FROM grupo WHERE id=? AND evento_id=?',b.grupo_origem_id,u.evento_id);
 if(!g||!origem)fail(404,'Grupo indisponível');if(g.categoria!==origem.categoria)fail(409,'Categoria da participação difere da origem');
 if(['nome','cidade','regiao','estado'].some(k=>g[k]!==origem[k]))fail(409,'Identificação da participação difere do grupo de origem');
 if(get(db,'SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=? OR (evento_id=? AND grupo_origem_id=? AND etapa=? AND categoria=?)',g.id,u.evento_id,origem.id,b.etapa,g.categoria))fail(409,'Apresentação já registrada');
 if((g.id!==origem.id&&get(db,'SELECT 1 FROM apresentacao_manifesto WHERE grupo_origem_id=?',g.id))||get(db,'SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=? AND grupo_origem_id<>?',origem.id,origem.id))fail(409,'Origem deve ser o grupo canônico');
 if(get(db,'SELECT 1 FROM planilha p JOIN escala s ON s.id=p.escala_id WHERE s.grupo_id=?',g.id))fail(409,'Manifesto deve anteceder todos os rascunhos e envios');
 const evento=get(db,'SELECT e.*,r.config FROM evento e JOIN regulamento r ON r.id=e.regulamento_id WHERE e.id=?',u.evento_id);
 const regras=JSON.parse(evento.config);
 if(regras.motor!=='enart-legado'||regras.estado!=='rascunho')fail(409,'Apenas configuração demonstrativa suportada');
 const dancas=b.dancas.map(d=>{const row=get(db,'SELECT id,nome FROM danca WHERE id=? AND regulamento_id=?',d,evento.regulamento_id);if(!row)fail(400,'Dança fora do regulamento');return {...row};});
 const esperado=[];
 for(const q of [...QD,...QG]){
  const roster=b.avaliadores[q],min=QD.includes(q)||q==='indumentaria'?1:0,max=q==='interpretacao'?5:['musica','indumentaria'].includes(q)?1:3;
  if(!Array.isArray(roster)||roster.length<min||roster.length>max||!roster.every(x=>str(x))||new Set(roster).size!==roster.length)fail(400,'Quantidade ou avaliadores incompatíveis: '+q);
  if(['correcao','interpretacao','harmonia'].includes(q)&&regras[q]?.agregacao!=='soma')fail(409,'Agregação por média ainda não homologada; prévia recusada');
  for(const uid of roster){const user=get(db,"SELECT id FROM usuario WHERE id=? AND evento_id=? AND perfil='avaliador' AND quesito=?",uid,u.evento_id,q);if(!user)fail(400,'Avaliador incompatível: '+q);}
  for(const d of QD.includes(q)?dancas.map(x=>x.id):[null])for(const uid of roster){const s=get(db,'SELECT id FROM escala WHERE evento_id=? AND grupo_id=? AND quesito=? AND usuario_id=? AND danca_id IS NOT DISTINCT FROM ?',u.evento_id,g.id,q,uid,d);if(!s)fail(409,'Escala prevista ausente: '+q);esperado.push({id:s.id,quesito:q,danca_id:d,usuario_id:uid});}
 }
 const existentes=all(db,'SELECT id FROM escala WHERE grupo_id=? ORDER BY id',g.id).map(x=>x.id).sort();if(!same(existentes,esperado.map(x=>x.id).sort()))fail(409,'Escala possui fichas não previstas');
 for(const guarda of guardasManifesto.get(db)??[])guarda(db,u,{grupo:g,origem,etapa:b.etapa,dancas,avaliadores:b.avaliadores,regras,evento});
 const manifest={esquema:1,id:id(),evento_id:u.evento_id,regulamento_id:evento.regulamento_id,arredondamento:evento.arredondamento,grupo_id:g.id,grupo_origem_id:origem.id,grupo:g.nome,grupo_cidade:g.cidade,grupo_regiao:g.regiao,grupo_estado:g.estado,categoria:g.categoria,etapa:b.etapa,dancas,esperado};
 const payload=JSON.stringify(manifest),hash=digest(payload);db.prepare('INSERT INTO apresentacao_manifesto VALUES(?,?,?,?,?,?,?,?,?)').run(manifest.id,u.evento_id,g.id,origem.id,b.etapa,g.categoria,payload,hash,now());audit(db,u,'fechar_manifesto',manifest.id,null,{hash,manifest});return {...manifest,hash};
}
export function listarManifestos(db,u){coord(u);return all(db,'SELECT id,grupo_id,grupo_origem_id,etapa,categoria,hash FROM apresentacao_manifesto WHERE evento_id=? ORDER BY etapa,grupo_id',u.evento_id);}
// verifySheet deve retornar registro íntegro e snapshot autenticado, não uma nota fornecida pelo cliente.
export function previa(db,u,apresentacao,b,verifySheet){
 coord(u);const row=get(db,'SELECT * FROM apresentacao_manifesto WHERE id=? AND evento_id=?',apresentacao,u.evento_id);if(!row)fail(404,'Apresentação indisponível');
 if(digest(row.manifesto)!==row.hash)fail(409,'Manifesto inválido');const m=JSON.parse(row.manifesto);
 if(m.esquema!==1||m.id!==row.id||m.evento_id!==row.evento_id||m.grupo_id!==row.grupo_id||m.grupo_origem_id!==row.grupo_origem_id||m.etapa!==row.etapa||m.categoria!==row.categoria)fail(409,'Manifesto inconsistente');
 if(!b||!mil(b.tpo,100)||!mil(b.reg,100)||!str(b.justificativa,1000))fail(400,'Informe TPO e REG explicitamente, com justificativa; valores demonstrativos');
 const actual=all(db,'SELECT id FROM escala WHERE grupo_id=? ORDER BY id',m.grupo_id).map(x=>x.id).sort();if(!same(actual,m.esperado.map(s=>s.id).sort()))fail(409,'Escala divergente do manifesto');
 const fichas=[],pendencias=[];
 for(const s of m.esperado){const v=verifySheet(s.id);if(v.estado!=='verificado'){pendencias.push({id:s.id,quesito:s.quesito,estado:v.estado});continue;}const a=v.snapshot,h=a.cabecalho;
  if(h.apresentacao_id!==m.id||h.manifesto_hash!==row.hash||h.grupo_id!==m.grupo_id||h.evento_id!==m.evento_id||h.regulamento_id!==m.regulamento_id||h.arredondamento!==m.arredondamento||h.quesito!==s.quesito||h.danca_id!==s.danca_id||h.usuario_id!==s.usuario_id||!mil(a.nota,MAX[s.quesito])||(s.quesito==='indumentaria'&&!mil(a.dados?.descontoIND,2))){pendencias.push({id:s.id,quesito:s.quesito,estado:'snapshot_incompativel'});continue;}
  fichas.push({...s,nota:a.nota,ind:s.quesito==='indumentaria'?a.dados.descontoIND:undefined,hash:v.hash});
 }
 const base={estado:'demonstracao',homologavel:false,apresentacao_id:m.id,etapa:m.etapa,categoria:m.categoria,grupo:m.grupo,grupo_cidade:m.grupo_cidade??null,grupo_regiao:m.grupo_regiao??null,grupo_estado:m.grupo_estado??null,manifesto_hash:row.hash,esperadas:m.esperado.length,verificadas:fichas.length};
 if(pendencias.length)return {...base,completa:false,pendencias,resultado:null};
 const por=(q,d)=>fichas.filter(x=>x.quesito===q&&x.danca_id===d);
 const matr=q=>m.dancas.map(d=>por(q,d.id).map(x=>x.nota));
 const ind=fichas.find(x=>x.quesito==='indumentaria').ind;
 const resultado=notaFinal({correcaoPorDanca:matr('correcao'),interpretacaoPorDanca:matr('interpretacao'),harmoniaPorDanca:matr('harmonia'),musicaPorDanca:matr('musica').map(x=>x[0]),ind,tpo:b.tpo,reg:b.reg});
 const detalhes=m.dancas.map(d=>({...d,quesitos:Object.fromEntries(QD.map(q=>{const fs=por(q,d.id);return [q,validas(fs.map(x=>x.nota)).map((v,i)=>({...fs[i],descartada:v.descartada}))];}))}));
 return {...base,completa:true,resultado,detalhes,descontos:{ind,tpo:b.tpo,reg:b.reg,justificativa:b.justificativa},aviso:'Prévia não oficial; média, classificação, truncamento global e regras de descontos não homologados.'};
}
