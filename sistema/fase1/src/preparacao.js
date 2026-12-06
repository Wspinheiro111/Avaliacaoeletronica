// Preparação administrativa demonstrativa. Chamadas de escrita dentro de transaction().
import { id, digest, audit } from './fase1-db.js';
import { fecharManifesto } from './apuracao.js';
const QD=['correcao','interpretacao','harmonia','musica'], QG=['indumentaria','entrada','saida'];
const cats=['mirim','juvenil','adulta','chiru','veterana','vaqueano'];
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const get=(db,s,...p)=>db.prepare(s).get(...p), all=(db,s,...p)=>db.prepare(s).all(...p);
const str=(v,max=120)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const coord=u=>{if(u.perfil!=='coordenador')fail(403,'Somente coordenação');};
const grupoCols='id,nome,cidade,regiao,estado,categoria';
export function dadosPreparacao(db,u){
 coord(u);
 return {estado:'demonstracao',grupos:all(db,`SELECT ${grupoCols} FROM grupo g WHERE evento_id=? AND NOT EXISTS(SELECT 1 FROM apresentacao_manifesto m WHERE m.grupo_id=g.id AND m.grupo_origem_id<>g.id) ORDER BY nome,id`,u.evento_id),
  avaliadores:all(db,"SELECT id,nome,quesito FROM usuario WHERE evento_id=? AND perfil='avaliador' ORDER BY nome,id",u.evento_id),
  dancas:all(db,'SELECT d.id,d.nome FROM danca d JOIN evento e ON e.regulamento_id=d.regulamento_id WHERE e.id=? ORDER BY d.nome',u.evento_id)};
}
export function cadastrarGrupo(db,u,b){
 coord(u);
 if(!b||!['nome','cidade','regiao'].every(k=>str(b[k]))||!str(b.estado,2)||!/^[A-Z]{2}$/.test(b.estado)||!cats.includes(b.categoria)||typeof b.requisicao!=='string'||!/^[a-f0-9]{32}$/.test(b.requisicao))fail(400,'Informe identificação completa, categoria e identificador de solicitação válido');
 const grupo={id:'g-'+digest(JSON.stringify([u.evento_id,b.requisicao])),nome:b.nome,cidade:b.cidade,regiao:b.regiao,estado:b.estado,categoria:b.categoria};
 const old=get(db,`SELECT ${grupoCols} FROM grupo WHERE id=? AND evento_id=?`,grupo.id,u.evento_id);
 if(old){if(Object.keys(grupo).some(k=>grupo[k]!==old[k]))fail(409,'Solicitação de cadastro reutilizada com outros dados');return {...grupo,repeticao:true};}
 db.prepare('INSERT INTO grupo VALUES(?,?,?,?,?,?,?)').run(grupo.id,u.evento_id,grupo.nome,grupo.cidade,grupo.regiao,grupo.estado,grupo.categoria);
 audit(db,u,'preparacao_grupo',grupo.id,null,grupo);return grupo;
}
export function prepararApresentacao(db,u,b){
 coord(u);
 if(!b||!str(b.grupo_origem_id)||!str(b.etapa)||!Array.isArray(b.dancas)||b.dancas.length!==3||!b.dancas.every(x=>str(x))||new Set(b.dancas).size!==3||!b.avaliadores||typeof b.avaliadores!=='object'||Array.isArray(b.avaliadores)||Object.keys(b.avaliadores).sort().join(',')!==[...QD,...QG].sort().join(','))fail(400,'Informe grupo, etapa, três danças distintas e todos os quesitos');
 const g=get(db,'SELECT * FROM grupo WHERE id=? AND evento_id=?',b.grupo_origem_id,u.evento_id);
 if(!g||get(db,'SELECT 1 FROM apresentacao_manifesto WHERE grupo_id=? AND grupo_origem_id<>?',g.id,g.id))fail(404,'Grupo de origem indisponível');
 const ev=get(db,'SELECT regulamento_id FROM evento WHERE id=?',u.evento_id);
 const roster={};
 for(const q of [...QD,...QG]){
  const a=b.avaliadores[q],min=QD.includes(q)||q==='indumentaria'?1:0,max=q==='interpretacao'?5:['musica','indumentaria'].includes(q)?1:3;
  if(!Array.isArray(a)||a.length<min||a.length>max||!a.every(x=>str(x))||new Set(a).size!==a.length)fail(400,'Escala inválida: '+q);
  for(const uid of a)if(!get(db,"SELECT 1 FROM usuario WHERE id=? AND evento_id=? AND perfil='avaliador' AND quesito=?",uid,u.evento_id,q))fail(400,'Avaliador incompatível: '+q);
  roster[q]=[...a];
 }
 for(const d of b.dancas)if(!get(db,'SELECT 1 FROM danca WHERE id=? AND regulamento_id=?',d,ev.regulamento_id))fail(400,'Dança fora do regulamento');
 // Mesmo pedido após resposta perdida recupera o manifesto, mas jamais cria outra apresentação.
 const old=get(db,'SELECT * FROM apresentacao_manifesto WHERE evento_id=? AND grupo_origem_id=? AND etapa=? AND categoria=?',u.evento_id,g.id,b.etapa,g.categoria);
 if(old){if(digest(old.manifesto)!==old.hash)fail(409,'Manifesto inválido');const m=JSON.parse(old.manifesto);if(m.esquema!==1||m.id!==old.id||m.evento_id!==u.evento_id||m.grupo_id!==old.grupo_id||m.grupo_origem_id!==g.id||m.etapa!==b.etapa||m.categoria!==g.categoria||m.regulamento_id!==ev.regulamento_id)fail(409,'Manifesto inconsistente');const sameD=JSON.stringify(m.dancas.map(d=>d.id))===JSON.stringify(b.dancas);const sameA=[...QD,...QG].every(q=>JSON.stringify([...new Set(m.esperado.filter(s=>s.quesito===q).map(s=>s.usuario_id))])===JSON.stringify(roster[q]));if(!sameD||!sameA)fail(409,'Apresentação já fechada com outra composição');return {...m,hash:old.hash,repeticao:true};}
 const gid=id();db.prepare('INSERT INTO grupo VALUES(?,?,?,?,?,?,?)').run(gid,u.evento_id,g.nome,g.cidade,g.regiao,g.estado,g.categoria);
 const insert=db.prepare('INSERT INTO escala VALUES(?,?,?,?,?,?,?)');
 for(const q of [...QD,...QG])for(const d of QD.includes(q)?b.dancas:[null])for(const uid of roster[q])insert.run(id(),u.evento_id,ev.regulamento_id,gid,d,uid,q);
 // A mesma transação cria o grupo, toda a escala e o manifesto; nenhum estado parcial é visível.
 return fecharManifesto(db,u,{grupo_id:gid,grupo_origem_id:g.id,etapa:b.etapa,dancas:b.dancas,avaliadores:roster});
}
