import {ENDERECO,selarPacote,abrirPacote,fichaDoPacote} from './pacote-offline.js';
import {criarFichasOffline} from './fichas-offline.js';
import {lerPar,obterOuCriarPar,assinarDesafio} from './assinatura-local.js';
import {linhasComprovante,matrizDescontos} from './comprovante-layout.js';
import {avisosValorizacao} from './valorizacao-harmonia.js';
import {chaveLocal,enderecoLocal,cifrarLocal,abrirLocal,compativelLocal,lerRegistro,migrarLocal,reservarLocal,trocarLocal,conflitoLocal} from './rascunho-local.js';
const $=id=>document.getElementById(id);const fichasOffline=criarFichasOffline();let idsOffline=[],offlineAtual=false;let envioPendente=null;let token='',perfil='',atual=null,versao=0,seq=0,quesito='',busy=false,authSeq=0,dirty=false,loading=false,manifestoHash=null;
const nomes={correcao:'Correção coreográfica',harmonia:'Harmonia de conjunto',interpretacao:'Interpretação artística',musica:'Grupo musical',entrada:'Coreografia de entrada',saida:'Coreografia de saída',indumentaria:'Indumentária'};
const notaFmt=n=>n==null?'Pendente':n.toFixed(3).replace('.',',');
const indFmt=d=>quesito==='indumentaria'?' · IND: '+(d?.descontoIND==null?'Pendente':'−'+notaFmt(d.descontoIND)):'';
const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
// Aparência da tela (design Bandeira): só apresentação; nada aqui entra nos dados da ficha, no cálculo ou no envio.
const parte=(classe,text)=>{const x=el('span',text);x.className=classe;return x;};
const juntar=(b,...partes)=>{partes.forEach((p,i)=>{if(i)b.append(parte('sep',' · '));b.append(p);});return b;};
function mostrarSessao(sim){for(const x of ['painel','ferramentas','sessaoTopo'])$(x).hidden=!sim;if(!sim)mostrarTopoFicha(null);}
function mostrarTopoFicha(h){$('fichaTopo').hidden=!h;$('tituloSistema').hidden=!!h;$('grupoFicha').textContent=h?`${h.grupo} · ${h.danca}`:'';}
function marcarFichaAberta(id){for(const b of $('lista').children)b.setAttribute('aria-current',String(b.dataset.ficha===id));}
function escreverNota(rotulo,valor,sufixo=''){$('nota').replaceChildren(document.createTextNode(rotulo));if(valor!==undefined)$('nota').append(parte('valor-nota',valor),parte('sufixo-nota',sufixo));cobrirNota();}
// Mesa com avaliadores lado a lado: a nota de quem avalia começa coberta em cada ficha e só aparece quando a pessoa toca no botão.
let notaVisivel=false;
function cobrirNota(){const temNota=!!$('nota').querySelector('.valor-nota'),cobre=perfil==='avaliador'&&temNota;$('verNota').hidden=!cobre;$('verNota').textContent=notaVisivel?'Esconder nota':'Mostrar nota';$('nota').classList.toggle('coberta',cobre&&!notaVisivel);}
$('verNota').onclick=()=>{notaVisivel=!notaVisivel;cobrirNota();};
// Tamanho da letra: três passos, guardados só neste aparelho e só depois que a pessoa toca.
function mostrarLetra(n){document.documentElement.dataset.letra=n;$('letraMenor').disabled=n===0;$('letraMaior').disabled=n===2;}
const lerLetra=()=>{try{const n=Number(localStorage.getItem('w9-letra'));return n===1||n===2?n:0;}catch{return 0;}};
const mudarLetra=d=>()=>{const n=Math.min(2,Math.max(0,Number(document.documentElement.dataset.letra)+d));mostrarLetra(n);try{localStorage.setItem('w9-letra',n);}catch{}};
$('letraMenor').onclick=mudarLetra(-1);$('letraMaior').onclick=mudarLetra(1);mostrarLetra(lerLetra());
const COLUNAS={planilha:['Nº','Item da planilha','Avaliação','Desconto','Descritivo'],nota:['Nº','Item da planilha','Nota','Descritivo'],musica:['Nº','Item da planilha','Avaliação','Desconto']};
function vestirPlanilha(){
 const f=$('campos'),modelo=quesito==='musica'?'musica':['interpretacao','entrada','saida','indumentaria'].includes(quesito)?'nota':'planilha';
 f.dataset.modelo=modelo;
 const titulos=el('div');titulos.className='titulos-planilha';titulos.setAttribute('aria-hidden','true');titulos.append(...COLUNAS[modelo].map(x=>el('span',x)));
 f.insertBefore(titulos,f.querySelector('article'));
 pintarPlanilha();
}
// Cor da célula e contagem dos itens já avaliados, lidas dos próprios campos.
function pintarPlanilha(){
 for(const s of $('campos').querySelectorAll('.estado'))s.dataset.valor=s.value;
 const itens=[...$('campos').querySelectorAll('article')],feitos=itens.filter(c=>{const e=c.querySelector('.estado');return e?e.value!=='pendente':c.querySelector('.valor').value!=='';});
 $('andamento').textContent=`${feitos.length} de ${itens.length} itens avaliados.`;
}
for(const tipo of ['input','change','click'])$('campos').addEventListener(tipo,pintarPlanilha);
const leave=()=>!busy&&!loading&&!autoSave&&(!dirty||confirm('Há alterações não confirmadas no servidor. Sair desta ficha? Uma cópia guardada neste aparelho será preservada.'));
let modoPacote=null,materialPacote=null,nomePacote=null;
let autoSave=null,edicaoPendente=null;
let localKey=null,localScope=null,localAddress=null,local=null,localBlocked=false;
let autorizacaoDescarte=null,estadoChaveAtual=null,chaveAnterior=null;
// A autorização pertence exclusivamente à revisão e à cifra observadas na reconciliação.
const descarteAutorizado=registro=>!!autorizacaoDescarte&&!!registro?.incerto&&
 autorizacaoDescarte.endereco===localAddress&&autorizacaoDescarte.revisao===registro.revisao&&
 autorizacaoDescarte.raw===registro.raw&&autorizacaoDescarte.legado===registro.legado;
function estadoLocal(text,codigo=''){
 $('estadoLocal').textContent=text;
 $('estadoLocal').dataset.codigo=codigo;
 $('descartarLocal').hidden=perfil!=='avaliador'||!local||(local.raw===null&&local.legado===null)
  ||(local.incerto&&!descarteAutorizado(local));
 $('salvarLocal').hidden=perfil!=='avaliador'||$('enviar').hidden;
 $('salvarLocal').disabled=!localKey||localBlocked||!!local?.incerto;
}
function zerarLocal(){
 localAddress=null;local=null;localBlocked=false;autorizacaoDescarte=null;estadoLocal('');
}
async function guardarLocal(data,armazenamento){
 if(!armazenamento)return reservarLocal(localAddress,copia=>guardarLocal(data,copia));
 if(modoPacote)fichaDoPacote(modoPacote,atual);
 if(!localKey||!local||localBlocked||local.incerto)throw Error('Cópia local indisponível ou bloqueada. Reabra a ficha.');
 const raw=await cifrarLocal(localKey,localAddress,{dados:data.dados,versao:data.versao,
  manifesto_hash:data.manifesto_hash,requisicao:data.requisicao??null});
 autorizacaoDescarte=null;
 local={...await armazenamento.trocar(local.revisao,raw),legado:null};
 if(!edicaoPendente)estadoLocal('Cópia cifrada neste aparelho. Não recebida pelo servidor.');
}
async function limparLocalConfirmado(armazenamento){
 const texto='Dados confirmados pelo servidor; cópia local removida.';
 try{
  autorizacaoDescarte=null;
  local={...await armazenamento.trocar(local.revisao,null,{reconciliado:true}),legado:null};
  estadoLocal(texto);
  return texto;
 }catch(e){
  const aviso='Servidor confirmou; cópia local não removida: '+e.message;
  estadoLocal(aviso);
  return aviso;
 }
}
async function recuperarConfirmacao(id,ficha,copia,armazenamento){
 if(offlineAtual||ficha.integridade?.estado!=='verificado'||!copia.requisicao)return null;
 const payload=JSON.stringify({versao:copia.versao,manifesto_hash:copia.manifesto_hash,dados:copia.dados});
 try{
  const prova=await apiComPrazo('planilhas/'+encodeURIComponent(id)+'/comprovante');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
  const hex=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
  const anterior=prova.snapshot.requisicao;
  if(prova.hash===ficha.integridade.hash&&anterior?.id===copia.requisicao&&anterior.hash===hex){
   return limparLocalConfirmado(armazenamento);
  }
 }catch{ /* A cópia é preservada enquanto não houver confirmação autenticada. */ }
 return null;
}
function dadosLocais(){
 const data={dados:dados(),versao,manifesto_hash:manifestoHash};
 if(envioPendente?.id===atual&&envioPendente.fingerprint===JSON.stringify(data))data.requisicao=envioPendente.requisicao;
 return data;
}
// O painel oficial condiciona a valorização ao que foi descontado na mesma ficha. A tela só avisa; quem recusa é o servidor, com a mesma regra.
let avisarValorizacao=()=>{};
function campoValorizacao(f,ficha,d,maximo){
 const aviso=el('p');aviso.className='aviso';aviso.setAttribute('role','status');
 f.append(numero('Valorização harmônica',d?.valorizacao??0,maximo,'valorizacao'),aviso,descricao('Justificativa da valorização',d?.justificativaValorizacao||'','justBonus'));
 avisarValorizacao=()=>{const texto=avisosValorizacao(ficha,dados()).join(' ');if(aviso.textContent!==texto)aviso.textContent=texto;};
}
function marcarEdicao(){
 if(loading||!atual||$('campos').disabled||$('enviar').hidden)return;
 dirty=true;
 avisarValorizacao();
 if(!localKey||!localAddress||localBlocked||local?.incerto)return;
 edicaoPendente=dadosLocais();
 if(autoSave)return;
 estadoLocal('Gravando alterações neste aparelho…');
 autoSave=(async()=>{
  try{
   while(edicaoPendente){
    const data=edicaoPendente;
    edicaoPendente=null;
    await guardarLocal(data);
   }
  }catch(e){
   edicaoPendente=null;
   if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
   estadoLocal('Alterações recentes não gravadas neste aparelho. '+e.message,e.code);
  }finally{autoSave=null;}
 })();
}
$('salvarLocal').onclick=async()=>{
 if(busy||loading||!atual)return;
 busy=true;
 $('campos').disabled=true;
 try{await autoSave;await guardarLocal(dadosLocais());}
 catch(e){if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;estadoLocal('Não foi possível guardar: '+e.message,e.code);}
 finally{busy=false;$('campos').disabled=$('enviar').hidden||localBlocked||!!local?.incerto;}
};
$('descartarLocal').onclick=async()=>{
 if(busy||loading||autoSave||!localAddress||!local||(local.incerto&&!descarteAutorizado(local)))return;
 if(!confirm('Excluir definitivamente a cópia deste aparelho, inclusive a versão anterior se houver?'))return;
 busy=true;
 try{
  local={...await reservarLocal(localAddress,async copia=>{
   const atual=await copia.ler();
   if(atual.revisao!==local.revisao||atual.raw!==local.raw||atual.legado!==local.legado)throw conflitoLocal();
   if(atual.incerto&&!descarteAutorizado(atual))throw Error('Envio sem confirmação: reconcilie antes de excluir.');
   return copia.descartar(atual.revisao,atual.legado,{reconciliado:descarteAutorizado(atual)});
  }),legado:null};
  autorizacaoDescarte=null;
  envioPendente=null;
  localBlocked=false;
  $('campos').disabled=$('enviar').hidden;
  estadoLocal('Cópia local excluída.');
 }catch(e){
  if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
  estadoLocal(e.message,e.code);
  $('campos').disabled=$('enviar').hidden||localBlocked||!!local?.incerto;
 }
 finally{busy=false;}
};
window.addEventListener('beforeunload',e=>{if(dirty||busy||autoSave){e.preventDefault();e.returnValue='';}});
$('campos').addEventListener('input',marcarEdicao);
$('campos').addEventListener('change',marcarEdicao);
const msg=s=>{$('msg').textContent=s;};
async function api(path,method='GET',body,signal){if(modoPacote)throw Error('Modo local: saia e entre online para acessar o servidor.');const a=authSeq;let res;try{res=await fetch('/api/'+path,{method,signal,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch(e){throw Object.assign(new Error('Sem comunicação com o servidor. Use a cópia local se disponível.'),{falhaRede:true,cause:e});}if(a===authSeq&&(res.status===401||res.status===403)){fichasOffline.limpar();idsOffline=[];$('estadoOffline').textContent='Acesso recusado pelo servidor; fichas em memória descartadas.';}let r;try{r=await res.json();}catch{throw Object.assign(Error('Servidor indisponível no momento. Preserve a cópia local e confirme o estado antes de reenviar.'),{httpStatus:res.status});}if(!res.ok)throw Object.assign(Error(r.erro),{httpStatus:res.status});return r;}
const apiComPrazo=(path,method,body)=>api(path,method,body,AbortSignal.timeout(20000));
async function lista(){const a=authSeq;const rows=await api('planilhas');if(a!==authSeq)return;idsOffline=perfil==='avaliador'?rows.filter(r=>r.status!=='enviada').map(r=>r.id):[];$('prepararOffline').hidden=perfil!=='avaliador';$('lista').replaceChildren();for(const r of rows){const situacao=parte('situacao',r.status||'não iniciada');situacao.dataset.status=r.status||'';const b=juntar(el('button'),parte('quesito',nomes[r.quesito]),parte('danca',r.danca),parte('grupo',r.grupo),parte('avaliador',r.avaliador),situacao,...(r.integridade==='invalido'?[parte('integridade','INTEGRIDADE INVÁLIDA')]:r.integridade==='legado_sem_snapshot'?[parte('integridade','registro legado')]:[]));b.dataset.ficha=r.id;b.onclick=()=>{if(leave())open(r.id).catch(e=>msg(e.message));};$('lista').append(b);}marcarFichaAberta(atual);}
$('form').onsubmit=async e=>{e.preventDefault();if(busy||loading||modoPacote)return;busy=true;const a=++authSeq;const submit=e.target.querySelector('button');submit.disabled=true;try{const r=await api('login','POST',Object.fromEntries(new FormData(e.target)));if(a!==authSeq)return;let imported=null;if(r.localKey&&r.localScope){try{imported=await chaveLocal(r.localKey);}catch{}}if(a!==authSeq)return;fichasOffline.limpar();idsOffline=[];offlineAtual=false;token=r.token;perfil=r.perfil;materialPacote=imported?r.localKey:null;nomePacote=r.nome;$('formPacote').hidden=perfil!=='avaliador'||!materialPacote;$('formVerificar').hidden=false;localKey=imported;localScope=imported?r.localScope:null;$('usuario').textContent=r.nome+' · '+perfil;estadoChaveAtual=r.estadoChave;chaveAnterior=r.chaveAnterior;mostrarEstadoChave(r.chaveIndividual,false,r.assinaturaObrigatoria);$('login').hidden=true;mostrarSessao(true);$('apuracao').hidden=perfil!=='coordenador';$('preparacao').hidden=perfil!=='coordenador';mostrarAtalhos(a);e.target.reset();await lista();msg('');}catch(e){if(a===authSeq)msg(e.message);}finally{submit.disabled=false;busy=false;}};
$('sair').onclick=async()=>{if(!leave())return;dirty=false;envioPendente=null;const logout=token?api('logout','POST').catch(()=>{}):Promise.resolve();modoPacote=null;materialPacote=null;nomePacote=null;$('formPacote').hidden=true;token='';fichasOffline.limpar();idsOffline=[];offlineAtual=false;$('estadoOffline').textContent='';estadoChaveAtual=null;chaveAnterior=null;mostrarEstadoChave(null,true);localKey=null;localScope=null;zerarLocal();atual=null;seq++;authSeq++;mostrarSessao(false);$('apuracao').hidden=true;limparPreparacao();$('resultado').replaceChildren();limparClassificacao();limparComprovante();$('formVerificar').reset();$('ficha').hidden=true;$('campos').replaceChildren();$('login').hidden=false;msg('');await logout;};
function select(options,val){const s=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}s.value=val;return s;}
async function open(id){if(busy||loading)return;loading=true;try{await abrirFicha(id);}finally{loading=false;}}
async function abrirFicha(id){limparComprovante();$('abrirComprovante').hidden=true;const current=++seq;const disabled=$('campos').disabled;$('campos').disabled=true;let r;try{const resultado=modoPacote?{ficha:fichaDoPacote(modoPacote,id),offline:true}:await fichasOffline.obter(id,x=>api('planilhas/'+encodeURIComponent(x)),{permitir:perfil==='avaliador'&&!!localKey});r=resultado.ficha;offlineAtual=resultado.offline;}finally{$('campos').disabled=disabled;}if(current!==seq)return;$('estadoOffline').textContent=offlineAtual?'Ficha em memória, possivelmente desatualizada. Guarde a cópia; confirmação exige servidor.':'';if(!Array.isArray(r.ficha)||!r.regra)throw Error('Ficha sem configuração válida; procure a coordenação.');dirty=false;envioPendente=null;zerarLocal();const {recuperado,texto:localMsg}=await restaurarLocal(id,r);
 if(current!==seq)return;
 atual=id;quesito=r.cabecalho.quesito;$('tituloFicha').textContent=nomes[quesito];mostrarTopoFicha(r.cabecalho);marcarFichaAberta(id);versao=r.planilha?.versao||0;const readonly=perfil!=='avaliador'||r.planilha?.status==='enviada';const h=r.cabecalho;manifestoHash=h.manifesto_hash??null;$('cab').textContent=`${h.evento} | ${h.promotora} | ${h.cidade} · ${h.regiao} · ${h.mtg} · ${h.estado} | ${h.grupo} · ${h.grupo_cidade} · ${h.grupo_regiao} · ${h.grupo_estado} | ${h.categoria} | ${h.etapa||'Sem manifesto (demonstração)'} | ${h.danca} | ${h.avaliador} | Regulamento ${h.regulamento}`;const f=$('campos');f.replaceChildren();if(['musica','entrada','saida','indumentaria'].includes(quesito)){renderComplementar(f,r);}else if(quesito==='interpretacao'){r.ficha.forEach((item,i)=>{const d=r.planilha?.dados.itens[i]||{valor:null,descritivo:''};const c=el('article');c.append(el('strong',`${i<3?'A':'B'} · ${item}`));c.append(numero('Nota (0 a 4)',d.valor,4,'valor'),descricao('Descritivo',d.descritivo));f.append(c);});f.append(numero('C · Tradicionalidade',r.planilha?.dados.tradicionalidade??0,r.regra.tradicionalidadeMax,'tradicionalidade'),descricao('Descritivo da tradicionalidade',r.planilha?.dados.descritivoTradicionalidade||'','descTrad'));}else r.ficha.forEach((item,i)=>{const d=r.planilha?.dados.itens[i]||{estado:'pendente',ocorrencias:[],descritivo:''};const card=el('article');card.append(el('strong',item.item));const status=select([['pendente','Não avaliado'],['zero','Z — Zero erro'],['desconto','Desconto']],d.estado);status.className='estado';card.append(status);const occ=el('div');occ.className='ocorrencias';card.append(occ);function add(o){const row=el('div');const peso=select(item.pesos.map(p=>[String(p),p.toFixed(3).replace('.',',')]),String(o?.valor??item.pesos[0]));peso.className='peso';const options=[['nao_aplicavel','Não se aplica'],['peao','Peão'],['prenda','Prenda'],['par','Par'],['grupo','Grupo']].filter(([v])=>!item.quem||item.quem.includes(v));const quem=select(options,o?.quem||options[0][0]);quem.className='quem';const del=el('button','Remover');del.type='button';del.onclick=()=>{row.remove();marcarEdicao();};row.append(peso,quem,del);occ.append(row);}d.ocorrencias.forEach(add);const b=el('button','Adicionar ocorrência');b.type='button';b.disabled=!item.pesos.length;b.onclick=()=>{if(item.quebraTotal&&occ.children.length)return;status.value='desconto';add();marcarEdicao();};status.onchange=()=>{if(status.value!=='desconto')occ.replaceChildren();};card.append(b);if(!item.pesos.length)card.append(el('p','Sem faixa cadastrada: desconto bloqueado até parametrização.'));const ta=el('textarea');ta.placeholder='Descritivo';ta.value=d.descritivo;card.append(ta);f.append(card);});avisarValorizacao=()=>{};if(quesito==='harmonia')campoValorizacao(f,r.ficha,r.planilha?.dados,r.regra.bonusMax);const p=el('textarea');p.id='parecer';p.placeholder='Parecer obrigatório';p.value=r.planilha?.dados.parecer||'';f.append(el('h3','Parecer da avaliação'),p);if(!readonly)avisarValorizacao();vestirPlanilha();f.disabled=readonly||localBlocked||!!local?.incerto;for(const x of ['salvar','enviar','calcular'])$(x).hidden=readonly; if(modoPacote){for(const x of ['salvar','enviar','calcular'])$(x).disabled=true;}else{for(const x of ['salvar','enviar','calcular'])$(x).disabled=false;}$('ficha').hidden=false;dirty=recuperado;estadoLocal(localMsg||'Armazenamento local cifrado indisponível neste navegador.');$('abrirComprovante').hidden=r.integridade?.estado!=='verificado';notaVisivel=false;if(r.planilha)escreverNota(`${r.planilha.status==='enviada'?'Nota enviada':'Prévia do rascunho (não válida)'}: `,notaFmt(r.planilha.nota),indFmt(r.planilha.dados));else escreverNota('Nota ainda não calculada');msg(r.integridade?.estado==='verificado'?'Integridade do registro confirmada pelo servidor.':r.integridade?.estado==='legado_sem_snapshot'?'Registro anterior, sem verificação de snapshot.':'');}
async function restaurarLocal(id,ficha){
 if(perfil!=='avaliador')return {recuperado:false,texto:''};
 if(!localKey||!localScope){
  localBlocked=true;
  return {recuperado:false,texto:'Armazenamento local cifrado indisponível. Reabra em um navegador compatível.'};
 }
 localAddress=enderecoLocal(localScope,id);
 try{
  return await reservarLocal(localAddress,async armazenamento=>{
   local=await armazenamento.ler();
   if(local.legado!==null)local=await armazenamento.migrar(raw=>abrirLocal(localKey,localAddress,raw));
   if(local.raw===null)return {recuperado:false,texto:'Cópia local disponível (não substitui o envio).'};
   const confirmado=ficha.planilha?.status==='enviada'&&ficha.integridade?.estado==='verificado';
   const p=await abrirLocal(localKey,localAddress,local.raw);
   const versaoRemota=ficha.planilha?.versao||0;
   if(local.incerto&&!offlineAtual&&(confirmado||versaoRemota>p.versao)){
    autorizacaoDescarte={endereco:localAddress,revisao:local.revisao,raw:local.raw,legado:local.legado,
     requisicao:p.requisicao,versaoRemota};
   }
   if(ficha.planilha?.status==='enviada'){
    const texto=await recuperarConfirmacao(id,ficha,p,armazenamento);
    localBlocked=local.raw!==null;
    return {recuperado:false,texto:texto??'Ficha já enviada. Confira o registro antes de excluir a cópia local.'};
   }
   if(!compativelLocal(p,ficha.planilha?.versao||0,ficha.cabecalho.manifesto_hash)){
    localBlocked=true;
    return {recuperado:false,texto:'Conflito: a versão no servidor mudou. A cópia local foi preservada.'};
   }
   if(!confirm('Existe uma cópia local desta ficha. Recuperar os dados não confirmados?')){
    localBlocked=true;
    return {recuperado:false,texto:'Cópia preservada. Reabra para recuperar ou confirme a exclusão.'};
   }
   ficha.planilha={...(ficha.planilha||{}),dados:p.dados,versao:p.versao,status:'rascunho',nota:null};
   if(p.requisicao)envioPendente={id,requisicao:p.requisicao,fingerprint:JSON.stringify({
    dados:p.dados,versao:p.versao,manifesto_hash:p.manifesto_hash})};
   return {recuperado:true,texto:local.incerto?
    'Envio sem confirmação. Você pode repetir somente a mesma versão do envio.':
    'Cópia recuperada. Revise e confirme o envio manualmente.'};
  });
 }catch(e){
  localBlocked=true;
  return {recuperado:false,texto:'Cópia local indisponível ou inválida; preservada. '+e.message};
 }
}
function numero(label,v,max,cls){const l=el('label',label+' ');const n=el('input');n.type='number';n.min=0;n.max=max;n.step=.001;n.className=cls;n.value=v??'';l.append(n);return l;}
function descricao(label,v,cls=''){const l=el('label',label);const t=el('textarea');t.className=cls;t.value=v;l.append(t);return l;}
const lerNumero=n=>n.value===''?null:n.valueAsNumber;
function dados(){if(['musica','entrada','saida','indumentaria'].includes(quesito))return dadosComplementar();const cards=[...$('campos').querySelectorAll('article')];const parecer=$('parecer').value;if(quesito==='interpretacao')return {itens:cards.map(c=>({valor:lerNumero(c.querySelector('.valor')),descritivo:c.querySelector('textarea').value})),parecer,tradicionalidade:lerNumero($('campos').querySelector('.tradicionalidade')),descritivoTradicionalidade:$('campos').querySelector('.descTrad').value};const base={itens:cards.map(c=>({estado:c.querySelector('.estado').value,descritivo:c.querySelector('textarea').value,ocorrencias:[...c.querySelector('.ocorrencias').children].map(o=>({valor:Number(o.querySelector('.peso').value),quem:o.querySelector('.quem').value}))})),parecer};if(quesito==='harmonia')Object.assign(base,{valorizacao:lerNumero($('campos').querySelector('.valorizacao')),justificativaValorizacao:$('campos').querySelector('.justBonus').value});return base;}
async function acao(tipo){
 if(modoPacote){msg('Saia e entre online para confirmar.');return;}
 if(busy||loading||!atual)return;
 busy=true;
 $('campos').disabled=true;
 const id=atual;
 for(const x of ['calcular','salvar','enviar'])$(x).disabled=true;
 try{
  await autoSave;
  const data=local?.incerto&&tipo==='enviar'&&envioPendente?
   JSON.parse(envioPendente.fingerprint):{dados:dados(),versao,manifesto_hash:manifestoHash};
  const path='planilhas/'+encodeURIComponent(id);
  if(tipo==='calcular'){
   const r=await api(path+'/calcular','POST',data);
   escreverNota('Prévia (não válida): ',notaFmt(r.nota),indFmt(r.dados));
   return;
  }
  if(localBlocked||!local)throw Error('Cópia local bloqueada. Reabra a ficha antes de enviar ou resolva a cópia preservada.');
  await reservarLocal(localAddress,async armazenamento=>{
   const atualNoDispositivo=await armazenamento.ler();
   if(atualNoDispositivo.revisao!==local.revisao||atualNoDispositivo.legado!==null){
    throw conflitoLocal();
   }
   if(tipo==='enviar'&&!confirm('Confirmar o envio definitivo desta ficha de demonstração?'))return;
   const r=tipo==='enviar'?await enviarFicha(id,path,data,armazenamento):await salvarRemoto(path,data,armazenamento);
   if(!r)return;
   fichasOffline.remover(id);
   offlineAtual=false;
   $('estadoOffline').textContent='';
   versao=r.versao;
   dirty=false;
   await limparLocalConfirmado(armazenamento);
   escreverNota(tipo==='enviar'?'Nota enviada: ':'Nota provisória do rascunho: ',notaFmt(r.nota),indFmt(r.dados));
   if(tipo==='enviar'){
    envioPendente=null;
    for(const x of ['calcular','salvar','enviar'])$(x).hidden=true;
    $('abrirComprovante').hidden=false;
    estadoLocal($('estadoLocal').textContent);
    msg(r.repeticao?'Envio anterior recuperado e confirmado.':'Registro enviado e bloqueado.');
   }else msg('Rascunho salvo.');
  });
  await lista();
 }catch(e){
  if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
  msg(e.message+(local?.raw?' Cópia cifrada preservada.':''));
 }finally{
  busy=false;
  $('campos').disabled=$('enviar').hidden||localBlocked||!!local?.incerto;
  for(const x of ['calcular','salvar','enviar'])$(x).disabled=false;
 }
}
async function salvarRemoto(path,data,armazenamento){
 await guardarLocal(data,armazenamento);
 return apiComPrazo(path,'PUT',data);
}
async function enviarFicha(id,path,data,armazenamento){
 const fingerprint=JSON.stringify(data);
 const mesma=envioPendente?.id===id&&envioPendente.fingerprint===fingerprint;
 if(local.incerto&&!mesma)throw Error('Envio anterior sem confirmação. Reabra e recupere o mesmo conteúdo.');
 if(!mesma)envioPendente={id,fingerprint,requisicao:crypto.randomUUID().replaceAll('-','')};
 data.requisicao=envioPendente.requisicao;
 if(!local.incerto)await guardarLocal(data,armazenamento);
 const preparado=await apiComPrazo(path+'/enviar','POST',{...data,preparar_assinatura:true});
 if(preparado.repeticao)return preparado;
 if(preparado.modo==='individual'){
  const par=await lerPar(localScope);
  if(!confirm('Assinar individualmente a nota '+notaFmt(preparado.nota)+' calculada pelo servidor? A ficha será bloqueada.'))return;
  data.prova=await assinarDesafio(par,preparado);
 }else if(preparado.modo!=='interno')throw Error('Modo de assinatura desconhecido');
 // Sobrevive à perda da aba depois de o POST poder ter chegado ao servidor.
 if(!local.incerto){
  autorizacaoDescarte=null;
  local={...await armazenamento.trocar(local.revisao,local.raw,{incerto:true}),legado:null};
 }
 estadoLocal('Envio em confirmação. A cópia cifrada será preservada até o servidor confirmar.');
 return apiComPrazo(path+'/enviar','POST',data);
}
$('calcular').onclick=()=>acao('calcular');
$('salvar').onclick=()=>acao('salvar');
$('enviar').onclick=()=>acao('enviar');

function renderComplementar(f,r){
 if(!Array.isArray(r.ficha))throw Error('Ficha complementar sem configuração; abra outro evento');
 f.append(el('p','Demonstração: parâmetros e critérios ainda não homologados.'));
 const p=r.planilha?.dados;
 const estado=(v)=>{const n=select([['pendente','Não avaliado'],['zero','Zero erro'],['desconto','Desconto']],v||'pendente');n.className='estado';return n;};
 function blocoOcorrencias(card,campoPeso,registros,campos,st){
  const lista=el('div');lista.className='ocorrencias';card.append(lista);
  const add=(o={})=>{const row=el('div');row.append(campoPeso(o.valor));for(const [k,label] of campos){const l=el('label',label+' ');const t=el(k==='descritivo'?'textarea':'input');t.className=k;t.value=o[k]||'';l.append(t);row.append(l);}const del=el('button','Remover');del.type='button';del.onclick=()=>{row.remove();if(!lista.children.length)st.value='pendente';marcarEdicao();};row.append(del);lista.append(row);};
  registros.forEach(add);const b=el('button','Adicionar ocorrência');b.type='button';b.onclick=()=>{st.value='desconto';add();marcarEdicao();};card.append(b);st.onchange=()=>{if(st.value!=='desconto')lista.replaceChildren();};
 }
 // Música: um dos descontos do painel. Fiscalização de pilcha: o regulamento só dá o teto; o valor é de quem avalia e começa em branco.
 const daLista=pesos=>v=>{const s=select(pesos.map(p=>[String(p),notaFmt(p)]),String(v??pesos[0]));s.className='peso';return s;};
 const livre=max=>v=>{const l=numero(`Desconto (0,001 a ${notaFmt(max)})`,v,max,'peso');l.querySelector('input').min=.001;return l;};
 r.ficha.forEach((item,i)=>{const c=el('article');c.className='criterio-complementar';c.append(el('strong',(item.grupo?item.grupo+' · ':'')+item.nome));const d=p?.itens[i];if(quesito==='musica'){const st=estado(d?.estado);c.append(st);blocoOcorrencias(c,daLista(item.pesos),d?.ocorrencias||[],[['instrumento','Instrumento'],['parte','Parte'],['compasso','Compasso'],['descritivo','Descritivo']],st);}else c.append(numero('Nota',d?.valor??null,item.max,'valor'),descricao('Descritivo',d?.descritivo||''));f.append(c);});
 if(quesito==='indumentaria'){const c=el('section');c.id='fiscalizacao';c.append(el('h3','Fiscalização de pilcha — IND separado da nota do concurso'));const st=estado(p?.estadoFiscalizacao);c.append(st);blocoOcorrencias(c,livre(r.regra.maxFiscalizacao),p?.fiscalizacao||[],[['participante','Participante'],['descritivo','Descritivo']],st);f.append(c);}
}
function dadosComplementar(){
 const cards=[...$('campos').querySelectorAll('.criterio-complementar')];const parecer=$('parecer').value;
 const lerPeso=n=>n.value===''?null:Number(n.value);
 function ocorr(c,keys){return [...c.querySelector('.ocorrencias').children].map(o=>({valor:lerPeso(o.querySelector('.peso')),...Object.fromEntries(keys.map(k=>[k,o.querySelector('.'+k).value]))}));}
 if(quesito==='musica')return {parecer,itens:cards.map(c=>({estado:c.querySelector('.estado').value,ocorrencias:ocorr(c,['instrumento','parte','compasso','descritivo'])}))};
 const base={parecer,itens:cards.map(c=>({valor:lerNumero(c.querySelector('.valor')),descritivo:c.querySelector('textarea').value}))};
 if(quesito==='indumentaria'){const c=$('fiscalizacao');Object.assign(base,{estadoFiscalizacao:c.querySelector('.estado').value,fiscalizacao:ocorr(c,['participante','descritivo'])});}
 return base;
}

$('carregarApuracao').onclick=async()=>{const a=authSeq;try{const rows=await api('apresentacoes');if(a!==authSeq)return;const target=$('apresentacoes');target.replaceChildren();carregarUniversos(rows);$('resultado').replaceChildren();for(const r of rows){const o=el('option',`${r.etapa} · ${r.categoria} · ${r.grupo_id}`);o.value=r.id;target.append(o);}if(!rows.length)msg('Nenhum manifesto fechado. Use o procedimento documentado antes do primeiro lançamento.');}catch(e){if(a===authSeq)msg(e.message);}};
$('formApuracao').onsubmit=async e=>{e.preventDefault();const a=authSeq;const form=e.currentTarget;const id=$('apresentacoes').value;if(!id){msg('Carregue e selecione uma apresentação.');return;}const button=$('calcularApuracao');button.disabled=true;$('resultado').replaceChildren();try{const r=await api('apresentacoes/'+encodeURIComponent(id)+'/previa','POST',{tpo:form.tpo.valueAsNumber,reg:form.reg.valueAsNumber,justificativa:form.justificativa.value});if(a!==authSeq)return;const dst=$('resultado');dst.append(el('h3',`${r.grupo} · ${r.etapa} · ${r.categoria}`),el('p',`${r.verificadas} de ${r.esperadas} fichas verificadas`));if(!r.completa){dst.append(el('strong','Resultado bloqueado: fichas pendentes ou inválidas.'));for(const p of r.pendencias)dst.append(el('p',`${nomes[p.quesito]} · ${p.estado}`));return;}dst.append(el('strong','PRÉVIA DEMONSTRATIVA — NÃO HOMOLOGÁVEL'));for(const [q,n] of Object.entries(r.resultado))dst.append(el('p',`${nomes[q]||q}: ${notaFmt(n)}`));for(const [q,n] of Object.entries(r.descontos))if(typeof n==='number')dst.append(el('p',`${q.toUpperCase()}: −${notaFmt(n)}`));for(const d of r.detalhes){dst.append(el('h4',d.nome));for(const [q,fs] of Object.entries(d.quesitos))dst.append(el('p',`${nomes[q]}: ${fs.map(f=>notaFmt(f.nota)+(f.descartada?' (descartada)':'')).join(' · ')}`));}dst.append(el('p',r.aviso));}catch(e){if(a===authSeq)msg(e.message);}finally{button.disabled=false;}};

let universos=[],selecionados=[],classSeq=0;
function limparRelatorio(){ $('relatorioRanking').hidden=true;$('tabelaRelatorio').replaceChildren();$('metadadosRelatorio').replaceChildren(); }
function limparClassificacao(){limparRelatorio();classSeq++;universos=[];selecionados=[];$('universoClassificacao').replaceChildren();$('descontosClassificacao').replaceChildren();$('formClassificacao').hidden=true;$('ranking').replaceChildren();$('formHistorico').reset();}
function carregarUniversos(rows){limparClassificacao();const groups=new Map();for(const r of rows){const k=JSON.stringify([r.etapa,r.categoria]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}universos=[...groups.values()];universos.forEach((g,i)=>{const o=el('option',`${g[0].etapa} · ${g[0].categoria} (${g.length} apresentações)`);o.value=String(i);$('universoClassificacao').append(o);});}
$('universoClassificacao').onchange=()=>{limparRelatorio();classSeq++;selecionados=[];$('descontosClassificacao').replaceChildren();$('formClassificacao').hidden=true;$('ranking').replaceChildren();};
$('prepararClassificacao').onclick=()=>{limparRelatorio();classSeq++;const g=universos[Number($('universoClassificacao').value)];if(!g?.length){msg('Carregue as apresentações primeiro.');return;}selecionados=g;const dst=$('descontosClassificacao');dst.replaceChildren();$('ranking').replaceChildren();for(const r of g){const card=el('article');card.append(el('h3',r.grupo_id),numero('TPO',null,100,'tpo'),numero('REG',null,100,'reg'),descricao('Justificativa da simulação','','justificativa'));for(const n of card.querySelectorAll('input,textarea'))n.required=true;dst.append(card);}$('formClassificacao').hidden=false;};
function mostrarRanking(r){limparRelatorio();const dst=$('ranking');dst.replaceChildren();if(!r.ranking){dst.append(el('strong','Classificação bloqueada: avaliações pendentes ou inválidas.'));for(const p of r.pendencias)dst.append(el('p',`${p.apresentacao_id}: ${p.pendencias.length} pendências`));return;}dst.append(el('strong','CLASSIFICAÇÃO DEMONSTRATIVA — NÃO HOMOLOGÁVEL'),el('p',r.aviso),el('p',`Registro: ${r.id}`),el('p',`SHA-256: ${r.hash}`));if(r.historico)dst.append(el('p',r.universoAlterado?'Histórico: universo alterado desde a emissão.':'Histórico: integridade do registro conferida; fichas atuais não revalidadas.'));for(const x of r.ranking){const a=el('article');a.append(el('h3',`${x.posicao}º${x.empate?' (empate)':''} · ${x.grupo}`));for(const [q,n] of Object.entries(x.resultado))a.append(el('p',`${nomes[q]||q}: ${notaFmt(n)}`));dst.append(a);}if(r.relatorio)mostrarRelatorio(r);}
$('formClassificacao').onsubmit=async e=>{e.preventDefault();limparRelatorio();if(!selecionados.length)return;const a=authSeq,s=++classSeq;const btn=$('gerarClassificacao');btn.disabled=true;$('ranking').replaceChildren();try{const cards=[...$('descontosClassificacao').children];const b={etapa:selecionados[0].etapa,categoria:selecionados[0].categoria,apresentacoes:selecionados.map((r,i)=>({id:r.id,manifesto_hash:r.hash,tpo:cards[i].querySelector('.tpo')?.valueAsNumber,reg:cards[i].querySelector('.reg')?.valueAsNumber,justificativa:cards[i].querySelector('.justificativa').value}))};const r=await api('classificacoes-demo','POST',b);if(a===authSeq&&s===classSeq)mostrarRanking(r);}catch(e){if(a===authSeq&&s===classSeq)msg(e.message);}finally{btn.disabled=false;}};
$('formHistorico').onsubmit=async e=>{e.preventDefault();limparRelatorio();const a=authSeq,s=++classSeq;$('ranking').replaceChildren();try{const r=await api('classificacoes-demo/'+encodeURIComponent(e.currentTarget.elements.id.value));if(a===authSeq&&s===classSeq)mostrarRanking(r);}catch(e){if(a===authSeq&&s===classSeq)msg(e.message);}};

let proofSeq=0,provaExportavel=null;
function limparComprovante(){provaExportavel=null;$('exportarProvaIndividual').hidden=true;proofSeq++;$('comprovante').hidden=true;$('conteudoComprovante').replaceChildren();}
function mostrarComprovante(r){const dst=$('conteudoComprovante');dst.replaceChildren();const h=r.snapshot.cabecalho;dst.append(el('strong','DEMONSTRAÇÃO — SEM VALIDADE OFICIAL'),el('p',`${h.evento} | ${h.promotora} | ${h.cidade} · ${h.regiao} · ${h.mtg} · ${h.estado}`),el('p',`${h.grupo} · ${h.grupo_cidade} · ${h.grupo_regiao} · ${h.grupo_estado} | ${h.categoria} | ${h.etapa||'Sem manifesto'}`),el('p',`${nomes[h.quesito]} · ${h.danca} · ${h.avaliador} | Regulamento ${h.regulamento}`),el('h3',`Nota: ${notaFmt(r.snapshot.nota)}`),el('p',`Envio autenticado em: ${r.snapshot.em} (UTC)`),el('p',r.aviso));const assinatura=r.snapshot.assinatura_individual;provaExportavel=assinatura?r.snapshot:null;$('exportarProvaIndividual').hidden=!provaExportavel;dst.append(el('p',assinatura?'Assinatura individual ECDSA verificada · chave '+assinatura.fingerprint:'Registro interno sem assinatura individual.'));const matriz=matrizDescontos(r.snapshot);if(matriz){const wrap=el('div'),grade=el('table'),thead=el('thead'),head=el('tr'),body=el('tbody');wrap.className='matriz-scroll';grade.className='matriz-descontos';for(const label of matriz.headers){const th=el('th',label);th.scope='col';head.append(th);}thead.append(head);grade.append(thead);for(const row of matriz.rows){const tr=el('tr');for(const [i,value] of row.entries()){const td=el(i===0?'th':'td',value);if(i===0)td.scope='row';tr.append(td);}body.append(tr);}grade.append(body);wrap.append(grade);dst.append(el('h3','Matriz de descontos — quantidade por peso'),wrap,el('p','Z = zero erro; — = peso não previsto no painel desta ficha.'));}const view=linhasComprovante(r.snapshot),table=el('table'),thead=el('thead'),head=el('tr');for(const name of ['Critério / ocorrência','Tipo','Valor','Descritivo / identificação']){const th=el('th',name);th.scope='col';head.append(th);}thead.append(head);table.append(thead);const tbody=el('tbody');for(const row of view.rows){const tr=el('tr');for(const value of row)tr.append(el('td',value));tbody.append(tr);}table.append(tbody);dst.append(table,el('h3','Parecer'),el('p',view.parecer),el('h3','Autenticidade do registro'));const n=r.matriz.length,quiet=4,px=5,c=el('canvas');c.width=c.height=(n+quiet*2)*px;c.setAttribute('aria-label','QR do registro autenticado');const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#000';r.matriz.forEach((row,i)=>row.forEach((dark,j)=>{if(dark)ctx.fillRect((j+quiet)*px,(i+quiet)*px,px,px);}));dst.append(c,el('p',r.codigo));$('comprovante').hidden=false;}
$('abrirComprovante').onclick=async()=>{if(!atual)return;const a=authSeq,s=++proofSeq;try{const r=await api('planilhas/'+encodeURIComponent(atual)+'/comprovante');if(a===authSeq&&s===proofSeq)mostrarComprovante(r);}catch(e){if(a===authSeq&&s===proofSeq)msg(e.message);}};
$('formVerificar').onsubmit=async e=>{e.preventDefault();const a=authSeq,s=++proofSeq;try{const r=await api('comprovantes/verificar','POST',{codigo:$('codigoComprovante').value.trim()});if(a===authSeq&&s===proofSeq)mostrarComprovante(r);}catch(e){if(a===authSeq&&s===proofSeq){limparComprovante();msg(e.message);}}};
$('fecharComprovante').onclick=limparComprovante;$('imprimirComprovante').onclick=()=>{if(!$('comprovante').hidden)imprimir('comprovante');};

function mostrarRelatorio(r){const meta=$('metadadosRelatorio');meta.append(el('p',`${r.etapa} · ${r.categoria} | Registro ${r.id}`),el('p',`SHA-256: ${r.hash}`),el('p',r.aviso));const table=$('tabelaRelatorio'),thead=el('thead'),top=el('tr'),bottom=el('tr');const cols=el('colgroup');for(const group of r.relatorio.grupos)for(const _ of group.cols)cols.append(el('col'));table.append(cols);for(const group of r.relatorio.grupos){const th=el('th',group.label);th.colSpan=group.cols.length;th.scope='colgroup';top.append(th);for(const label of group.cols){const cell=el('th',label);cell.scope='col';bottom.append(cell);}}thead.append(top,bottom);table.append(thead);const tbody=el('tbody');for(const row of r.relatorio.rows){const tr=el('tr');for(const cell of row){const td=el('td',cell.texto??notaFmt(cell.valor));if(cell.descartada)td.classList.add('descartada');if(cell.subtotal)td.classList.add('subtotal');tr.append(td);}tbody.append(tr);}table.append(tbody);$('relatorioRanking').hidden=false;}
function imprimir(tipo){document.body.dataset.print=tipo;try{window.print();}finally{delete document.body.dataset.print;}}
$('imprimirRanking').onclick=()=>{if(!$('relatorioRanking').hidden)imprimir('ranking');};

// Preparação: sem autorização no cliente; a API valida sessão, escopo e composição.
let prepBusy=false,grupoRequests=new Map();
// Atalhos para as telas da coordenação (fase 2). Só aparecem quando a fase 2 está montada neste servidor.
function mostrarAtalhos(a){$('atalhosCoordenacao').hidden=true;if(perfil!=='coordenador')return;fetch('/fase2/rodeio',{cache:'no-store'}).then(r=>{if(r.ok&&a===authSeq&&perfil==='coordenador')$('atalhosCoordenacao').hidden=false;}).catch(()=>{});}
function limparPreparacao(){ $('atalhosCoordenacao').hidden=true;$('preparacao').hidden=true;$('formGrupo').hidden=true;$('formPreparar').hidden=true;$('formGrupo').reset();$('formPreparar').reset();$('dancasPreparacao').replaceChildren();$('avaliadoresPreparacao').replaceChildren();$('formPreparar').elements.grupo_origem_id.replaceChildren();$('estadoPreparacao').textContent='';grupoRequests=new Map();}
const estadoPrep=t=>$('estadoPreparacao').textContent=t;
async function carregarPreparacao(){const a=authSeq;const r=await api('preparacao');if(a!==authSeq||perfil!=='coordenador')return;const f=$('formPreparar');const g=f.elements.grupo_origem_id;g.replaceChildren(new Option('Selecione',''));for(const x of r.grupos)g.append(new Option(`${x.nome} · ${x.categoria} · ${x.cidade}`,x.id));const d=$('dancasPreparacao');d.replaceChildren();for(let i=1;i<=3;i++){const l=el('label',`Dança ${i} `),s=el('select');s.required=true;s.name='danca'+i;s.append(new Option('Selecione',''));for(const x of r.dancas)s.append(new Option(x.nome,x.id));l.append(s);d.append(l);}const av=$('avaliadoresPreparacao');av.replaceChildren();for(const [q,nome] of Object.entries(nomes)){const fs=el('fieldset');fs.append(el('legend',nome));const users=r.avaliadores.filter(x=>x.quesito===q);if(!users.length)fs.append(el('p','Nenhum avaliador cadastrado neste quesito.'));for(const x of users){const l=el('label'),c=el('input');c.type='checkbox';c.name='av-'+q;c.value=x.id;l.append(c,document.createTextNode(' '+x.nome));fs.append(l);}av.append(fs);}$('formGrupo').hidden=false;f.hidden=false;}
async function prepAction(fn){if(prepBusy||perfil!=='coordenador')return;const a=authSeq;prepBusy=true;const buttons=Array.from($('preparacao').querySelectorAll('button'));buttons.forEach(b=>b.disabled=true);try{await fn(a);}catch(e){if(a===authSeq)estadoPrep(e.message);}finally{prepBusy=false;buttons.forEach(b=>b.disabled=false);}}
$('carregarPreparacao').onclick=()=>prepAction(async a=>{await carregarPreparacao();if(a===authSeq)estadoPrep('Cadastro carregado.');});
$('formGrupo').onsubmit=e=>{e.preventDefault();const form=e.target;return prepAction(async a=>{const b=Object.fromEntries(new FormData(form));for(const k of Object.keys(b))b[k]=b[k].trim();const fp=JSON.stringify(b);if(!grupoRequests.has(fp))grupoRequests.set(fp,Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join(''));b.requisicao=grupoRequests.get(fp);const r=await api('preparacao/grupos','POST',b);if(a!==authSeq)return;estadoPrep(`Grupo confirmado: ${r.nome}.`);form.reset();await carregarPreparacao();});};
$('formPreparar').onsubmit=e=>{e.preventDefault();const form=e.target;if(!confirm('Fechar esta escala? As fichas e o manifesto serão criados de forma definitiva para esta etapa.'))return;return prepAction(async a=>{const fd=new FormData(form);const b={grupo_origem_id:fd.get('grupo_origem_id'),etapa:fd.get('etapa').trim(),dancas:[1,2,3].map(i=>fd.get('danca'+i)),avaliadores:Object.fromEntries(Object.keys(nomes).map(q=>[q,fd.getAll('av-'+q)]))};const r=await api('preparacao/apresentacoes','POST',b);if(a!==authSeq)return;estadoPrep(`Manifesto fechado: ${r.id}. ${r.esperado.length} fichas previstas. Não homologado.`);await lista();});};

function mostrarEstadoChave(fp,limpar=false,obrigatoria=false){$('chaveIndividualPainel').hidden=limpar||perfil!=='avaliador';$('chavePublicaIndividual').hidden=true;$('chavePublicaIndividual').value='';$('estadoChaveIndividual').textContent=estadoChaveAtual==='revogada'?'Chave revogada. Novos envios bloqueados. Procure a coordenação e prepare chave em outro perfil de navegador. Fingerprint anterior: '+chaveAnterior:fp?'Chave individual vinculada: '+fp:obrigatoria?'Evento exige assinatura individual. Vincule sua chave.':'Conta de demonstração sem chave individual vinculada.';}
$('gerarChaveIndividual').onclick=async()=>{const a=authSeq,scope=localScope,btn=$('gerarChaveIndividual');if(busy||loading||perfil!=='avaliador')return;btn.disabled=true;try{if(!scope)throw Error('Identidade local indisponível. Use HTTPS e navegador compatível.');const p=await obterOuCriarPar(scope);if(a!==authSeq)return;if(estadoChaveAtual==='revogada'&&p.fingerprint===chaveAnterior)throw Error('Esta é a chave revogada. Use outro aparelho ou perfil de navegador vazio, sem excluir os dados antigos.');const out=$('chavePublicaIndividual');out.value='SPKI: '+p.spki+'\nFingerprint: '+p.fingerprint;out.hidden=false;$('estadoChaveIndividual').textContent='Apresente esta chave pública e o fingerprint à coordenação para conferência presencial. A chave privada permanece neste navegador. Não limpe os dados deste aparelho.';}catch(e){if(a===authSeq)$('estadoChaveIndividual').textContent=e.message;}finally{btn.disabled=false;}};

$('exportarProvaIndividual').onclick=()=>{if(!provaExportavel||$('comprovante').hidden||!confirm('O arquivo contém dados da avaliação e deve ser guardado em local autorizado. Exportar?'))return;const url=URL.createObjectURL(new Blob([JSON.stringify(provaExportavel)],{type:'application/json'}));const link=el('a');link.href=url;link.download='w9-prova-individual.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};

$('prepararOffline').onclick=async()=>{if(busy||loading||perfil!=='avaliador'||!localKey)return;const a=authSeq;busy=true;$('prepararOffline').disabled=true;try{const r=await fichasOffline.preparar(idsOffline,id=>api('planilhas/'+encodeURIComponent(id)));if(a===authSeq&&!r.cancelada)$('estadoOffline').textContent=`${r.carregadas} fichas preparadas em memória; ${r.falhas} indisponíveis. Mantenha a página aberta (cópias em memória válidas por até 1 hora). Envio definitivo exige rede.`;}finally{busy=false;$('prepararOffline').disabled=false;}};

// Modo de contingência: nunca usa token nem efetua chamadas autenticadas.
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{});
$('formPacote').onsubmit=async e=>{e.preventDefault();if(busy||loading||perfil!=='avaliador'||!materialPacote||modoPacote)return;const a=authSeq;const frase=new FormData(e.target).get('frase');e.target.reset();busy=true;const b=e.target.querySelector('button');b.disabled=true;try{if(!navigator.serviceWorker?.controller)throw Error('Abra novamente a página online após preparar o aplicativo offline.');const anterior=await lerRegistro(ENDERECO);const legado=localStorage.getItem(ENDERECO);if((anterior.raw!==null||legado!==null)&&!confirm('Substituir o pacote local anterior? Os rascunhos cifrados são preservados.'))return;const fichas=[];if(!idsOffline.length||idsOffline.length>200)throw Error('Seleção de fichas vazia ou superior a 200.');for(const id of idsOffline){const f=await api('planilhas/'+encodeURIComponent(id));if(f.planilha?.status!=='enviada')fichas.push(f);}if(a!==authSeq)throw Error('Sessão alterada');const raw=await selarPacote({scope:localScope,key:materialPacote,nome:nomePacote,fichas},frase);if(a!==authSeq)throw Error('Sessão alterada');await trocarLocal(ENDERECO,anterior.revisao,raw);if(localStorage.getItem(ENDERECO)===legado)localStorage.removeItem(ENDERECO);$('estadoOffline').textContent=`${fichas.length} fichas cifradas. Validade máxima 8 horas. Feche a página somente após guardar os rascunhos.`;}catch(err){msg(err.message);}finally{busy=false;b.disabled=false;}};
$('formOffline').onsubmit=async e=>{e.preventDefault();if(busy||loading||token)return;const a=++authSeq;busy=true;const b=e.target.querySelector('button');b.disabled=true;try{const frase=new FormData(e.target).get('frase');e.target.reset();const registro=await migrarLocal(ENDERECO,raw=>abrirPacote(raw,frase));const p=await abrirPacote(registro.raw,frase);const key=await chaveLocal(p.key);if(a!==authSeq)return;modoPacote=p;perfil='avaliador';localKey=key;localScope=p.scope;materialPacote=null;nomePacote=null;fichasOffline.limpar();idsOffline=[];$('usuario').textContent=p.nome+' · trabalho local NÃO autenticado no servidor';$('login').hidden=true;mostrarSessao(true);$('apuracao').hidden=true;$('preparacao').hidden=true;$('atalhosCoordenacao').hidden=true;$('formPacote').hidden=true;$('formVerificar').hidden=true;$('prepararOffline').hidden=true;mostrarEstadoChave(null,true);$('lista').replaceChildren();for(const f of p.fichas){const h=f.cabecalho;const btn=juntar(el('button'),parte('quesito',nomes[h.quesito]),parte('danca',h.danca),parte('grupo',h.grupo));btn.dataset.ficha=h.id;btn.onclick=()=>{if(leave())open(h.id).catch(err=>msg(err.message));};$('lista').append(btn);}$('estadoOffline').textContent='Modo local: rascunhos não enviados. Saia e entre online para revisar e confirmar.';msg('');}catch(err){msg(err.message);}finally{busy=false;b.disabled=false;}};
$('apagarPacote').onclick=async()=>{
 if(busy||loading||token||modoPacote)return;
 busy=true;
 try{
  const registro=await lerRegistro(ENDERECO);
  const legado=localStorage.getItem(ENDERECO);
  if(!confirm('Excluir o pacote offline? Rascunhos cifrados não serão excluídos.'))return;
  await trocarLocal(ENDERECO,registro.revisao,null);
  if(localStorage.getItem(ENDERECO)===legado)localStorage.removeItem(ENDERECO);
  msg('Pacote removido.');
 }catch(e){msg(e.message);}
 finally{busy=false;}
};
