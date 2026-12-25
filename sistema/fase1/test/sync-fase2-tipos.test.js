// D6: ações da fase 2 atravessam o outbox da fase 1 como eventos de auditoria, em cadeia íntegra, sem tocar nas tabelas f2_*.
import test from 'node:test';import assert from 'node:assert/strict';
import {openDb,audit,transaction} from '../src/fase1-db.js';
import {provisionarEvento} from '../src/provisionar.js';import {regrasDemo} from '../src/avaliacao.js';
import {TIPOS,TIPOS_FASE2,lerProximoEvento,validarEnvelope,cursorInicial,cursorDoEnvelope} from '../src/sync-outbox.js';
const cat=Object.fromEntries(Array.from({length:3},(_,n)=>['D'+n,{correcao:[{item:'Figura',pesos:[.1]}],harmonia:[{item:'Outros',pesos:[.02]}],interpretacao:Array.from({length:9},(_,i)=>'Item '+(i+1))}]));
const cfg=()=>({organizacao:{id:'o',nome:'Organização fictícia',estado:'RS'},regulamento:{versao:'demo-v1',config:structuredClone(regrasDemo)},evento:{id:'e1',nome:'Evento',promotora:'P',cidade:'C',regiao:'R',estado:'RS'},usuarios:[{login:'c',nome:'Coordenador',perfil:'coordenador'},{login:'rv',nome:'Revisor',perfil:'revisor',quesito:'correcao'},...['correcao','harmonia','interpretacao','musica','entrada','saida','indumentaria'].map(q=>({login:q,nome:q,perfil:'avaliador',quesito:q}))]});
const escopo={org:'o',evento:'e1',epoca:1},SEGREDO='segredo-de-teste-d6-com-mais-de-32-caracteres';
function drenar(db){let cur=cursorInicial();const out=[];for(;;){const env=lerProximoEvento(db,escopo,cur,SEGREDO);if(!env)return out;const e=validarEnvelope(env);out.push(e);cur=cursorDoEnvelope(env);}}
test('D6: cada ação da fase 2 sai pelo outbox, em ordem, com cadeia íntegra e sem registro associado',t=>{
  const db=openDb(':memory:');t.after(()=>db.close());provisionarEvento(db,cfg(),cat);
  const antes=drenar(db).length;
  const u=db.prepare("SELECT * FROM usuario WHERE evento_id='e1' AND login='rv'").get();
  const acoes=[['f2_configurar_evento','e1',null,{versao:1,hash:'a'.repeat(64),origemEventoId:null}],['f2_revisao_comentar','ap1',null,{quesito:'correcao',acao_id:'x1'}],['f2_revisao_manter','ap1',null,{quesito:'correcao',acao_id:'x2'}],['f2_revisao_devolver','ap1',null,{quesito:'correcao',acao_id:'x3'}],['f2_revisao_retirar_devolucao','ap1',null,{quesito:'correcao',acao_id:'x4'}],['f2_liberar_quesito','ap1',null,{quesito:'correcao',hash:'b'.repeat(64),liberacao_id:'l1',versao_painel:1}],['f2_tablado_iniciar','ap1',null,{ciclo:1,justificativa:null,em:new Date().toISOString()}],['f2_tablado_encerrar','ap1',null,{ciclo:1,justificativa:null,em:new Date().toISOString()}],['f2_tablado_cancelar','ap1',null,{ciclo:2,justificativa:'queda de energia',em:new Date().toISOString()}],['f2_tpo_decidir','ap1',null,{id:'t1',encerramento:'enc1',decisao:'confirmar',segundos:1265,limiteMinutos:20,sugerido:2}],['f2_reabrir_ficha','e1',{versao:1,hash:'c'.repeat(64)},{reabertura_id:'r1',ciclo:1,fundamento:'erro_formal_preenchimento'}],['f2_reassinar_ficha','e1',null,{reabertura_id:'r1',ciclo:1,versao:2,hash:'d'.repeat(64)}]];
  assert.deepEqual(acoes.map(a=>a[0]).sort(),[...TIPOS_FASE2].sort(),'todas as ações da fase 2 estão cobertas');
  transaction(db,()=>{for(const [a,alvo,ant,dep] of acoes)audit(db,u,a,alvo,ant,dep);});
  const todos=drenar(db),novos=todos.slice(antes);
  assert.equal(novos.length,acoes.length);
  assert.deepEqual(novos.map(e=>e.tipo),acoes.map(a=>a[0]));
  for(const e of novos){assert.equal(e.registro,null);assert.equal(e.versao,null);assert.ok(TIPOS.includes(e.tipo));}
  todos.forEach((e,i)=>assert.equal(e.seq,i+1,'sequência contínua'));
  for(let i=1;i<todos.length;i++)assert.notEqual(todos[i].anterior,todos[i-1].anterior,'cada elo aponta para o hash do anterior');
});
test('D6: tipo da fase 2 desconhecido continua fora do outbox',t=>{
  const db=openDb(':memory:');t.after(()=>db.close());provisionarEvento(db,cfg(),cat);
  const base=drenar(db).length;const u=db.prepare("SELECT * FROM usuario WHERE evento_id='e1' AND login='rv'").get();
  audit(db,u,'f2_inventada','ap1',null,{x:1});
  assert.equal(drenar(db).length,base,'ações não listadas não são sincronizadas');
});
