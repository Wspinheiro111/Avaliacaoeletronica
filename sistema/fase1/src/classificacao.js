// Classificação exclusivamente demonstrativa. Não é homologação nem publicação.
import {id, now, audit, digest} from './fase1-db.js';
import {previa} from './apuracao.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const get=(db,sql,...args)=>db.prepare(sql).get(...args);
const all=(db,sql,...args)=>db.prepare(sql).all(...args);
const coord=u=>{if(u.perfil!=='coordenador')fail(403,'Somente coordenação');};
const text=(x,max=120)=>typeof x==='string'&&x.length>0&&x.length<=max&&x.trim()===x;
const Q=['total','correcao','interpretacao','harmonia','musica'];
const key=n=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*1000))||Math.abs(n*1000-Math.round(n*1000))>1e-8)fail(409,'Nota incompatível com três casas');return Math.round(n*1000);};
export function ordenar(resultados){
 const rows=resultados.map(r=>({...r,vetor:Q.map(q=>key(r.resultado[q]))}));
 const cmp=(a,b)=>{for(let i=0;i<Q.length;i++){const n=b.vetor[i]-a.vetor[i];if(n)return n;}return 0;};
 rows.sort(cmp);let pos=0;
 return rows.map((r,i)=>{if(!i||cmp(rows[i-1],r)!==0)pos=i+1;const {vetor,...rest}=r;return {...rest,posicao:pos,empate:(i>0&&cmp(rows[i-1],r)===0)||(i+1<rows.length&&cmp(r,rows[i+1])===0)};});
}
export function instalarClassificacao(db){db.exec(`CREATE TABLE IF NOT EXISTS classificacao_demo(
 id TEXT PRIMARY KEY, evento_id TEXT NOT NULL REFERENCES evento(id), usuario_id TEXT NOT NULL, etapa TEXT NOT NULL, categoria TEXT NOT NULL, payload TEXT NOT NULL, hash TEXT NOT NULL, assinatura TEXT NOT NULL, criado_em TEXT NOT NULL,
 FOREIGN KEY(evento_id,usuario_id) REFERENCES usuario(evento_id,id));
 CREATE TRIGGER IF NOT EXISTS classificacao_demo_update BEFORE UPDATE ON classificacao_demo BEGIN SELECT RAISE(ABORT,'classificação imutável'); END;
 CREATE TRIGGER IF NOT EXISTS classificacao_demo_delete BEFORE DELETE ON classificacao_demo BEGIN SELECT RAISE(ABORT,'classificação imutável'); END;`);}
const universo=(db,u,etapa,categoria)=>all(db,'SELECT id,hash,manifesto FROM apresentacao_manifesto WHERE evento_id=? AND etapa=? AND categoria=? ORDER BY id',u.evento_id,etapa,categoria).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
const perfil=m=>JSON.stringify({regulamento:m.regulamento_id,modo:m.arredondamento,quantidades:['correcao','interpretacao','harmonia','musica'].map(q=>m.dancas.map(d=>m.esperado.filter(s=>s.quesito===q&&s.danca_id===d.id).length))});
// Chamar dentro de uma transação IMMEDIATE. Lista explícita não equivale a lista oficial de inscritos.
export function gerarClassificacao(db,u,b,verifySheet,mac){
 coord(u);
 if(!b||!text(b.etapa)||!text(b.categoria)||!Array.isArray(b.apresentacoes)||!b.apresentacoes.length||b.apresentacoes.length>200||!b.apresentacoes.every(a=>a&&text(a.id))||new Set(b.apresentacoes.map(a=>a.id)).size!==b.apresentacoes.length)fail(400,'Informe etapa, categoria e apresentações distintas (até 200)');
 const rows=universo(db,u,b.etapa,b.categoria);const pedidos=new Map(b.apresentacoes.map(a=>[a.id,a]));
 if(rows.length!==pedidos.size||rows.some(r=>!pedidos.has(r.id)))fail(409,'Lista não corresponde a todas as apresentações fechadas desta etapa e categoria');
 const perfis=new Set();const resultados=[];const pendencias=[];
 for(const row of rows){const m=JSON.parse(row.manifesto);const a=pedidos.get(row.id);if(a.manifesto_hash!==row.hash)fail(409,'Manifesto desatualizado');
  const v=previa(db,u,row.id,a,verifySheet);perfis.add(perfil(m));
  if(!v.completa){pendencias.push({apresentacao_id:row.id,pendencias:v.pendencias});continue;}
  resultados.push(v);
 }
 if(perfis.size!==1)fail(409,'Composição de avaliadores ou regra de cálculo incompatível entre grupos');
 if(pendencias.length)return {estado:'incompleta',homologavel:false,pendencias,ranking:null};
 const snapshot={esquema:1,id:id(),evento_id:u.evento_id,usuario_id:u.id,etapa:b.etapa,categoria:b.categoria,criado_em:now(),estado:'demonstracao',homologavel:false,universo:rows.map(r=>({id:r.id,hash:r.hash})),ranking:ordenar(resultados),aviso:'Classificação demonstrativa; universo limitado aos manifestos fechados, sem confirmação dos inscritos oficiais. Desempate integral mantém empate. Não publicar.'};
 snapshot.relatorio=montarRelatorio(snapshot.ranking);const payload=JSON.stringify(snapshot),hash=digest(payload);db.prepare('INSERT INTO classificacao_demo VALUES(?,?,?,?,?,?,?,?,?)').run(snapshot.id,u.evento_id,u.id,b.etapa,b.categoria,payload,hash,mac(payload),snapshot.criado_em);
 audit(db,u,'classificacao_demo',snapshot.id,null,{hash,universo:snapshot.universo});return {...snapshot,hash};
}
export function lerClassificacao(db,u,id,verifyMac){
 coord(u);const row=get(db,'SELECT * FROM classificacao_demo WHERE id=? AND evento_id=?',id,u.evento_id);if(!row)fail(404,'Classificação indisponível');
 if(digest(row.payload)!==row.hash||!verifyMac(row.payload,row.assinatura))fail(409,'Integridade da classificação não confirmada');
 const s=JSON.parse(row.payload);if(s.esquema!==1||s.id!==row.id||s.evento_id!==row.evento_id||s.usuario_id!==row.usuario_id||s.etapa!==row.etapa||s.categoria!==row.categoria||s.criado_em!==row.criado_em||s.homologavel!==false)fail(409,'Classificação inconsistente');
 const atual=universo(db,u,s.etapa,s.categoria).map(r=>({id:r.id,hash:r.hash}));
 // Histórico não recalcula nem substitui a verificação atual das fichas.
 return {...s,hash:row.hash,historico:true,universoAlterado:JSON.stringify(atual)!==JSON.stringify(s.universo)};
}
// Estrutura de colunas do relatório Geral (modelo de referência); não afirma equivalência visual oficial.
export function montarRelatorio(ranking){
 if(!Array.isArray(ranking)||!ranking.length)fail(409,'Relatório exige classificação completa');
 const qs=['correcao','interpretacao','harmonia','musica'];const nomes={correcao:'Correção',interpretacao:'Interpretação',harmonia:'Harmonia',musica:'Música'};
 const grupos=[{label:'Identificação',cols:['#','Entidade','Cidade','Região','Estado']}];
 for(const q of qs){const n=ranking[0].detalhes[0].quesitos[q].length;for(let j=0;j<n;j++)grupos.push({label:nomes[q]+(q==='musica'?'':` ${j+1}`),cols:['D1','D2','D3']});grupos.push({label:nomes[q],cols:['TOT']});}
 grupos.push({label:'Descontos',cols:['IND','TPO','REG']},{label:'Resultado',cols:['Nota final']});
 const rows=ranking.map(r=>{const cells=[{texto:r.empate?`${r.posicao} (empate)`:String(r.posicao)},{texto:r.grupo},{texto:r.grupo_cidade??'—'},{texto:r.grupo_regiao??'—'},{texto:r.grupo_estado??'—'}];
  for(const q of qs){const n=ranking[0].detalhes[0].quesitos[q].length;for(let j=0;j<n;j++)for(const d of r.detalhes){const v=d.quesitos[q][j];if(!v)fail(409,'Composição incompatível no relatório');cells.push({valor:v.nota,descartada:v.descartada===true});}cells.push({valor:r.resultado[q],subtotal:true});}
  for(const q of ['ind','tpo','reg'])cells.push({valor:r.descontos[q]});cells.push({valor:r.resultado.total,subtotal:true});return cells;});
 return {grupos,rows};
}
