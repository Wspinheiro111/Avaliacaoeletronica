import {ENDERECO,selarPacote,abrirPacote,fichaDoPacote} from './pacote-offline.js';
import {criarFichasOffline} from './fichas-offline.js';
import {lerPar,obterOuCriarPar,assinarDesafio} from './assinatura-local.js';
import {linhasComprovante,matrizDescontos} from './comprovante-layout.js';
import {avisosValorizacao} from './valorizacao-harmonia.js';
import {textoPeso,opcoesDoItem,TRECHOS,pareceresDe,alternarTrecho,pendencias,organizarLista,proximaFicha,criarDitado} from './ficha-rapida.js';
import {chaveLocal,enderecoLocal,cifrarLocal,abrirLocal,compativelLocal,lerRegistro,migrarLocal,reservarLocal,trocarLocal,conflitoLocal} from './rascunho-local.js';
const $=id=>document.getElementById(id);const LIMITE_FICHAS=200,fichasOffline=criarFichasOffline({limite:LIMITE_FICHAS});let idsOffline=[],offlineAtual=false;let envioPendente=null;let token='',perfil='',atual=null,versao=0,seq=0,quesito='',busy=false,authSeq=0,dirty=false,loading=false,manifestoHash=null;
const nomes={correcao:'Correção coreográfica',harmonia:'Harmonia de conjunto',interpretacao:'Interpretação artística',musica:'Grupo musical',entrada:'Coreografia de entrada',saida:'Coreografia de saída',indumentaria:'Indumentária'};
const notaFmt=n=>n==null?'Pendente':n.toFixed(3).replace('.',',');
const indFmt=d=>quesito==='indumentaria'?' · IND: '+(d?.descontoIND==null?'Pendente':'−'+notaFmt(d.descontoIND)):'';
const el=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x;};
// Aparência da tela (design Bandeira): só apresentação; nada aqui entra nos dados da ficha, no cálculo ou no envio.
const parte=(classe,text)=>{const x=el('span',text);x.className=classe;return x;};
const juntar=(b,...partes)=>{partes.forEach((p,i)=>{if(i)b.append(parte('sep',' · '));b.append(p);});return b;};
function mostrarSessao(sim){for(const x of ['painel','ferramentas','sessaoTopo'])$(x).hidden=!sim;if(!sim)mostrarTopoFicha(null);}
// Recolher a lista dá a altura da tela à ficha; vale até a pessoa mostrar de novo ou sair.
function recolherLista(sim){$('lista').hidden=sim;$('recolherLista').textContent=sim?'Mostrar a lista':'Recolher a lista';$('recolherLista').setAttribute('aria-expanded',String(!sim));}
$('recolherLista').onclick=()=>recolherLista(!$('lista').hidden);
function mostrarTopoFicha(h){$('recolherLista').hidden=!h||perfil!=='avaliador';if(!h)recolherLista(false);$('fichaTopo').hidden=!h;$('tituloSistema').hidden=!!h;$('grupoFicha').textContent=h?`${h.grupo} · ${h.danca}`:'';}
function marcarFichaAberta(id){for(const b of $('lista').querySelectorAll('button'))b.setAttribute('aria-current',String(b.dataset.ficha===id));}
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
const COLUNAS={planilha:['Nº','Item da planilha','Avaliação','Toque no peso para descontar'],nota:['Nº','Item da planilha','Nota','Descritivo'],musica:['Nº','Item da planilha','Avaliação','Toque no peso para descontar']};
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
 for(const c of itens){
  const st=c.querySelector('.estado');if(!st)continue;
  c.dataset.aberto=st.value==='desconto'||!!c.querySelector(':scope>textarea')?.value;
  const usados=[...c.querySelectorAll('.ocorrencias .peso')].map(p=>p.value);
  for(const b of c.querySelectorAll('.pesos button[data-peso]')){const n=usados.filter(v=>v===b.dataset.peso).length;b.setAttribute('aria-pressed',String(n>0));if(n>1)b.dataset.vezes=n;else delete b.dataset.vezes;}
 }
 const faltam=itens.filter(c=>c.querySelector('.estado')?.value==='pendente'&&!comTexto(c)).length;
 $('zerarFaltantes').parentElement.hidden=!faltam||semEdicao();
 $('zerarFaltantes').textContent=faltam===itens.length?'Zero erro em todos os itens':`Zero erro nos ${faltam===1?'1 item que falta':faltam+' itens que faltam'}`;
}
const semEdicao=()=>$('campos').disabled||$('enviar').hidden;
// Item com texto escrito e sem situação é erro anotado esperando decisão: o zero em bloco não passa por cima.
const comTexto=c=>!!c.querySelector(':scope>textarea')?.value.trim();
$('zerarFaltantes').onclick=()=>{
 if(busy||loading||semEdicao())return;
 const comNota=[];
 [...$('campos').querySelectorAll('article')].forEach((c,i)=>{const st=c.querySelector('.estado');if(st?.value!=='pendente')return;if(comTexto(c))comNota.push(i);else st.value='zero';});
 limparFaltas();marcarEdicao();pintarPlanilha();
 if(!comNota.length){msg('');return;}
 mostrarFaltas(comNota.map(indice=>({indice,campo:'.estado',texto:'Há texto escrito aqui: escolha Zero erro ou lance o desconto.'})));
 msg((comNota.length===1?'O item '+(comNota[0]+1)+' tem texto escrito e não foi marcado':'Os itens '+comNota.map(i=>i+1).join(', ')+' têm texto escrito e não foram marcados')+' como zero erro.');
};
// Um passo atrás no item: tira o último toque ou traz de volta o que a troca de situação apagou.
function ofereceDesfazer(card,rotulo,voltar){
 card.querySelector('.desfazer')?.remove();
 const b=el('button',rotulo);b.type='button';b.className='desfazer';
 b.onclick=()=>{b.remove();voltar();marcarEdicao();};
 const pesos=card.querySelector(':scope>.pesos');
 if(pesos)pesos.append(b);else card.querySelector(':scope>.ocorrencias').before(b);
}
function descontoLancado(card,st,antes,linha,peso){
 ofereceDesfazer(card,'Desfazer '+textoPeso(peso),()=>{linha.remove();st.value=antes;});
}
// Mexeu no desconto lançado (peso, quem, texto): o botão com o valor antigo sai.
function esquecerDesfazer(card,linha){for(const t of ['input','change'])linha.addEventListener(t,()=>card.querySelector('.desfazer')?.remove());}
// Trocar a situação tira os descontos do item; eles ficam à mão para voltar.
function aoTrocarSituacao(card,st,lista){
 if(st.value==='desconto'||!lista.children.length)return;
 const linhas=[...lista.children];lista.replaceChildren();
 ofereceDesfazer(card,linhas.length===1?'Desfazer: 1 desconto apagado':`Desfazer: ${linhas.length} descontos apagados`,()=>{lista.append(...linhas);st.value='desconto';});
}
// Botões de peso, como as colunas da planilha de papel: cada toque lança um desconto daquele valor.
function botoesDePeso(pesos,lancar){
 const d=el('div');d.className='pesos';
 for(const p of pesos){const b=el('button',textoPeso(p));b.type='button';b.dataset.peso=String(p);b.setAttribute('aria-label','Descontar '+textoPeso(p));b.onclick=()=>{lancar(p);marcarEdicao();};d.append(b);}
 return d;
}
// Trechos prontos e fala para um campo de texto. Só escrevem no campo; a pessoa confere e muda o que quiser.
const ditado=criarDitado();
function ditadoEmCurso(){if(!ditado?.ouvindo())return false;ditado.parar();msg('Encerrei o ditado. Confira o texto e toque de novo.');return true;}
function ajudaDeTexto(campo,trechos){
 const d=el('div');d.className='frases';
 const escrever=v=>{if(campo.matches(':disabled'))return;campo.value=v;campo.dispatchEvent(new Event('input',{bubbles:true}));};
 for(const t of trechos){const b=el('button',t);b.type='button';b.onclick=()=>escrever(alternarTrecho(campo.value,t));d.append(b);}
 if(ditado){const b=el('button','Falar');b.type='button';b.className='falar';b.title='O navegador transforma a fala em texto e precisa de internet.';
  b.onclick=()=>{const ouvindo=ditado.ouvir(t=>escrever((campo.value.trim()+' '+t).trim()),{aoFim:()=>{b.textContent='Falar';b.removeAttribute('aria-pressed');},
   aoErro:c=>{if(c!=='aborted'&&c!=='no-speech')msg(c==='not-allowed'?'O microfone está bloqueado neste navegador. Libere o microfone ou digite.':'Não foi possível ouvir agora. Digite ou use as frases prontas.');}});
   if(ouvindo){b.textContent='Ouvindo, toque para parar';b.setAttribute('aria-pressed','true');}};d.append(b);}
 return d;
}
// O que falta para enviar: marca cada item no lugar e leva a pessoa ao primeiro.
function limparFaltas(){for(const x of $('campos').querySelectorAll('.falta'))x.remove();for(const x of $('campos').querySelectorAll('[aria-invalid]'))x.removeAttribute('aria-invalid');}
function mostrarFaltas(faltas){
 limparFaltas();const cards=[...$('campos').querySelectorAll('article')];let primeiro=null;
 for(const x of faltas){
  const dono=x.indice===null?$('campos'):cards[x.indice],campos=[...dono.querySelectorAll(x.campo)],campo=campos.find(c=>!c.value.trim())??campos[0],p=el('p',x.texto);
  p.className='falta';if(x.indice===null)(campo.closest('label')??campo).before(p);else dono.append(p);
  if(!campo)continue;campo.setAttribute('aria-invalid','true');primeiro??=campo;
 }
 primeiro?.scrollIntoView({block:'center'});primeiro?.focus({preventScroll:true});
 const itens=faltas.filter(x=>x.indice!==null).map(x=>x.indice+1),fora=faltas.filter(x=>x.indice===null).map(x=>x.texto);
 return [itens.length?(itens.length===1?'Falta completar o item ':'Falta completar os itens ')+itens.slice(0,8).join(', ')+(itens.length>8?' e outros':'')+'.':'',...fora].filter(Boolean).join(' ');
}
for(const tipo of ['input','change','click'])$('campos').addEventListener(tipo,pintarPlanilha);
$('campos').addEventListener('input',e=>{if(e.target.getAttribute('aria-invalid')&&e.target.value.trim()){e.target.removeAttribute('aria-invalid');(e.target.closest('article')?.querySelector('.falta'))?.remove();}});
const leave=()=>!ditadoEmCurso()&&!busy&&!loading&&!autoSave&&(!dirty||confirm('Esta ficha ainda não foi enviada. Sair dela? O que já foi salvo neste aparelho continua guardado.'));
let modoPacote=null,materialPacote=null,nomePacote=null;
let autoSave=null,edicaoPendente=null;
let localKey=null,localScope=null,localAddress=null,local=null,localBlocked=false;
let autorizacaoDescarte=null,estadoChaveAtual=null,chaveAnterior=null;
// A autorização pertence exclusivamente à revisão e à cifra observadas na reconciliação.
const descarteAutorizado=registro=>!!autorizacaoDescarte&&!!registro?.incerto&&
 autorizacaoDescarte.endereco===localAddress&&autorizacaoDescarte.revisao===registro.revisao&&
 autorizacaoDescarte.raw===registro.raw&&autorizacaoDescarte.legado===registro.legado;
const mostrarConferir=()=>{$('conferirEnvio').hidden=perfil!=='avaliador'||!local?.incerto||$('enviar').hidden;};
function estadoLocal(text,codigo=''){
 mostrarConferir();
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
 // Sem dizer nada sobre a fila, a autorização só continua para o mesmo pedido com o mesmo conteúdo já gravado.
 let naFila=data.naFila,edicao=data.edicao??null,confirmacao=data.confirmacao;
 if(naFila===undefined){
  naFila=false;
  if(data.requisicao&&local.raw){const c=await abrirLocal(localKey,localAddress,local.raw);naFila=!aCancelar.has(atual)&&autorizado(localAddress,c)&&c.requisicao===data.requisicao&&JSON.stringify(c.dados)===JSON.stringify(data.dados);edicao=c.edicao??null;if(c.requisicao===data.requisicao)confirmacao??=c.confirmacao;}
 }
 const raw=await cifrarLocal(localKey,localAddress,{dados:data.dados,versao:data.versao,
  manifesto_hash:data.manifesto_hash,requisicao:data.requisicao??null,...(confirmacao?{confirmacao}:{}),...(naFila?{naFila:true,edicao}:{})});
 autorizacaoDescarte=null;
 local={...await armazenamento.trocar(local.revisao,raw),legado:null};
 // A cópia nova, sem autorização, já é o cancelamento gravado.
 if(!naFila){aCancelar.delete(atual);await soltarVeto(localAddress);}
 if(!edicaoPendente)estadoLocal('Salvo neste aparelho. Ainda não enviado.');
}
async function limparLocalConfirmado(armazenamento,requisicao){
 const texto='Recebido pelo servidor.',endereco=localAddress;
 // Anotado antes de apagar: se a cópia não puder ser apagada, este pedido não volta a aparecer como pendente.
 if(requisicao)marcarRecebida(endereco,requisicao);
 try{
  autorizacaoDescarte=null;
  local={...await armazenamento.trocar(local.revisao,null,{reconciliado:true}),legado:null};
  if(requisicao)limparRecebida(endereco,requisicao);
  estadoLocal(texto);
  return texto;
 }catch(e){
  const aviso='Recebido pelo servidor. A cópia deste aparelho não pôde ser apagada: '+e.message;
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
   return limparLocalConfirmado(armazenamento,copia.requisicao);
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
 if(localAddress){if(!marcarAlteracao(localAddress))vetar(localAddress);else if(!aCancelar.has(atual))soltarVeto(localAddress);}
  avisarValorizacao();
 fila.delete(atual);
 agendarNota();
 if(!localKey||!localAddress||localBlocked||local?.incerto){desistirDoPendente();return;}
 edicaoPendente={...dadosLocais(),naFila:false};
 if(autoSave)return;
 estadoLocal('Salvando neste aparelho…');
 autoSave=(async()=>{
  try{
   while(edicaoPendente){
    const data=edicaoPendente;
    edicaoPendente=null;
    await guardarLocal(data);
   }
  }catch(e){
   edicaoPendente=null;
   desistirDoPendente();
   if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
   estadoLocal('Alterações recentes não gravadas neste aparelho. '+e.message,e.code);
  }finally{autoSave=null;}
 })();
}
// A ficha mudou e a cópia não pôde ser regravada: o envio confirmado do conteúdo antigo não vale mais.
function desistirDoPendente(){
 if(!localAddress||envioPendente?.id!==atual||marcarCancelado(localAddress,envioPendente.requisicao))return;
 aCancelar.set(atual,envioPendente.requisicao);vetar(localAddress);
 msg('Este aparelho não conseguiu anotar que o envio confirmado desta ficha deixou de valer. Não feche esta página.');
}
$('salvarLocal').onclick=async()=>{
 if(busy||loading||!atual||esperaEnvio(atual))return;
 busy=true;
 $('campos').disabled=true;
 try{await autoSave;await guardarLocal(dadosLocais());}
 catch(e){if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;estadoLocal('Não foi possível guardar: '+e.message,e.code);}
 finally{busy=false;aplicarTrava();}
};
$('descartarLocal').onclick=async()=>{
 if(busy||loading||autoSave||!localAddress||!local||esperaEnvio(atual)||(local.incerto&&!descarteAutorizado(local)))return;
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
  aplicarTrava();
  estadoLocal('Cópia local excluída.');
  retomarFila().catch(()=>{});
 }catch(e){
  if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
  estadoLocal(e.message,e.code);
 }
 finally{busy=false;aplicarTrava();}
};
// Saída de uma ficha travada por envio em dúvida: consulta o servidor, sem autorizar de novo o que foi cancelado.
$('conferirEnvio').onclick=async()=>{
 if(busy||loading||!atual||!local?.incerto||esperaEnvio(atual))return;
 busy=true;aplicarTrava();const id=atual,endereco=localAddress,chave=localKey,a=authSeq;let situacao=false,espera=false;
 try{
  await reservarLocal(endereco,async armazenamento=>{
   const guarda={armazenamento,endereco,chave},{copia}=await lerGuardado(guarda);
   if(!copia?.requisicao)return;
   if(!aCancelar.has(id)&&autorizado(endereco,copia)){espera=true;return;}
   if(copia.naFila&&!await retirarAutorizacao(guarda,copia.requisicao)){aCancelar.set(id,copia.requisicao);vetar(endereco);return;}
   aCancelar.delete(id);await soltarVeto(endereco);
   situacao=await liberarSeNaoGravada(id,guarda,copia.requisicao,copia.confirmacao);
  });
 }catch(e){msg(e.message);}
 finally{busy=false;aplicarTrava();}
 retomarFila().catch(()=>{});
 if(a!==authSeq||atual!==id)return;
 if(situacao){aConferir.delete(id);fila.delete(id);}
 if(situacao==='enviada'){dirty=false;await open(id).catch(()=>{});msg('Esta ficha já foi enviada.');}
 else if(situacao==='livre')msg('O servidor não recebeu este envio. A ficha voltou a aceitar alteração.');
 else msg(espera?'Este envio continua confirmado. Toque em Enviar agora quando o servidor responder.':'Não foi possível conferir agora. A ficha continua guardada neste aparelho.');
};
window.addEventListener('beforeunload',e=>{if(dirty||busy||autoSave||fila.size||aCancelar.size){e.preventDefault();e.returnValue='';}});
// Uma só regra para a ficha aceitar ou não alteração: só leitura, cópia bloqueada, envio em dúvida, ou esta ficha indo agora.
// Quem liga ou desliga os campos depois de uma espera passa por aqui.
function aplicarTrava(){mostrarConferir();$('campos').disabled=busy||$('enviar').hidden||localBlocked||!!local?.incerto||(!!atual&&atual===emEnvio);}
$('campos').addEventListener('input',marcarEdicao);
$('campos').addEventListener('change',marcarEdicao);
const msg=s=>{$('msg').textContent=s;};
async function api(path,method='GET',body,signal){if(modoPacote)throw Error('Modo local: saia e entre online para acessar o servidor.');const a=authSeq;let res;try{res=await fetch('/api/'+path,{method,signal:signal??(method==='GET'?AbortSignal.timeout(/^(planilhas|fase2\/agora)/.test(path)?8000:30000):undefined),headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch(e){throw Object.assign(new Error('Sem comunicação com o servidor.'),{falhaRede:true,cause:e});}if(a===authSeq&&(res.status===401||res.status===403)){fichasOffline.limpar();idsOffline=[];$('estadoOffline').textContent='Acesso recusado pelo servidor; fichas em memória descartadas.';}let r;try{r=await res.json();}catch{throw Object.assign(Error('Servidor indisponível no momento. Preserve a cópia local e confirme o estado antes de reenviar.'),{httpStatus:res.status});}if(!res.ok){const doServidor=typeof r?.erro==='string';throw Object.assign(Error(doServidor?r.erro:'Servidor indisponível no momento. Preserve a cópia local e confirme o estado antes de reenviar.'),{httpStatus:res.status,doServidor});}return r;}
const apiComPrazo=(path,method,body)=>api(path,method,body,AbortSignal.timeout(20000));
let ultimaSituacao=null;
// Situação do tablado, para a lista começar por quem está dançando. É só a ordem de exibição: sem a fase 2, a lista fica como veio.
async function situacaoDoTablado(){
 if(perfil!=='avaliador')return null;
 const a=authSeq;
 try{const r=await api('fase2/agora');if(a!==authSeq)return null;return ultimaSituacao=Array.isArray(r?.apresentacoes)?r:null;}catch{return null;}
}
const SITUACAO={rascunho:'rascunho',enviada:'enviada'};
let fichasLista=[],secoes=[],assinaturaLista='';
function botaoDaFicha(r){
 const texto=fila.has(r.id)?(r.status==='enviada'?'confirmar recebimento':'aguardando envio'):SITUACAO[r.status]||'não iniciada';
 const situacao=parte('situacao',texto);situacao.dataset.status=fila.has(r.id)?'rascunho':r.status||'';
 const b=juntar(el('button'),parte('quesito',nomes[r.quesito]),parte('danca',r.danca),parte('grupo',r.grupo),parte('avaliador',r.avaliador),situacao,...(r.integridade==='invalido'?[parte('integridade','INTEGRIDADE INVÁLIDA')]:r.integridade==='legado_sem_snapshot'?[parte('integridade','registro legado')]:[]));
 b.dataset.ficha=r.id;b.onclick=()=>{if(leave())open(r.id).catch(e=>msg(e.message));};return b;
}
function desenharLista(rows,agora){
 secoes=organizarLista(rows,agora);
 const assinatura=JSON.stringify([secoes,[...fila.keys()]]);
 if(assinatura===assinaturaLista&&$('lista').childElementCount)return;
 assinaturaLista=assinatura;
 const rolagem=$('lista').scrollTop;
 $('lista').replaceChildren();
 for(const s of secoes){
  if(s.titulo){const h=el('h3',s.titulo);h.dataset.secao=s.tipo;$('lista').append(h);}
  for(const r of s.fichas)$('lista').append(botaoDaFicha(r));
 }
 $('lista').scrollTop=rolagem;
 marcarFichaAberta(atual);mostrarProxima();
}
async function lista(){
 const a=authSeq;const rows=await api('planilhas');if(a!==authSeq)return;
 fichasLista=rows;idsOffline=perfil==='avaliador'?rows.filter(r=>r.status!=='enviada').map(r=>r.id):[];mostrarPendencia();
 $('prepararOffline').hidden=perfil!=='avaliador';
 const agora=await situacaoDoTablado();if(a!==authSeq)return;
 desenharLista(rows,agora);
 // A entrada pode ter ficado sem lista: a espera guardada no aparelho é procurada sempre que a lista responde.
 retomarFila().catch(()=>{});
}
// Depois de enviar, a próxima ficha fica a um toque.
function mostrarProxima(){
 const enviada=!!atual&&!$('ficha').hidden&&perfil==='avaliador'&&($('enviar').hidden||fila.has(atual));
 const alvo=enviada?proximaFicha(secoes,atual,id=>fila.has(id)):null;
 $('proxima').hidden=!alvo;
 if(!alvo)return;
 $('proxima').dataset.ficha=alvo.id;
 $('proxima').textContent=`Próxima ficha: ${alvo.danca} · ${alvo.grupo}`;
}
$('proxima').onclick=()=>{const id=$('proxima').dataset.ficha;if(id&&leave())open(id).then(()=>$('ficha').scrollIntoView()).catch(e=>msg(e.message));};
// As fichas pendentes são baixadas para a memória sem ninguém pedir, e de novo antes de a validade de 1 hora acabar.
let preparadoEm=0,preparadas=new Set();
async function prepararSozinho(){
 if(perfil!=='avaliador'||!localKey||modoPacote||!idsOffline.length)return;
 preparadoEm=Date.now();preparadas=new Set(idsOffline);
 // Só o que cabe na memória: o que passar disso não é falha a repetir a cada ciclo.
 const r=await fichasOffline.preparar(idsOffline.slice(0,LIMITE_FICHAS),id=>api('planilhas/'+encodeURIComponent(id)));
 if(r.falhas)preparadoEm=0;
}

$('form').onsubmit=async e=>{e.preventDefault();if(busy||loading||modoPacote)return;busy=true;const a=++authSeq;const submit=e.target.querySelector('button');submit.disabled=true;try{const r=await apiComPrazo('login','POST',Object.fromEntries(new FormData(e.target)));if(a!==authSeq)return;let imported=null;if(r.localKey&&r.localScope){try{imported=await chaveLocal(r.localKey);}catch{}}if(a!==authSeq)return;fichasOffline.limpar();idsOffline=[];offlineAtual=false;token=r.token;perfil=r.perfil;quesitoAvaliador=r.quesito??null;materialPacote=imported?r.localKey:null;nomePacote=r.nome;$('formPacote').hidden=perfil!=='avaliador'||!materialPacote;$('formVerificar').hidden=false;localKey=imported;localScope=imported?r.localScope:null;$('usuario').textContent=r.nome+' · '+perfil;estadoChaveAtual=r.estadoChave;chaveAnterior=r.chaveAnterior;assinaturaIndividual=!!(r.chaveIndividual||r.assinaturaObrigatoria||r.estadoChave==='revogada');assinaturaLista='';fila.clear();aCancelar.clear();aConferir.clear();marcaConfirmada.clear();conferir.clear();semVerificar=false;entradaVencida=false;ultimaSituacao=null;fichasLista=[];secoes=[];mostrarEstadoChave(r.chaveIndividual,false,r.assinaturaObrigatoria);$('login').hidden=true;mostrarSessao(true);$('apuracao').hidden=perfil!=='coordenador';$('preparacao').hidden=perfil!=='coordenador';guardarCoordenacao(perfil==='coordenador'?{token,perfil,nome:r.nome,evento:String(new FormData(e.target).get('evento')).trim(),escopo:r.localScope??null}:null);mostrarAtalhos(a);e.target.reset();await lista();msg('');prepararSozinho().catch(()=>{});}catch(e){if(a===authSeq)msg(e.message);}finally{submit.disabled=false;busy=false;}if(a===authSeq)retomarFila().then(()=>reenviarFila()).catch(()=>{});};
$('sair').onclick=async()=>{if(!leave())return;if(fila.size&&!confirm('Há ficha confirmada e ainda não enviada. Ela fica guardada: entre de novo neste aparelho e toque em Enviar agora. Sair?'))return;if(aCancelar.size&&!confirm('O cancelamento de um envio recusado não ficou anotado neste aparelho. Sair assim mesmo?'))return;fila.clear();aCancelar.clear();aConferir.clear();marcaConfirmada.clear();conferir.clear();semVerificar=false;entradaVencida=false;ultimaSituacao=null;clearTimeout(relogioNota);pedidoNota++;assinaturaLista='';fichasLista=[];secoes=[];$('proxima').hidden=true;dirty=false;envioPendente=null;guardarCoordenacao(null);const logout=token?api('logout','POST').catch(()=>{}):Promise.resolve();modoPacote=null;materialPacote=null;nomePacote=null;$('formPacote').hidden=true;token='';fichasOffline.limpar();idsOffline=[];offlineAtual=false;$('estadoOffline').textContent='';estadoChaveAtual=null;chaveAnterior=null;mostrarEstadoChave(null,true);localKey=null;localScope=null;zerarLocal();atual=null;seq++;authSeq++;mostrarSessao(false);$('apuracao').hidden=true;limparPreparacao();$('resultado').replaceChildren();limparClassificacao();limparComprovante();$('formVerificar').reset();$('ficha').hidden=true;$('campos').replaceChildren();$('login').hidden=false;msg('');await logout;};
function select(options,val){const s=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}s.value=val;return s;}
async function open(id){if(busy||loading||esperaEnvio(id))return;loading=true;try{await abrirFicha(id);}finally{loading=false;}}
async function abrirFicha(id){limparComprovante();clearTimeout(relogioNota);pedidoNota++;$('proxima').hidden=true;$('abrirComprovante').hidden=true;const current=++seq;const disabled=$('campos').disabled;$('campos').disabled=true;let r;try{const resultado=modoPacote?{ficha:fichaDoPacote(modoPacote,id),offline:true}:await fichasOffline.obter(id,x=>api('planilhas/'+encodeURIComponent(x)),{permitir:perfil==='avaliador'&&!!localKey});r=resultado.ficha;offlineAtual=resultado.offline;}finally{$('campos').disabled=disabled;}if(current!==seq)return;$('estadoOffline').textContent=offlineAtual?'Sem internet. Pode continuar avaliando: a ficha fica guardada neste aparelho.':'';if(!Array.isArray(r.ficha)||!r.regra)throw Error('Ficha sem configuração válida; procure a coordenação.');dirty=false;envioPendente=null;zerarLocal();const {recuperado,texto:localMsg}=await restaurarLocal(id,r);
 if(current!==seq)return;
 atual=id;quesito=r.cabecalho.quesito;$('tituloFicha').textContent=nomes[quesito];mostrarTopoFicha(r.cabecalho);marcarFichaAberta(id);versao=r.planilha?.versao||0;const readonly=perfil!=='avaliador'||r.planilha?.status==='enviada';const h=r.cabecalho;manifestoHash=h.manifesto_hash??null;$('cab').textContent=[h.evento,h.etapa,h.categoria,`${h.grupo_cidade} (${h.grupo_regiao})`,'Avaliador: '+h.avaliador].filter(Boolean).join(' · ');const f=$('campos');f.replaceChildren();if(['musica','entrada','saida','indumentaria'].includes(quesito)){renderComplementar(f,r);}else if(quesito==='interpretacao'){r.ficha.forEach((item,i)=>{const d=r.planilha?.dados.itens[i]||{valor:null,descritivo:''};const c=el('article');c.append(el('strong',`${i<3?'A':'B'} · ${item}`));c.append(numero('Nota (0 a 4)',d.valor,4,'valor'),descricao('Descritivo',d.descritivo));c.append(ajudaDeTexto(c.querySelector('textarea'),TRECHOS));f.append(c);});f.append(numero('C · Tradicionalidade',r.planilha?.dados.tradicionalidade??0,r.regra.tradicionalidadeMax,'tradicionalidade'),descricao('Descritivo da tradicionalidade',r.planilha?.dados.descritivoTradicionalidade||'','descTrad'));}else r.ficha.forEach((item,i)=>{const d=r.planilha?.dados.itens[i]||{estado:'pendente',ocorrencias:[],descritivo:''};const card=el('article');card.append(el('strong',item.item));const status=select([['pendente','Não avaliado'],['zero','Z — Zero erro'],['desconto','Desconto']],d.estado);status.className='estado';card.append(status);const occ=el('div');occ.className='ocorrencias';function add(o){const row=el('div');const peso=select(item.pesos.map(p=>[String(p),p.toFixed(3).replace('.',',')]),String(o?.valor??item.pesos[0]));peso.className='peso';const options=[['nao_aplicavel','Não se aplica'],['peao','Peão'],['prenda','Prenda'],['par','Par'],['grupo','Grupo']].filter(([v])=>!item.quem||item.quem.includes(v));const quem=select(options,o?.quem||options[0][0]);quem.className='quem';const del=el('button','Remover');del.type='button';del.onclick=()=>{row.remove();card.querySelector('.desfazer')?.remove();if(!occ.children.length)status.value='pendente';marcarEdicao();};row.append(peso,quem,del);esquecerDesfazer(card,row);occ.append(row);return row;}d.ocorrencias.forEach(add);status.onchange=()=>aoTrocarSituacao(card,status,occ);if(item.pesos.length)card.append(botoesDePeso(item.pesos,p=>{if(item.quebraTotal&&occ.children.length)return;const antes=status.value;status.value='desconto';descontoLancado(card,status,antes,add({valor:p}),p);}));else card.append(el('p','Este item não tem peso na planilha oficial. Para descontar, fale com a coordenação.'));card.append(occ);const ta=el('textarea');ta.placeholder='Descritivo (obrigatório quando há desconto)';ta.setAttribute('aria-label','Descritivo');ta.value=d.descritivo;card.append(ta,ajudaDeTexto(ta,[...new Set([...opcoesDoItem(item.item),...TRECHOS])]));f.append(card);});avisarValorizacao=()=>{};if(quesito==='harmonia')campoValorizacao(f,r.ficha,r.planilha?.dados,r.regra.bonusMax);const p=el('textarea');p.id='parecer';p.placeholder='Parecer obrigatório';p.value=r.planilha?.dados.parecer||'';f.append(el('h3','Parecer da avaliação'),p,ajudaDeTexto(p,pareceresDe(quesito)));if(!readonly)avisarValorizacao();if(ditado&&!readonly){const aviso=el('p','O botão Falar precisa de internet: o navegador transforma a fala em texto. Sem internet, digite ou use as frases prontas.');aviso.className='aviso-fala';f.prepend(aviso);}vestirPlanilha();f.disabled=readonly||localBlocked||!!local?.incerto;for(const x of ['salvar','enviar','calcular'])$(x).hidden=readonly;pintarPlanilha(); if(modoPacote){for(const x of ['salvar','enviar','calcular'])$(x).disabled=true;}else{for(const x of ['salvar','enviar','calcular'])$(x).disabled=false;}$('ficha').hidden=false;dirty=recuperado;estadoLocal(localMsg||'Este navegador não guarda a ficha no aparelho.');$('abrirComprovante').hidden=r.integridade?.estado!=='verificado';notaVisivel=false;if(r.planilha)escreverNota(`${r.planilha.status==='enviada'?'Nota enviada':'Prévia do rascunho (não válida)'}: `,notaFmt(r.planilha.nota),indFmt(r.planilha.dados));else escreverNota('Nota ainda não calculada');mostrarProxima();msg(r.integridade?.estado==='verificado'?'Ficha enviada e conferida pelo servidor.':r.integridade?.estado==='legado_sem_snapshot'?'Registro anterior, sem verificação de snapshot.':'');}
async function restaurarLocal(id,ficha){
 if(perfil!=='avaliador')return {recuperado:false,texto:''};
 if(!localKey||!localScope){
  localBlocked=true;
  return {recuperado:false,texto:'Este navegador não consegue guardar a ficha no aparelho. Use outro navegador.'};
 }
 localAddress=enderecoLocal(localScope,id);
 try{
  return await reservarLocal(localAddress,async armazenamento=>{
   local=await armazenamento.ler();
   if(local.legado!==null)local=await armazenamento.migrar(raw=>abrirLocal(localKey,localAddress,raw));
   if(local.raw===null)return {recuperado:false,texto:'O que você marcar fica salvo neste aparelho.'};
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
   if(!confirm('Esta ficha tem marcações guardadas neste aparelho que ainda não foram enviadas. Continuar de onde parou?')){
    localBlocked=true;
    return {recuperado:false,texto:'Cópia preservada. Reabra para recuperar ou confirme a exclusão.'};
   }
   ficha.planilha={...(ficha.planilha||{}),dados:p.dados,versao:p.versao,status:'rascunho',nota:null};
   if(p.requisicao)envioPendente={id,requisicao:p.requisicao,fingerprint:JSON.stringify({
    dados:p.dados,versao:p.versao,manifesto_hash:p.manifesto_hash})};
   return {recuperado:true,texto:local.incerto?
    'Envio sem confirmação. Você pode repetir somente a mesma versão do envio.':
    'Marcações recuperadas. Confira e envie.'};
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
// Envio confirmado por quem avalia e não entregue: só vai de novo no toque em "Enviar agora", com a mesma requisição,
// mesmo depois de fechar a página. Sozinho, o sistema só cancela e confere; nunca manda.
// A autorização para mandar existe num lugar só: a cópia cifrada deste aparelho (naFila). Ela nasce na confirmação
// e sai na recusa, na alteração da ficha ou no recebimento. A memória da aba (fila) só lembra quais fichas olhar e quando;
// o que vai é sempre o que está gravado, lido com a ficha reservada, então outra aba não manda nada que já foi cancelado.
let quesitoAvaliador=null;
// Toda mudança na fila redesenha o aviso de ficha pendente.
class Fila extends Map{
 set(k,v){super.set(k,v);queueMicrotask(mostrarPendencia);return this;}
 delete(k){const r=super.delete(k);queueMicrotask(mostrarPendencia);return r;}
 clear(){super.clear();queueMicrotask(mostrarPendencia);}
}
const marcaConfirmada=new Map(),fila=new Fila(),aCancelar=new Map(),aConferir=new Map();let assinaturaIndividual=false,reenviando=false,emEnvio=null,entradaVencida=false;
// Só a ficha que está sendo reenviada fica parada; as outras continuam livres.
const esperaEnvio=id=>{if(id!==emEnvio)return false;msg('Esta ficha está sendo enviada agora. Aguarde um instante.');return true;};
// Anotação à parte para quando o banco do aparelho não aceita regravar a cópia: aquele pedido não vai mais.
const chaveCancelado=(endereco,requisicao)=>'w9:cancelado:'+endereco+':'+requisicao;
const foiCancelado=(endereco,requisicao)=>{try{return localStorage.getItem(chaveCancelado(endereco,requisicao))!==null;}catch{return false;}};
function marcarCancelado(endereco,requisicao){try{localStorage.setItem(chaveCancelado(endereco,requisicao),'1');return true;}catch{return false;}}
function limparCancelado(endereco,requisicao){try{localStorage.removeItem(chaveCancelado(endereco,requisicao));}catch{}}
// Recibo válido: o pedido chegou. Vale mais que a cópia que não pôde ser apagada.
const recebidas=new Set(),chaveRecebida=(endereco,requisicao)=>'w9:recebida:'+endereco+':'+requisicao;
function marcarRecebida(endereco,requisicao){recebidas.add(chaveRecebida(endereco,requisicao));try{localStorage.setItem(chaveRecebida(endereco,requisicao),'1');}catch{}}
function limparRecebida(endereco,requisicao){recebidas.delete(chaveRecebida(endereco,requisicao));try{localStorage.removeItem(chaveRecebida(endereco,requisicao));}catch{}}
const foiRecebida=(endereco,requisicao)=>{if(recebidas.has(chaveRecebida(endereco,requisicao)))return true;try{return localStorage.getItem(chaveRecebida(endereco,requisicao))!==null;}catch{return false;}};
// Toda alteração troca esta marca na hora, antes de qualquer espera: vale para as outras abas e continua valendo se a
// página fechar. Uma confirmação só autoriza o envio enquanto a marca for a mesma de quando foi feita.
const chaveMarca=endereco=>'w9:alterada:'+endereco;
const marcaDe=endereco=>{try{return localStorage.getItem(chaveMarca(endereco));}catch{return undefined;}};
function marcarAlteracao(endereco){try{localStorage.setItem(chaveMarca(endereco),crypto.randomUUID());return true;}catch{return false;}}
// O que uma aba não conseguiu gravar (marca ou cancelamento) ela segura com uma trava do navegador, que as outras abas veem
// sem depender do armazenamento. Solta quando consegue gravar, quando confirma de novo, ou quando a aba fecha.
const vetos=new Map(),nomeVeto=endereco=>'w9:veto:'+endereco;
function vetar(endereco){
 if(vetos.has(endereco)||!navigator.locks?.request)return;
 let soltar;const fim=new Promise(r=>soltar=r);
 vetos.set(endereco,{soltar,pedido:navigator.locks.request(nomeVeto(endereco),{mode:'shared'},()=>fim).catch(()=>{})});
}
async function soltarVeto(endereco){const v=vetos.get(endereco);if(!v)return;vetos.delete(endereco);v.soltar();await v.pedido;}
// Sem conseguir consultar as travas, vale como vetado.
async function vetado(endereco){try{const {held,pending}=await navigator.locks.query();return [...held,...pending].some(l=>l.name===nomeVeto(endereco));}catch{return true;}}
// Sem conseguir anotar, nada vai pela fila.
function gravaAnotacao(){try{localStorage.setItem('w9:prova','1');localStorage.removeItem('w9:prova');return true;}catch{return false;}}
const autorizado=(endereco,copia)=>!!copia.naFila&&!!copia.requisicao&&!foiCancelado(endereco,copia.requisicao)&&(copia.edicao??null)===marcaDe(endereco);
// Chamada sem nenhuma espera entre ela e o envio final, que é o ponto sem volta.
const anulado=(id,endereco,requisicao,marca)=>marcaDe(endereco)!==marca||foiCancelado(endereco,requisicao)||aCancelar.get(id)===requisicao;
const resumoDe=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(
 JSON.stringify({versao:data.versao,manifesto_hash:data.manifesto_hash??null,dados:data.dados})))),x=>x.toString(16).padStart(2,'0')).join('');
const objeto=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
// Nada do servidor vale como recebimento sem dizer o que foi gravado.
const semConfirmacao=()=>Object.assign(Error('O servidor respondeu sem confirmar.'),{httpStatus:200});
// O recibo tem de ser desta ficha e da versão seguinte, e comprovar o conteúdo que foi mandado. Nada é convertido.
function conferirGravada(r,status,id,data,resumo){
 if(r?.status!==status||r.escala_id!==id||!Number.isInteger(r.versao)||r.versao!==data.versao+1||!(r.nota===null||Number.isFinite(r.nota))
  ||!Array.isArray(r.dados?.itens)||r.dados.itens.length!==data.dados.itens.length||!(r.repeticao===undefined||r.repeticao===true))throw semConfirmacao();
 if(status==='enviada'?!/^[a-f0-9]{64}$/.test(r.assinatura)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.assinado_em)
  ||r.requisicao?.id!==data.requisicao||r.requisicao.hash!==resumo:r.resumo!==resumo)throw semConfirmacao();
 return r;
}
function conferirPreparacao(r,id,data,resumo){if(r?.repeticao!==undefined)return conferirGravada(r,'enviada',id,data,resumo);if(r?.modo!=='interno'&&r?.modo!=='individual')throw semConfirmacao();return r;}
// A consulta só vale completa: os itens da ficha guardada, a regra do quesito e a situação coerente com a integridade.
const porPeso=q=>q==='correcao'||q==='harmonia';
const itemValido=(q,x)=>q==='interpretacao'?typeof x==='string'&&!!x:porPeso(q)?typeof x?.item==='string'&&Array.isArray(x.pesos):typeof x?.nome==='string';
const regraValida=(q,g)=>q==='interpretacao'?Number.isFinite(g?.tradicionalidadeMax):porPeso(q)?Number.isFinite(g?.maximo):Array.isArray(g?.itens);
// Cada item da planilha consultada tem de ter a forma que o servidor grava para o quesito (src/avaliacao.js e
// quesitos-complementares.js): todos os campos, e a situação de acordo com as ocorrências.
const textos=(o,campos)=>campos.every(k=>typeof o[k]==='string');
const situada=(estado,lista,cada)=>['pendente','zero','desconto'].includes(estado)&&Array.isArray(lista)&&(estado==='desconto')===!!lista.length&&lista.every(o=>objeto(o)&&cada(o));
const itemGravado=(q,x)=>objeto(x)&&(porPeso(q)?textos(x,['descritivo'])&&situada(x.estado,x.ocorrencias,o=>Number.isFinite(o.valor)&&textos(o,['quem']))
 :q==='musica'?situada(x.estado,x.ocorrencias,o=>Number.isFinite(o.valor)&&textos(o,['instrumento','parte','compasso','descritivo']))
 :(x.valor===null||Number.isFinite(x.valor))&&textos(x,['descritivo']));
const extrasGravados=(q,d)=>q==='harmonia'?Number.isFinite(d.valorizacao)&&textos(d,['justificativaValorizacao'])
 :q==='interpretacao'?Number.isFinite(d.tradicionalidade)&&textos(d,['descritivoTradicionalidade'])
 :q==='indumentaria'?situada(d.estadoFiscalizacao,d.fiscalizacao,o=>(o.valor===null||Number.isFinite(o.valor))&&textos(o,['participante','descritivo'])):true;
const dadosGravados=(q,d,n)=>Array.isArray(d?.itens)&&d.itens.length===n&&d.itens.every(x=>itemGravado(q,x))&&typeof d.parecer==='string'&&extrasGravados(q,d);
function fichaReconhecida(r,id,copia,q){
 const n=copia?.dados?.itens?.length;
 if(!Array.isArray(r?.ficha)||!n||r.ficha.length!==n||r.cabecalho?.id!==id||r.cabecalho.quesito!==q
  ||!r.ficha.every(x=>itemValido(q,x))||!regraValida(q,r.regra))return false;
 const p=r.planilha,estado=r.integridade?.estado;
 if(p===null)return copia.versao===0&&estado==='nao_enviada';
 if(p?.escala_id!==id||!Number.isInteger(p.versao)||p.versao<Math.max(1,copia.versao)||p.dados?.itens?.length!==n)return false;
 // Só o rascunho destrava a ficha, então é o conteúdo dele que precisa estar inteiro.
 return p.status==='rascunho'?estado==='nao_enviada'&&dadosGravados(q,p.dados,n):p.status==='enviada'&&['verificado','legado_sem_snapshot'].includes(estado);
}
// Uma só leitura do que aconteceu com um envio; fila, trava, cópia guardada e mensagem saem daqui.
//  recusa: o servidor respondeu que não grava este pedido. É a única resposta que cancela um envio confirmado.
//  sessao: a entrada venceu; o envio espera a pessoa entrar de novo.
//  ocupado: servidor com defeito ou pedindo calma, ou resposta que não é dele; tenta de novo, cada vez mais espaçado.
//  rede: sem comunicação; tenta assim que puder.
//  local: problema neste aparelho; o que está gravado fica para a próxima entrada.
function tipoDaFalha(e){
 if(e?.falhaRede)return 'rede';
 const s=e?.httpStatus;
 if(s===undefined)return 'local';
 if(s===401)return 'sessao';
 return e.doServidor&&s>=400&&s<500&&![408,425,429].includes(s)?'recusa':'ocupado';
}
// As funções abaixo recebem a ficha já reservada (guarda): ninguém muda a cópia entre uma leitura e a gravação.
async function lerGuardado({armazenamento,endereco,chave}){
 const registro=await armazenamento.ler();
 const copia=registro.raw===null||registro.legado!==null?null:await abrirLocal(chave,endereco,registro.raw);
 return {registro,copia};
}
// Regrava só a autorização e a dúvida; o conteúdo fica como está.
async function regravar({armazenamento,endereco,chave},registro,copia,{naFila=!!copia.naFila,incerto=!!registro.incerto}){
 const {naFila:_,...resto}=copia;
 const raw=await cifrarLocal(chave,endereco,{...resto,...(naFila?{naFila:true}:{})});
 const novo={...await armazenamento.trocar(registro.revisao,raw,{incerto,reconciliado:true}),legado:null};
 if(endereco===localAddress&&local?.revisao===registro.revisao){autorizacaoDescarte=null;local=novo;}
 return novo;
}
// Retira a autorização de um pedido. Devolve se ficou anotado onde vale também depois de fechar a página.
async function retirarAutorizacao(guarda,requisicao){
 const marcado=marcarCancelado(guarda.endereco,requisicao);
 try{
  const {registro,copia}=await lerGuardado(guarda);
  if(copia?.naFila&&copia.requisicao===requisicao)await regravar(guarda,registro,copia,{naFila:false});
  limparCancelado(guarda.endereco,requisicao);
  return true;
 }catch{return marcado;}
}
// A dúvida sobre o que chegou só acaba com a ficha consultada, reconhecida e não enviada. Devolve 'livre', 'enviada' ou false (não deu para saber).
const confirmacaoDe=async guarda=>{try{return (await lerGuardado(guarda)).copia?.confirmacao;}catch{}};
async function liberarSeNaoGravada(id,guarda,requisicao,confirmacao){
 const a=authSeq;
 try{
  const {registro,copia}=await lerGuardado(guarda);
  if(copia?.requisicao!==requisicao)return false;
  // Uma confirmação posterior não é desta conferência.
  if(confirmacao!==undefined&&copia.confirmacao!==confirmacao||autorizado(guarda.endereco,copia))return 'superada';
  // Sem dúvida anotada não há o que consultar, e a ficha, que aceita alteração, não fica reservada esperando a rede.
  if(!registro.incerto){
   if(envioPendente?.id===id)envioPendente=null;
   if(atual===id)estadoLocal('Envio não feito. A ficha continua guardada neste aparelho.');
   return 'livre';
  }
  const r=await apiComPrazo('planilhas/'+encodeURIComponent(id));
  if(a!==authSeq)return false;
  if(!fichaReconhecida(r,id,copia,quesitoAvaliador))return false;
  if(r.planilha?.status==='enviada')return 'enviada';
  await regravar(guarda,registro,copia,{naFila:false,incerto:false});
  if(envioPendente?.id===id)envioPendente=null;
  if(atual===id)estadoLocal('Envio não feito. A ficha continua guardada neste aparelho.');
  return 'livre';
 }catch{return false;}
}
// Cancela e confere. Sem conseguir anotar, o pedido fica marcado nesta aba para nunca ir e para tentar anotar de novo.
async function cancelar(id,guarda,requisicao){
 fila.delete(id);
 const confirmacao=await confirmacaoDe(guarda);
 if(!await retirarAutorizacao(guarda,requisicao)){aCancelar.set(id,requisicao);vetar(guarda.endereco);return {anotado:false,livre:false};}
 aCancelar.delete(id);await soltarVeto(guarda.endereco);
 const situacao=await liberarSeNaoGravada(id,guarda,requisicao,confirmacao);
 // Sem resposta agora: a conferência fica pendente e não depende da fila de envio.
 if(situacao===false)aConferir.set(id,{requisicao,confirmacao});else aConferir.delete(id);
 return {anotado:true,livre:situacao==='livre'};
}
// O que fazer com um envio confirmado que falhou. Vale para o primeiro envio e para cada nova tentativa.
// Devolve o complemento da mensagem para quem avalia.
async function falhouOEnvio(id,requisicao,e,guarda){
 const a=authSeq;
 if(e.anulado){
  const {anotado}=await cancelar(id,guarda,requisicao);
  return anotado?'':' Este aparelho não conseguiu anotar o cancelamento. Não feche esta página.';
 }
 const tipo=tipoDaFalha(e);
 if(tipo==='recusa'){
  const {anotado,livre}=await cancelar(id,guarda,requisicao);
  if(!anotado)return ' O envio foi recusado, mas este aparelho não conseguiu anotar o cancelamento. Não feche esta página.';
  return ' O envio foi recusado e não será repetido.'+(livre?' Você pode corrigir a ficha e enviar de novo.':'');
 }
 if(assinaturaIndividual)return '';
 if(tipo==='sessao')entradaVencida=true;
 // Fica na fila só o que está autorizado na cópia; null é não ter conseguido ler.
 let guardado=null;
 try{const {copia}=await lerGuardado(guarda);guardado=!!copia&&copia.requisicao===requisicao&&!aCancelar.has(id)&&autorizado(guarda.endereco,copia);}catch{}
 if(a!==authSeq||guardado===false)return '';
 if(tipo==='local'){if(guardado!==null)fila.delete(id);return guardado?' Entre de novo neste aparelho e toque em Enviar agora.':'';}
 // Um item novo a cada falha: a tentativa em curso percebe que este pedido mudou.
 fila.set(id,{});
 const quando={rede:' Quando a internet voltar, toque em Enviar agora.',ocupado:' Toque em Enviar agora para tentar de novo.',sessao:' Toque em Sair, entre de novo e toque em Enviar agora.'}[tipo];
 return quando+(guardado?' Se fechar a página, a ficha continua guardada neste aparelho.':' Não feche esta página.');
}
// O aviso de ficha pendente nasce do que está gravado no aparelho, não do que a aba lembra: é relido na entrada, a cada
// ciclo e depois de cada operação. "conferir" são as que não dá para mandar pela fila (em dúvida, alteradas depois da
// confirmação ou ilegíveis). A releitura só lê, sem reservar a ficha.
const conferir=new Set();let relendo=null,relerDeNovo=false,semVerificar=false;
function marcarVerificacao(falhou){if(semVerificar!==falhou){semVerificar=falhou;mostrarPendencia();}}
function retomarFila(){
 if(relendo){relerDeNovo=true;return relendo;}
 relendo=(async()=>{let achou=false;do{relerDeNovo=false;achou=await relerPendentes()||achou;}while(relerDeNovo);return achou;})().finally(()=>{relendo=null;});
 return relendo;
}
async function relerPendentes(){
 if(perfil!=='avaliador'||!token||!localKey||!localScope)return false;
 const a=authSeq,chave=localKey,escopo=localScope;
 // Só consulta o que já existe: a entrada não cria nem atualiza o banco do aparelho.
 // Não conseguir consultar é diferente de não haver nada: a tela avisa e tenta de novo.
 let bancos;
 try{bancos=await indexedDB.databases();}catch{if(a===authSeq)marcarVerificacao(true);return false;}
 if(a!==authSeq)return false;
 if(!bancos.some(b=>b.name==='w9-rascunhos'&&b.version>=2)){marcarVerificacao(false);return false;}
 let achou=false,mudou=false,falhou=false;
 // Inclui as que a lista já dá como enviadas: a resposta pode ter se perdido antes de a página fechar.
 for(const id of [...new Set([...fichasLista.map(r=>r.id),...idsOffline,...fila.keys(),...conferir])]){
  if(a!==authSeq)return false;
  const endereco=enderecoLocal(escopo,id),antes=fila.get(id);let registro,copia=null,ilegivel=false;
  try{registro=await lerRegistro(endereco);}catch{falhou=true;continue;}
  try{if(registro.raw!==null)copia=await abrirLocal(chave,endereco,registro.raw);}catch{ilegivel=true;}
  // O veto de outra aba conta aqui como conta na hora de enviar.
  const vetada=!!copia?.naFila&&await vetado(endereco);
  // Enquanto a cópia era lida, a pessoa pode ter saído; a ficha em operação é relida quando ela terminar.
  if(a!==authSeq)return false;
  if(id===emEnvio||(busy&&id===atual)||fila.get(id)!==antes)continue;
  // Com recibo válido anotado neste aparelho não há o que mandar, mesmo que a cópia tenha ficado.
  const chegou=!!copia?.requisicao&&foiRecebida(endereco,copia.requisicao);
  const vai=!chegou&&!vetada&&!assinaturaIndividual&&!ilegivel&&!!copia&&autorizado(endereco,copia)&&!aCancelar.has(id);
  const duvida=!chegou&&!vai&&(ilegivel||!!registro.incerto||(!!copia?.naFila&&!!copia.requisicao&&!foiCancelado(endereco,copia.requisicao)));
  if(vai&&!antes){fila.set(id,{});achou=mudou=true;}
  else if(!vai&&antes){fila.delete(id);mudou=true;}
  if(duvida!==conferir.has(id)){conferir[duvida?'add':'delete'](id);mudou=true;}
 }
 marcarVerificacao(falhou);
 if(mudou){mostrarPendencia();assinaturaLista='';desenharLista(fichasLista,ultimaSituacao);mostrarProxima();}
 return achou;
}
// enviar só é verdadeiro no toque em "Enviar agora"; o ciclo automático apenas cancela e confere.
async function reenviarFila(enviar=false){
 if(reenviando||(!(enviar&&fila.size)&&!aCancelar.size&&!aConferir.size)||busy||loading||autoSave||!token||modoPacote||!localKey)return;
 reenviando=true;const a=authSeq,chave=localKey,escopo=localScope;let reabrir=null;
 try{
  // Primeiro os cancelamentos que ainda não puderam ser anotados.
  for(const [id,requisicao] of [...aCancelar]){
   const endereco=enderecoLocal(escopo,id);
   await reservarLocal(endereco,async armazenamento=>{if(a===authSeq&&await retirarAutorizacao({armazenamento,endereco,chave},requisicao)){aCancelar.delete(id);await soltarVeto(endereco);aConferir.set(id,{requisicao,confirmacao:await confirmacaoDe({armazenamento,endereco,chave})});}}).catch(()=>{});
  }
  // Cancelamento pendente tem prioridade: enquanto existir, a ficha não vai por nenhum caminho.
  for(const id of aCancelar.keys())fila.delete(id);
  if(entradaVencida)return;
  for(const [id,{requisicao,confirmacao}] of [...aConferir]){
   const endereco=enderecoLocal(escopo,id);
   await reservarLocal(endereco,async armazenamento=>{if(a===authSeq&&await liberarSeNaoGravada(id,{armazenamento,endereco,chave},requisicao,confirmacao)){aConferir.delete(id);if(atual===id&&localAddress===endereco)aplicarTrava();}}).catch(()=>{});
  }
  for(const [id,pedido] of enviar?[...fila]:[]){
   const endereco=enderecoLocal(escopo,id),path='planilhas/'+encodeURIComponent(id);
   // A ficha aberta não muda enquanto vai: o que é enviado é o que foi confirmado.
   if(busy||loading||a!==authSeq)break;
   if(fila.get(id)!==pedido)continue;
   emEnvio=id;let parar=false;
   const aberta=()=>atual===id&&localAddress===endereco;if(aberta())aplicarTrava();
   try{
    await reservarLocal(endereco,async armazenamento=>{
     const guarda={armazenamento,endereco,chave};let requisicao=null;
     try{
      let {registro,copia}=await lerGuardado(guarda);
      if(a!==authSeq||fila.get(id)!==pedido)return;
      // A cópia é quem autoriza: sem autorização gravada, nada vai.
      if(!copia?.naFila||!copia.requisicao){fila.delete(id);return;}
      requisicao=copia.requisicao;
      const marca=copia.edicao??null,desistir=async()=>{
       const {anotado}=await cancelar(id,guarda,requisicao);
       msg('Esta ficha foi alterada depois da confirmação e não foi enviada. Abra, confira e envie de novo.'+(anotado?'':' Não feche esta página.'));
      };
      if(anulado(id,endereco,requisicao,marca)){await desistir();return;}
      const data={dados:copia.dados,versao:copia.versao,manifesto_hash:copia.manifesto_hash,requisicao};
      const resumo=await resumoDe(data);
      if(await vetado(endereco)||anulado(id,endereco,requisicao,marca)){await desistir();return;}
      if(!gravaAnotacao()){msg('Este aparelho não está conseguindo gravar: a ficha não foi enviada.');return;}
      const preparado=await conferirPreparacao(await apiComPrazo(path+'/enviar','POST',{...data,preparar_assinatura:true}),id,data,resumo);
      // Depois de cada espera: ainda é a mesma sessão e a ficha continua na fila?
      if(a!==authSeq||fila.get(id)!==pedido)return;
      if(!preparado.repeticao){
       if(preparado.modo!=='interno'){await cancelar(id,guarda,requisicao);msg('Esta ficha precisa da sua assinatura. Abra e envie de novo.');return;}
       // A regravação é também a prova de que o aparelho grava.
       registro=await regravar(guarda,registro,copia,{incerto:true});
       if(a!==authSeq||fila.get(id)!==pedido)return;
       if(await vetado(endereco)||anulado(id,endereco,requisicao,marca)){await desistir();return;}
       if(a!==authSeq||fila.get(id)!==pedido||!gravaAnotacao())return;
       conferirGravada(await apiComPrazo(path+'/enviar','POST',data),'enviada',id,data,resumo);
      }
      marcarRecebida(endereco,requisicao);conferir.delete(id);fila.delete(id);
      let aviso='Ficha enviada.';
      try{await armazenamento.trocar(registro.revisao,null,{reconciliado:true});limparCancelado(endereco,requisicao);limparRecebida(endereco,requisicao);}
      catch(e){aviso='Ficha enviada. A cópia deste aparelho não pôde ser apagada: '+e.message;}
      if(a!==authSeq)return;
      fichasOffline.remover(id);
      if(aberta()){dirty=false;envioPendente=null;reabrir=id;}
      msg(aviso);
     }catch(e){
      if(a!==authSeq)return;
      if(!requisicao){marcarVerificacao(true);msg('Uma ficha guardada não pôde ser lida neste aparelho: '+e.message);return;}
      const tipo=tipoDaFalha(e),complemento=await falhouOEnvio(id,requisicao,e,guarda);
      if(a!==authSeq)return;
      // Sem rede, as outras também não passariam.
      if(tipo==='rede'){parar=true;msg('Sem internet: nada foi confirmado pelo servidor. Toque em Enviar agora quando a conexão voltar.');return;}
      msg('Uma ficha guardada não foi enviada: '+e.message+complemento);
      parar=tipo==='sessao'||e.httpStatus===429;
     }
    });
   }catch(e){
    if(e.code==='W9_RASCUNHO_OCUPADO')msg('Uma ficha guardada está em uso em outra aba e não foi enviada. Feche a outra aba e toque em Enviar agora.');
    else if(a===authSeq){marcarVerificacao(true);msg('Uma ficha guardada não foi enviada: '+e.message);}
   }finally{emEnvio=null;if(a===authSeq&&aberta())aplicarTrava();}
   if(parar)break;
  }
 }finally{reenviando=false;emEnvio=null;}
 if(a!==authSeq)return;
 if(reabrir&&atual===reabrir)await open(reabrir).catch(()=>{});
 if(a!==authSeq)return;
 await retomarFila().catch(()=>{});
 await lista().catch(()=>{});
 const agora=await situacaoDoTablado();if(a!==authSeq)return;
 assinaturaLista='';desenharLista(fichasLista,agora);
}
// A nota aparece sozinha enquanto a ficha é preenchida (coberta, como sempre). Quem calcula é o servidor; nada é gravado.
let relogioNota=null,pedidoNota=0;
function agendarNota(){
 clearTimeout(relogioNota);const n=++pedidoNota,id=atual;
 relogioNota=setTimeout(async()=>{
  if(n!==pedidoNota||id!==atual||busy||loading||perfil!=='avaliador'||modoPacote||offlineAtual||localBlocked||local?.incerto||$('enviar').hidden)return;
  try{const r=await apiComPrazo('planilhas/'+encodeURIComponent(id)+'/calcular','POST',{dados:dados(),versao,manifesto_hash:manifestoHash});
   if(n===pedidoNota&&id===atual&&!busy)escreverNota('Prévia (não válida): ',notaFmt(r.nota),indFmt(r.dados));
  }catch{ /* A nota automática é só um adiantamento; o envio confere tudo de novo e mostra o erro. */ }
 },900);
}
async function acao(tipo){
 if(modoPacote){msg('Saia e entre online para confirmar.');return;}
 if(busy||loading||!atual||esperaEnvio(atual))return;
 // TA-05: salvar rascunho não pode tirar da fila um envio já confirmado.
 if(tipo==='salvar'&&fila.has(atual)&&!aCancelar.has(atual)&&marcaDe(localAddress)===marcaConfirmada.get(atual)){msg('Esta ficha já está confirmada e aguardando envio. Toque em Enviar agora. Para mudar algo, altere a ficha e envie de novo.');return;}
 // Ditado em curso: para, o resto da fala entra no texto e a pessoa confere antes de mandar.
 if(tipo!=='calcular'&&ditado?.ouvindo()){ditado.parar();msg(`Encerrei o ditado. Confira o texto e toque em ${tipo==='enviar'?'enviar':'salvar'} de novo.`);return;}
 // O que falta é mostrado no lugar, antes de qualquer envio. O servidor continua conferindo tudo.
 if(tipo==='enviar'&&!localBlocked&&!local?.incerto&&!semEdicao()){const faltas=pendencias(quesito,dados());if(faltas.length){msg(mostrarFaltas(faltas));return;}limparFaltas();}
 clearTimeout(relogioNota);pedidoNota++;
 busy=true;
 $('campos').disabled=true;
 const id=atual;
 let pedido=null;
 for(const x of ['calcular','salvar','enviar'])$(x).disabled=true;
 try{
  await autoSave;
  const data=local?.incerto&&tipo==='enviar'&&envioPendente?
   JSON.parse(envioPendente.fingerprint):{dados:dados(),versao,manifesto_hash:manifestoHash};
  const path='planilhas/'+encodeURIComponent(id),marca=localAddress?marcaDe(localAddress):null;
  if(tipo==='calcular'){
   const r=await apiComPrazo(path+'/calcular','POST',data);
   escreverNota('Prévia (não válida): ',notaFmt(r.nota),indFmt(r.dados));
   return;
  }
  if(localBlocked||!local)throw Error('Cópia local bloqueada. Reabra a ficha antes de enviar ou resolva a cópia preservada.');
  const endereco=localAddress,chave=localKey;
  await reservarLocal(endereco,async armazenamento=>{
   const atualNoDispositivo=await armazenamento.ler();
   if(atualNoDispositivo.revisao!==local.revisao||atualNoDispositivo.legado!==null){
    throw conflitoLocal();
   }
   // Confirmação gravada por outra aba também impede o rascunho de passar por cima.
   if(tipo==='salvar'&&atualNoDispositivo.raw!==null){
    const c=await abrirLocal(chave,endereco,atualNoDispositivo.raw);
    if(!aCancelar.has(id)&&autorizado(endereco,c)){fila.set(id,{...fila.get(id)});msg('Esta ficha já está confirmada e aguardando envio. Toque em Enviar agora.');return;}
   }
   if(tipo==='enviar'&&!confirm('Enviar esta ficha? Depois de enviada, ela não pode mais ser alterada.'))return;
   if(tipo==='enviar'){pedido=data;msg('Enviando…');}
   let r;
   try{r=tipo==='enviar'?await enviarFicha(id,path,data,armazenamento,marca):await salvarRemoto(id,path,data,armazenamento);}
   // A falha é resolvida com a ficha ainda reservada, para nenhuma outra aba agir no meio.
   catch(e){if(pedido?.requisicao)e.complemento=await falhouOEnvio(id,pedido.requisicao,e,{armazenamento,endereco,chave});throw e;}
   if(!r)return;
   fichasOffline.remover(id);
   offlineAtual=false;
   $('estadoOffline').textContent='';
   versao=r.versao;
   dirty=false;
   await limparLocalConfirmado(armazenamento,tipo==='enviar'?data.requisicao:null);
   escreverNota(tipo==='enviar'?'Nota enviada: ':'Nota provisória do rascunho: ',notaFmt(r.nota),indFmt(r.dados));
   if(tipo==='enviar'){
    envioPendente=null;pedido=null;fila.delete(id);aConferir.delete(id);limparCancelado(endereco,data.requisicao);
    for(const x of ['calcular','salvar','enviar'])$(x).hidden=true;
    $('abrirComprovante').hidden=false;
    estadoLocal($('estadoLocal').textContent);
    msg(r.repeticao?'O envio anterior já tinha chegado. Ficha enviada.':'Ficha enviada.');
   }else msg('Rascunho salvo.');
  });
  mostrarProxima();lista().then(mostrarProxima).catch(()=>{});
 }catch(e){
  if(e.code==='W9_RASCUNHO_CONFLITO'||e.code==='W9_RASCUNHO_OCUPADO')localBlocked=true;
  let espera='';
  if(pedido?.requisicao){
   espera=e.complemento??'';
   if(fila.has(id))dirty=false;
   assinaturaLista='';desenharLista(fichasLista,ultimaSituacao);mostrarProxima();
  }
  msg(e.message+(local?.raw?' A ficha continua guardada neste aparelho.':'')+espera);
 }finally{
  busy=false;
  aplicarTrava();
  for(const x of ['calcular','salvar','enviar'])$(x).disabled=false;
 }
}
async function salvarRemoto(id,path,data,armazenamento){
 await guardarLocal(data,armazenamento);
 const resumo=await resumoDe(data);
 return conferirGravada(await apiComPrazo(path,'PUT',data),'rascunho',id,data,resumo);
}
async function enviarFicha(id,path,data,armazenamento,marca){
 const fingerprint=JSON.stringify(data);
 const mesma=envioPendente?.id===id&&envioPendente.fingerprint===fingerprint;
 if(local.incerto&&!mesma)throw Error('Envio anterior sem confirmação. Reabra e recupere o mesmo conteúdo.');
 if(!mesma)envioPendente={id,fingerprint,requisicao:crypto.randomUUID().replaceAll('-','')};
 data.requisicao=envioPendente.requisicao;
 // A confirmação é anotada antes de falar com o servidor: fechar a página no meio não perde o envio.
 // Com assinatura individual não há envio automático, então nada é anotado.
 fila.delete(id);aConferir.delete(id);
 // Cada confirmação tem identificação própria.
 const confirmacao=crypto.randomUUID();
 // O cancelamento anterior só sai depois que a confirmação nova está gravada.
 if(!local.incerto)await guardarLocal({...data,naFila:!assinaturaIndividual,edicao:marca,confirmacao},armazenamento);
 else{
  // Repetição de um envio em dúvida: a confirmação de agora volta a autorizar a cópia.
  const guarda={armazenamento,endereco:localAddress,chave:localKey},{registro,copia}=await lerGuardado(guarda);
  if(copia?.requisicao!==data.requisicao)throw conflitoLocal();
  await regravar(guarda,registro,{...copia,edicao:marca,confirmacao},{naFila:!assinaturaIndividual});
 }
 aCancelar.delete(id);await soltarVeto(localAddress);limparCancelado(localAddress,data.requisicao);marcaConfirmada.set(id,marca);
 const resumo=await resumoDe(data),endereco=localAddress;
 // A consulta às travas vem antes: depois dela não há mais espera até a chamada.
 const conferirConfirmacao=async()=>{if(await vetado(endereco)||anulado(id,endereco,data.requisicao,marca))throw Object.assign(Error('A ficha foi alterada depois da confirmação: nada foi enviado. Feche outras abas desta ficha, confira e envie de novo.'),{anulado:true});};
 await conferirConfirmacao();
 const preparado=await conferirPreparacao(await apiComPrazo(path+'/enviar','POST',{...data,preparar_assinatura:true}),id,data,resumo);
 if(preparado.repeticao)return preparado;
 if(preparado.modo==='individual'){
  if(!assinaturaIndividual&&!local.incerto)await guardarLocal({...data,naFila:false,edicao:marca,confirmacao},armazenamento);
  const par=await lerPar(localScope);
  if(!confirm('Assinar individualmente a nota '+notaFmt(preparado.nota)+' calculada pelo servidor? A ficha será bloqueada.'))return;
  data.prova=await assinarDesafio(par,preparado);
 }
 // Sobrevive à perda da aba depois de o POST poder ter chegado ao servidor.
 if(!local.incerto){
  autorizacaoDescarte=null;
  local={...await armazenamento.trocar(local.revisao,local.raw,{incerto:true}),legado:null};
 }
 estadoLocal('Enviando. A ficha fica guardada neste aparelho até o servidor confirmar.');
 await conferirConfirmacao();
 return conferirGravada(await apiComPrazo(path+'/enviar','POST',data),'enviada',id,data,resumo);
}
$('calcular').onclick=()=>acao('calcular');
$('salvar').onclick=()=>acao('salvar').finally(()=>retomarFila().catch(()=>{}));
$('enviar').onclick=()=>acao('enviar').finally(()=>retomarFila().catch(()=>{}));

const TRECHOS_POR_QUESITO={musica:['no início','no meio','no final','durante toda a dança']};
function renderComplementar(f,r){
 if(!Array.isArray(r.ficha))throw Error('Ficha complementar sem configuração; abra outro evento');
 f.append(el('p','Pesos e critérios de demonstração.'));
 const p=r.planilha?.dados;
 const estado=(v)=>{const n=select([['pendente','Não avaliado'],['zero','Zero erro'],['desconto','Desconto']],v||'pendente');n.className='estado';return n;};
 function blocoOcorrencias(card,campoPeso,registros,campos,st,pesos){
  const lista=el('div');lista.className='ocorrencias';card.append(lista);
  const add=(o={})=>{const row=el('div');row.append(campoPeso(o.valor));for(const [k,label] of campos){const l=el('label',label+' ');const t=el(k==='descritivo'?'textarea':'input');t.className=k;t.value=o[k]||'';l.append(t);row.append(l);}const del=el('button','Remover');del.type='button';del.onclick=()=>{row.remove();card.querySelector('.desfazer')?.remove();if(!lista.children.length)st.value='pendente';marcarEdicao();};row.append(ajudaDeTexto(row.querySelector('.descritivo'),TRECHOS_POR_QUESITO[quesito]??[]),del);esquecerDesfazer(card,row);lista.append(row);return row;};
  registros.forEach(add);if(pesos)card.insertBefore(botoesDePeso(pesos,valor=>{const antes=st.value;st.value='desconto';descontoLancado(card,st,antes,add({valor}),valor);}),lista);else{const b=el('button','Adicionar ocorrência');b.type='button';b.onclick=()=>{st.value='desconto';add();marcarEdicao();};card.append(b);}st.onchange=()=>aoTrocarSituacao(card,st,lista);
 }
 // Música: um dos descontos do painel. Fiscalização de pilcha: o regulamento só dá o teto; o valor é de quem avalia e começa em branco.
 const daLista=pesos=>v=>{const s=select(pesos.map(p=>[String(p),notaFmt(p)]),String(v??pesos[0]));s.className='peso';return s;};
 const livre=max=>v=>{const l=numero(`Desconto (0,001 a ${notaFmt(max)})`,v,max,'peso');l.querySelector('input').min=.001;return l;};
 r.ficha.forEach((item,i)=>{const c=el('article');c.className='criterio-complementar';c.append(el('strong',(item.grupo?item.grupo+' · ':'')+item.nome));const d=p?.itens[i];if(quesito==='musica'){const st=estado(d?.estado);c.append(st);blocoOcorrencias(c,daLista(item.pesos),d?.ocorrencias||[],[['instrumento','Instrumento'],['parte','Parte'],['compasso','Compasso'],['descritivo','Descritivo']],st,item.pesos);}else{c.append(numero('Nota',d?.valor??null,item.max,'valor'),descricao('Descritivo',d?.descritivo||''));c.append(ajudaDeTexto(c.querySelector('textarea'),TRECHOS));}f.append(c);});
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

$('carregarApuracao').onclick=async()=>{const a=authSeq;try{const rows=await api('apresentacoes');const cadastro=await api('preparacao').catch(()=>null);if(a!==authSeq)return;const nomeDoGrupo=new Map((cadastro?.grupos??[]).map(g=>[g.id,g.nome]));for(const r of rows)r.nome=nomeDoGrupo.get(r.grupo_origem_id)??r.grupo_id;const target=$('apresentacoes');target.replaceChildren();carregarUniversos(rows);$('resultado').replaceChildren();for(const r of rows){const o=el('option',`${r.etapa} · ${r.categoria} · ${r.nome}`);o.value=r.id;target.append(o);}if(!rows.length)msg('Nenhuma escala fechada ainda. Feche a primeira em Escala.');}catch(e){if(a===authSeq)msg(e.message);}};
$('formApuracao').onsubmit=async e=>{e.preventDefault();const a=authSeq;const form=e.currentTarget;const id=$('apresentacoes').value;if(!id){msg('Carregue e selecione uma apresentação.');return;}const button=$('calcularApuracao');button.disabled=true;$('resultado').replaceChildren();try{const r=await api('apresentacoes/'+encodeURIComponent(id)+'/previa','POST',{tpo:form.tpo.valueAsNumber,reg:form.reg.valueAsNumber,justificativa:form.justificativa.value});if(a!==authSeq)return;const dst=$('resultado');dst.append(el('h3',`${r.grupo} · ${r.etapa} · ${r.categoria}`),el('p',`${r.verificadas} de ${r.esperadas} fichas verificadas`));if(!r.completa){dst.append(el('strong','Resultado bloqueado: fichas pendentes ou inválidas.'));for(const p of r.pendencias)dst.append(el('p',`${nomes[p.quesito]} · ${p.estado}`));return;}dst.append(el('strong','PRÉVIA DEMONSTRATIVA — NÃO HOMOLOGÁVEL'));for(const [q,n] of Object.entries(r.resultado))dst.append(el('p',`${nomes[q]||q}: ${notaFmt(n)}`));for(const [q,n] of Object.entries(r.descontos))if(typeof n==='number')dst.append(el('p',`${q.toUpperCase()}: −${notaFmt(n)}`));for(const d of r.detalhes){dst.append(el('h4',d.nome));for(const [q,fs] of Object.entries(d.quesitos))dst.append(el('p',`${nomes[q]}: ${fs.map(f=>notaFmt(f.nota)+(f.descartada?' (descartada)':'')).join(' · ')}`));}dst.append(el('p',r.aviso));}catch(e){if(a===authSeq)msg(e.message);}finally{button.disabled=false;}};

let universos=[],selecionados=[],classSeq=0;
function limparRelatorio(){ $('relatorioRanking').hidden=true;$('tabelaRelatorio').replaceChildren();$('metadadosRelatorio').replaceChildren(); }
function limparClassificacao(){limparRelatorio();classSeq++;universos=[];selecionados=[];$('universoClassificacao').replaceChildren();$('descontosClassificacao').replaceChildren();$('formClassificacao').hidden=true;$('ranking').replaceChildren();$('formHistorico').reset();}
function carregarUniversos(rows){limparClassificacao();const groups=new Map();for(const r of rows){const k=JSON.stringify([r.etapa,r.categoria]);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}universos=[...groups.values()];universos.forEach((g,i)=>{const o=el('option',`${g[0].etapa} · ${g[0].categoria} (${g.length} apresentações)`);o.value=String(i);$('universoClassificacao').append(o);});}
$('universoClassificacao').onchange=()=>{limparRelatorio();classSeq++;selecionados=[];$('descontosClassificacao').replaceChildren();$('formClassificacao').hidden=true;$('ranking').replaceChildren();};
$('prepararClassificacao').onclick=()=>{limparRelatorio();classSeq++;const g=universos[Number($('universoClassificacao').value)];if(!g?.length){msg('Carregue as apresentações primeiro.');return;}selecionados=g;const dst=$('descontosClassificacao');dst.replaceChildren();$('ranking').replaceChildren();for(const r of g){const card=el('article');card.append(el('h3',r.nome),numero('Desconto de tempo (TPO)',null,100,'tpo'),numero('Desconto de regulamento (REG)',null,100,'reg'),descricao('Justificativa da simulação','','justificativa'));for(const n of card.querySelectorAll('input,textarea'))n.required=true;dst.append(card);}$('formClassificacao').hidden=false;};
function mostrarRanking(r){limparRelatorio();const dst=$('ranking');dst.replaceChildren();if(!r.ranking){dst.append(el('strong','Classificação bloqueada: avaliações pendentes ou inválidas.'));for(const p of r.pendencias)dst.append(el('p',`${p.apresentacao_id}: ${p.pendencias.length} pendências`));return;}dst.append(el('strong','CLASSIFICAÇÃO DEMONSTRATIVA — NÃO HOMOLOGÁVEL'),el('p',r.aviso),el('p',`Registro: ${r.id}`),el('p',`SHA-256: ${r.hash}`));if(r.historico)dst.append(el('p',r.universoAlterado?'Histórico: universo alterado desde a emissão.':'Histórico: integridade do registro conferida; fichas atuais não revalidadas.'));for(const x of r.ranking){const a=el('article');a.append(el('h3',`${x.posicao}º${x.empate?' (empate)':''} · ${x.grupo}`));for(const [q,n] of Object.entries(x.resultado))a.append(el('p',`${nomes[q]||q}: ${notaFmt(n)}`));dst.append(a);}if(r.relatorio)mostrarRelatorio(r);}
$('formClassificacao').onsubmit=async e=>{e.preventDefault();limparRelatorio();if(!selecionados.length)return;const a=authSeq,s=++classSeq;const btn=$('gerarClassificacao');btn.disabled=true;$('ranking').replaceChildren();try{const cards=[...$('descontosClassificacao').children];const b={etapa:selecionados[0].etapa,categoria:selecionados[0].categoria,apresentacoes:selecionados.map((r,i)=>({id:r.id,manifesto_hash:r.hash,tpo:cards[i].querySelector('.tpo')?.valueAsNumber,reg:cards[i].querySelector('.reg')?.valueAsNumber,justificativa:cards[i].querySelector('.justificativa').value}))};const r=await api('classificacoes-demo','POST',b);if(a===authSeq&&s===classSeq)mostrarRanking(r);}catch(e){if(a===authSeq&&s===classSeq)msg(e.message);}finally{btn.disabled=false;}};
$('formHistorico').onsubmit=async e=>{e.preventDefault();limparRelatorio();const a=authSeq,s=++classSeq;$('ranking').replaceChildren();try{const r=await api('classificacoes-demo/'+encodeURIComponent(e.currentTarget.elements.id.value));if(a===authSeq&&s===classSeq)mostrarRanking(r);}catch(e){if(a===authSeq&&s===classSeq)msg(e.message);}};

let proofSeq=0,provaExportavel=null;
function limparComprovante(){provaExportavel=null;$('exportarProvaIndividual').hidden=true;proofSeq++;$('comprovante').hidden=true;$('conteudoComprovante').replaceChildren();}
function mostrarComprovante(r){const dst=$('conteudoComprovante');dst.replaceChildren();const h=r.snapshot.cabecalho;dst.append(el('strong','DEMONSTRAÇÃO — SEM VALIDADE OFICIAL'),el('p',`${h.evento} | ${h.promotora} | ${h.cidade} · ${h.regiao} · ${h.mtg} · ${h.estado}`),el('p',`${h.grupo} · ${h.grupo_cidade} · ${h.grupo_regiao} · ${h.grupo_estado} | ${h.categoria} | ${h.etapa||'Sem escala fechada'}`),el('p',`${nomes[h.quesito]} · ${h.danca} · ${h.avaliador} | Regulamento ${h.regulamento}`),el('h3',`Nota: ${notaFmt(r.snapshot.nota)}`),el('p',`Envio autenticado em: ${r.snapshot.em} (UTC)`),el('p',r.aviso));const assinatura=r.snapshot.assinatura_individual;provaExportavel=assinatura?r.snapshot:null;$('exportarProvaIndividual').hidden=!provaExportavel;dst.append(el('p',assinatura?'Assinatura individual ECDSA verificada · chave '+assinatura.fingerprint:'Registro interno sem assinatura individual.'));const matriz=matrizDescontos(r.snapshot);if(matriz){const wrap=el('div'),grade=el('table'),thead=el('thead'),head=el('tr'),body=el('tbody');wrap.className='matriz-scroll';grade.className='matriz-descontos';for(const label of matriz.headers){const th=el('th',label);th.scope='col';head.append(th);}thead.append(head);grade.append(thead);for(const row of matriz.rows){const tr=el('tr');for(const [i,value] of row.entries()){const td=el(i===0?'th':'td',value);if(i===0)td.scope='row';tr.append(td);}body.append(tr);}grade.append(body);wrap.append(grade);dst.append(el('h3','Matriz de descontos — quantidade por peso'),wrap,el('p','Z = zero erro; — = peso não previsto no painel desta ficha.'));}const view=linhasComprovante(r.snapshot),table=el('table'),thead=el('thead'),head=el('tr');for(const name of ['Critério / ocorrência','Tipo','Valor','Descritivo / identificação']){const th=el('th',name);th.scope='col';head.append(th);}thead.append(head);table.append(thead);const tbody=el('tbody');for(const row of view.rows){const tr=el('tr');for(const value of row)tr.append(el('td',value));tbody.append(tr);}table.append(tbody);dst.append(table,el('h3','Parecer'),el('p',view.parecer),el('h3','Autenticidade do registro'));const n=r.matriz.length,quiet=4,px=5,c=el('canvas');c.width=c.height=(n+quiet*2)*px;c.setAttribute('aria-label','QR do registro autenticado');const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#000';r.matriz.forEach((row,i)=>row.forEach((dark,j)=>{if(dark)ctx.fillRect((j+quiet)*px,(i+quiet)*px,px,px);}));dst.append(c,el('p',r.codigo));$('comprovante').hidden=false;}
$('abrirComprovante').onclick=async()=>{if(!atual)return;const a=authSeq,s=++proofSeq;try{const r=await api('planilhas/'+encodeURIComponent(atual)+'/comprovante');if(a===authSeq&&s===proofSeq)mostrarComprovante(r);}catch(e){if(a===authSeq&&s===proofSeq)msg(e.message);}};
$('formVerificar').onsubmit=async e=>{e.preventDefault();const a=authSeq,s=++proofSeq;try{const r=await api('comprovantes/verificar','POST',{codigo:$('codigoComprovante').value.trim()});if(a===authSeq&&s===proofSeq)mostrarComprovante(r);}catch(e){if(a===authSeq&&s===proofSeq){limparComprovante();msg(e.message);}}};
$('fecharComprovante').onclick=limparComprovante;$('imprimirComprovante').onclick=()=>{if(!$('comprovante').hidden)imprimir('comprovante');};

function mostrarRelatorio(r){const meta=$('metadadosRelatorio');meta.append(el('p',`${r.etapa} · ${r.categoria} | Registro ${r.id}`),el('p',`SHA-256: ${r.hash}`),el('p',r.aviso));const table=$('tabelaRelatorio'),thead=el('thead'),top=el('tr'),bottom=el('tr');const cols=el('colgroup');for(const group of r.relatorio.grupos)for(const _ of group.cols)cols.append(el('col'));table.append(cols);for(const group of r.relatorio.grupos){const th=el('th',group.label);th.colSpan=group.cols.length;th.scope='colgroup';top.append(th);for(const label of group.cols){const cell=el('th',label);cell.scope='col';bottom.append(cell);}}thead.append(top,bottom);table.append(thead);const tbody=el('tbody');for(const row of r.relatorio.rows){const tr=el('tr');for(const cell of row){const td=el('td',cell.texto??notaFmt(cell.valor));if(cell.descartada)td.classList.add('descartada');if(cell.subtotal)td.classList.add('subtotal');tr.append(td);}tbody.append(tr);}table.append(tbody);$('relatorioRanking').hidden=false;}
function imprimir(tipo){document.body.dataset.print=tipo;try{window.print();}finally{delete document.body.dataset.print;}}
$('imprimirRanking').onclick=()=>{if(!$('relatorioRanking').hidden)imprimir('ranking');};

// Preparação: sem autorização no cliente; a API valida sessão, escopo e composição.
let prepBusy=false,grupoRequests=new Map();
// Atalhos para as telas da coordenação (fase 2). Só aparecem quando a fase 2 está montada neste servidor.
// Sessão da coordenação nesta aba: é a mesma das telas da fase 2 e 3, para o menu abrir cada uma sem pedir o código de novo.
const CHAVE_COORD='w9-fase2-sessao';
const guardarCoordenacao=s=>{try{s?sessionStorage.setItem(CHAVE_COORD,JSON.stringify(s)):sessionStorage.removeItem(CHAVE_COORD);}catch{}};
const sessaoGuardada=()=>{try{return JSON.parse(sessionStorage.getItem(CHAVE_COORD));}catch{return null;}};
let menu=null;
async function mostrarAtalhos(a){if(perfil!=='coordenador')return;try{const m=await import('/fase2/menu.js');const [nav,secoes]=await Promise.all([m.criarMenu(),m.criarInicio()]);if(a!==authSeq||perfil!=='coordenador')return;$('menu')?.remove();document.querySelector('header').after(nav);menu=m;$('inicioCoordenacao').replaceChildren(...secoes);$('inicioCoordenacao').hidden=false;irAteEtapa();}catch{/* Servidor só com a fase 1: não há menu. */}}
// Escala e Resultado abrem como telas próprias: só a parte da etapa fica visível, já carregada.
function irAteEtapa(){if(!$('menu')||perfil!=='coordenador')return;menu.marcarAqui($('menu'));const so={'#escala':'preparacao','#resultado':'apuracao'}[location.hash]??null;$('inicioCoordenacao').hidden=!!so;$('painel').hidden=!!so;$('ferramentas').hidden=!!so;$('preparacao').hidden=so==='apuracao';$('apuracao').hidden=so==='preparacao';if(!so)return;if(so==='preparacao'&&$('formPreparar').hidden)$('carregarPreparacao').click();if(so==='apuracao'&&!$('apresentacoes').options.length)$('carregarApuracao').click();window.scrollTo(0,0);}
window.addEventListener('hashchange',irAteEtapa);
async function retomarCoordenacao(){const s=sessaoGuardada();if(s?.perfil!=='coordenador'||!s.token||token)return;const a=++authSeq;token=s.token;perfil=s.perfil;$('login').hidden=true;try{await api('preparacao');}catch(e){if(a===authSeq){token='';perfil='';$('login').hidden=false;if(!e.falhaRede)guardarCoordenacao(null);$('estadoOffline').textContent='';}return;}if(a!==authSeq)return;$('usuario').textContent=s.nome+' · '+perfil;$('formVerificar').hidden=false;mostrarSessao(true);$('apuracao').hidden=false;$('preparacao').hidden=false;mostrarAtalhos(a);await lista();}
function limparPreparacao(){ $('menu')?.remove();$('inicioCoordenacao').hidden=true;$('inicioCoordenacao').replaceChildren();$('preparacao').hidden=true;$('formGrupo').hidden=true;$('formPreparar').hidden=true;$('formGrupo').reset();$('formPreparar').reset();$('dancasPreparacao').replaceChildren();$('avaliadoresPreparacao').replaceChildren();$('formPreparar').elements.grupo_origem_id.replaceChildren();$('estadoPreparacao').textContent='';grupoRequests=new Map();}
const estadoPrep=t=>$('estadoPreparacao').textContent=t;
async function carregarPreparacao(){const a=authSeq;const r=await api('preparacao');if(a!==authSeq||perfil!=='coordenador')return;const f=$('formPreparar');const g=f.elements.grupo_origem_id;g.replaceChildren(new Option('Selecione',''));for(const x of r.grupos)g.append(new Option(`${x.nome} · ${x.categoria} · ${x.cidade}`,x.id));const d=$('dancasPreparacao');d.replaceChildren();for(let i=1;i<=3;i++){const l=el('label',`Dança ${i} `),s=el('select');s.required=true;s.name='danca'+i;s.append(new Option('Selecione',''));for(const x of r.dancas)s.append(new Option(x.nome,x.id));l.append(s);d.append(l);}const av=$('avaliadoresPreparacao');av.replaceChildren();for(const [q,nome] of Object.entries(nomes)){const fs=el('fieldset');fs.append(el('legend',nome));const users=r.avaliadores.filter(x=>x.quesito===q);if(!users.length)fs.append(el('p','Nenhum avaliador cadastrado neste quesito.'));for(const x of users){const l=el('label'),c=el('input');c.type='checkbox';c.name='av-'+q;c.value=x.id;l.append(c,document.createTextNode(' '+x.nome));fs.append(l);}av.append(fs);}$('formGrupo').hidden=false;f.hidden=false;}
async function prepAction(fn){if(prepBusy||perfil!=='coordenador')return;const a=authSeq;prepBusy=true;const buttons=Array.from($('preparacao').querySelectorAll('button'));buttons.forEach(b=>b.disabled=true);try{await fn(a);}catch(e){if(a===authSeq)estadoPrep(e.message);}finally{prepBusy=false;buttons.forEach(b=>b.disabled=false);}}
$('carregarPreparacao').onclick=()=>prepAction(async a=>{await carregarPreparacao();if(a===authSeq)estadoPrep('Cadastro carregado.');});
$('formGrupo').onsubmit=e=>{e.preventDefault();const form=e.target;return prepAction(async a=>{const b=Object.fromEntries(new FormData(form));for(const k of Object.keys(b))b[k]=b[k].trim();const fp=JSON.stringify(b);if(!grupoRequests.has(fp))grupoRequests.set(fp,Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join(''));b.requisicao=grupoRequests.get(fp);const r=await api('preparacao/grupos','POST',b);if(a!==authSeq)return;estadoPrep(`Grupo confirmado: ${r.nome}.`);form.reset();await carregarPreparacao();});};
$('formPreparar').onsubmit=e=>{e.preventDefault();const form=e.target;if(!confirm('Fechar esta escala? As fichas serão criadas e a escala não poderá mais ser alterada nesta etapa.'))return;return prepAction(async a=>{const fd=new FormData(form);const b={grupo_origem_id:fd.get('grupo_origem_id'),etapa:fd.get('etapa').trim(),dancas:[1,2,3].map(i=>fd.get('danca'+i)),avaliadores:Object.fromEntries(Object.keys(nomes).map(q=>[q,fd.getAll('av-'+q)]))};const r=await api('preparacao/apresentacoes','POST',b);if(a!==authSeq)return;estadoPrep(`Escala fechada. ${r.esperado.length} fichas previstas.`);await lista();});};

function mostrarEstadoChave(fp,limpar=false,obrigatoria=false){$('chaveIndividualPainel').hidden=limpar||perfil!=='avaliador';$('chavePublicaIndividual').hidden=true;$('chavePublicaIndividual').value='';$('estadoChaveIndividual').textContent=estadoChaveAtual==='revogada'?'Chave revogada. Novos envios bloqueados. Procure a coordenação e prepare chave em outro perfil de navegador. Fingerprint anterior: '+chaveAnterior:fp?'Chave individual vinculada: '+fp:obrigatoria?'Evento exige assinatura individual. Vincule sua chave.':'Conta de demonstração sem chave individual vinculada.';}
$('gerarChaveIndividual').onclick=async()=>{const a=authSeq,scope=localScope,btn=$('gerarChaveIndividual');if(busy||loading||perfil!=='avaliador')return;btn.disabled=true;try{if(!scope)throw Error('Identidade local indisponível. Use HTTPS e navegador compatível.');const p=await obterOuCriarPar(scope);if(a!==authSeq)return;if(estadoChaveAtual==='revogada'&&p.fingerprint===chaveAnterior)throw Error('Esta é a chave revogada. Use outro aparelho ou perfil de navegador vazio, sem excluir os dados antigos.');const out=$('chavePublicaIndividual');out.value='SPKI: '+p.spki+'\nFingerprint: '+p.fingerprint;out.hidden=false;$('estadoChaveIndividual').textContent='Apresente esta chave pública e o fingerprint à coordenação para conferência presencial. A chave privada permanece neste navegador. Não limpe os dados deste aparelho.';}catch(e){if(a===authSeq)$('estadoChaveIndividual').textContent=e.message;}finally{btn.disabled=false;}};

$('exportarProvaIndividual').onclick=()=>{if(!provaExportavel||$('comprovante').hidden||!confirm('O arquivo contém dados da avaliação e deve ser guardado em local autorizado. Exportar?'))return;const url=URL.createObjectURL(new Blob([JSON.stringify(provaExportavel)],{type:'application/json'}));const link=el('a');link.href=url;link.download='w9-prova-individual.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};

$('prepararOffline').onclick=async()=>{if(busy||loading||perfil!=='avaliador'||!localKey)return;const a=authSeq;busy=true;$('prepararOffline').disabled=true;try{const r=await fichasOffline.preparar(idsOffline,id=>api('planilhas/'+encodeURIComponent(id)));if(a===authSeq&&!r.cancelada)$('estadoOffline').textContent=`${r.carregadas} fichas preparadas em memória; ${r.falhas} indisponíveis. Mantenha a página aberta (cópias em memória válidas por até 1 hora). Envio definitivo exige rede.`;}finally{busy=false;$('prepararOffline').disabled=false;}};

// Modo de contingência: nunca usa token nem efetua chamadas autenticadas.
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{});
$('formPacote').onsubmit=async e=>{e.preventDefault();if(busy||loading||perfil!=='avaliador'||!materialPacote||modoPacote)return;const a=authSeq;const frase=new FormData(e.target).get('frase');e.target.reset();busy=true;const b=e.target.querySelector('button');b.disabled=true;try{if(!navigator.serviceWorker?.controller)throw Error('Abra novamente a página online após preparar o aplicativo offline.');const anterior=await lerRegistro(ENDERECO);const legado=localStorage.getItem(ENDERECO);if((anterior.raw!==null||legado!==null)&&!confirm('Substituir o pacote local anterior? Os rascunhos cifrados são preservados.'))return;const fichas=[];if(!idsOffline.length||idsOffline.length>200)throw Error('Seleção de fichas vazia ou superior a 200.');for(const id of idsOffline){const f=await api('planilhas/'+encodeURIComponent(id));if(f.planilha?.status!=='enviada')fichas.push(f);}if(a!==authSeq)throw Error('Sessão alterada');const raw=await selarPacote({scope:localScope,key:materialPacote,nome:nomePacote,fichas},frase);if(a!==authSeq)throw Error('Sessão alterada');await trocarLocal(ENDERECO,anterior.revisao,raw);if(localStorage.getItem(ENDERECO)===legado)localStorage.removeItem(ENDERECO);$('estadoOffline').textContent=`${fichas.length} fichas cifradas. Validade máxima 8 horas. Feche a página somente após guardar os rascunhos.`;}catch(err){msg(err.message);}finally{busy=false;b.disabled=false;}};
$('formOffline').onsubmit=async e=>{e.preventDefault();if(busy||loading||token)return;const a=++authSeq;busy=true;const b=e.target.querySelector('button');b.disabled=true;try{const frase=new FormData(e.target).get('frase');e.target.reset();const registro=await migrarLocal(ENDERECO,raw=>abrirPacote(raw,frase));const p=await abrirPacote(registro.raw,frase);const key=await chaveLocal(p.key);if(a!==authSeq)return;modoPacote=p;perfil='avaliador';localKey=key;localScope=p.scope;materialPacote=null;nomePacote=null;fichasOffline.limpar();idsOffline=[];$('usuario').textContent=p.nome+' · trabalho local NÃO autenticado no servidor';$('login').hidden=true;mostrarSessao(true);$('apuracao').hidden=true;$('preparacao').hidden=true;$('menu')?.remove();$('inicioCoordenacao').hidden=true;$('formPacote').hidden=true;$('formVerificar').hidden=true;$('prepararOffline').hidden=true;mostrarEstadoChave(null,true);$('lista').replaceChildren();for(const f of p.fichas){const h=f.cabecalho;const btn=juntar(el('button'),parte('quesito',nomes[h.quesito]),parte('danca',h.danca),parte('grupo',h.grupo));btn.dataset.ficha=h.id;btn.onclick=()=>{if(leave())open(h.id).catch(err=>msg(err.message));};$('lista').append(btn);}$('estadoOffline').textContent='Modo local: rascunhos não enviados. Saia e entre online para revisar e confirmar.';msg('');}catch(err){msg(err.message);}finally{busy=false;b.disabled=false;}};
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

// Ficha confirmada e não entregue fica à vista, e só sai no toque.
function mostrarPendencia(){
 const logado=perfil==='avaliador'&&token&&!modoPacote;
 const vao=logado?[...fila.keys()]:[],ver=logado?[...conferir].filter(id=>!fila.has(id)):[];
 const falha=!!logado&&semVerificar;
 $('pendencia').hidden=!vao.length&&!ver.length&&!falha;
 $('verificarPendencias').hidden=!falha;
 $('enviarAgora').hidden=!vao.length;
 if($('pendencia').hidden){$('pendenciaTexto').textContent='';return;}
 const comNomes=ids=>{const n=ids.map(id=>fichasLista.find(r=>r.id===id)).filter(Boolean).map(r=>r.danca+' · '+r.grupo);return n.length?': '+n.join('; '):'';};
 const partes=[];
 if(falha)partes.push('Não foi possível verificar as fichas guardadas neste aparelho. Não encerre a avaliação antes de conferir.');
 // O que a lista do servidor já dá como enviado não é anunciado como não recebido; o toque busca o recibo que falta.
 const consta=vao.filter(id=>fichasLista.some(r=>r.id===id&&r.status==='enviada')),sem=vao.filter(id=>!consta.includes(id));
 if(sem.length)partes.push((sem.length===1?'1 ficha confirmada SEM recebimento do servidor':sem.length+' fichas confirmadas SEM recebimento do servidor')+comNomes(sem)+'.');
 if(consta.length)partes.push((consta.length===1?'1 ficha já consta como enviada':consta.length+' fichas já constam como enviadas')+comNomes(consta)+'. Toque em Enviar agora para confirmar o recebimento.');
 if(ver.length)partes.push('Abra e confira '+(ver.length===1?'1 ficha':ver.length+' fichas')+' sem envio confirmado'+comNomes(ver)+'.');
 const texto=partes.join(' ');
 if($('pendenciaTexto').textContent!==texto)$('pendenciaTexto').textContent=texto;
}
$('verificarPendencias').onclick=()=>{retomarFila().catch(()=>{});};
$('enviarAgora').onclick=async()=>{
 if(entradaVencida){msg('A entrada venceu. Toque em Sair, entre de novo e toque em Enviar agora.');return;}
 const botao=$('enviarAgora');botao.disabled=true;
 try{
  await autoSave;
  if(busy||loading||reenviando){msg('Aguarde um instante e toque em Enviar agora de novo.');return;}
  msg('Enviando…');
  await reenviarFila(true);
 }catch(e){msg(e.message);}
 finally{botao.disabled=false;}
};

// A lista acompanha o tablado, cancelamentos e conferências pendentes são resolvidos e a memória das fichas é renovada.
const CICLO_MS=20000;
async function acompanhar(){
 if(perfil!=='avaliador'||!token||modoPacote||busy||loading)return;
 await reenviarFila();
 if(busy||loading)return;
 // Sem rede a lista falha, e o aviso continua sendo conferido.
 await retomarFila().catch(()=>{});
 await lista().catch(()=>{});
 if(Date.now()-preparadoEm>50*60000||idsOffline.some(id=>!preparadas.has(id)))await prepararSozinho().catch(()=>{});
}
setInterval(()=>{acompanhar().catch(()=>{});},CICLO_MS);
window.addEventListener('online',()=>{acompanhar().catch(()=>{});});
retomarCoordenacao().catch(e=>msg(e.message));
