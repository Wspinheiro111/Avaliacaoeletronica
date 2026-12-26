// Ficha rápida do avaliador: o que a tela oferece para preencher com poucos toques. Nada aqui calcula nota nem decide desconto:
// cada toque só preenche os mesmos campos da ficha, e quem confere e calcula continua sendo o servidor (src/avaliacao.js).

// Peso como no papel: 0,05 e 0,005, sem zeros sobrando.
export const textoPeso=p=>String(p).replace('.',',');

// A planilha oficial já traz as opções do item em "( )": "Figuras incorretas - peão ( )1ª ( )2ª" vira os botões "1ª" e "2ª".
export function opcoesDoItem(texto){
 const achadas=[...String(texto).matchAll(/\(\s*\)([^()]*)(?=\(|$)/g)].map(m=>m[1].trim().replace(/[\s.:;,/-]+$/,'').replace(/^(\d+[ªº])\s*fig$/i,'$1 fig.'));
 return [...new Set(achadas.filter(x=>x&&x.length<=40))];
}
// Trechos que valem para qualquer item. Descrevem quem e quando; não dizem quanto descontar.
export const TRECHOS=['um dançarino','um par','mais de um par','todo o grupo','no início','no final'];

// Frases prontas do parecer: ponto de partida, sempre editável. O texto precisa do aval da comissão antes de uso oficial.
const COMUNS=['Descontos descritos nos itens.'];
export const PARECERES={
 correcao:['Dança realizada conforme a descrição, sem descontos.','Erros pontuais, descritos nos itens.','Erros repetidos ao longo da dança, descritos nos itens.','Rever a descrição da dança nos itens apontados.'],
 harmonia:['Grupo em harmonia durante toda a dança, sem descontos.','Desarmonias pontuais, descritas nos itens.','Desarmonia em vários momentos, descrita nos itens.','Trabalhar o alinhamento e a distância entre os pares.'],
 interpretacao:['Interpretação de acordo com o tema da dança.','Boa expressão e entrosamento entre os pares.','Expressão irregular entre os dançarinos.','Trabalhar a interpretação ao longo de toda a dança.'],
 musica:['Execução musical segura, sem descontos.','Erros pontuais, descritos nos itens.','Rever andamento e ritmo.','Rever afinação e entrosamento das vozes.'],
 entrada:['Coreografia bem executada e de acordo com o tema.','Boa ocupação do espaço.','Trabalhar a ocupação do espaço.','Trabalhar a uniformidade do conjunto.'],
 saida:['Coreografia bem executada e de acordo com o tema.','Boa ocupação do espaço.','Trabalhar a ocupação do espaço.','Trabalhar a uniformidade do conjunto.'],
 indumentaria:['Indumentária de acordo com as diretrizes.','Boa harmonia entre os pares.','Rever os pontos descritos na fiscalização.'],
};
export const pareceresDe=q=>PARECERES[q]??COMUNS;

// Um toque põe o trecho; outro toque no mesmo trecho tira. O que a pessoa digitou ou falou fica como está.
export function alternarTrecho(texto,trecho){
 const atual=String(texto??'').trim(),frase=/[.!?]$/.test(trecho)&&/\s/.test(trecho)&&/^\p{Lu}/u.test(trecho);
 if(frase){
  if(atual===trecho)return '';
  if(atual.includes(trecho))return atual.replace(trecho,'').replace(/\s{2,}/g,' ').trim();
  return atual?atual.replace(/([^.!?])$/,'$1.')+' '+trecho:trecho;
 }
 const partes=atual?atual.split(', '):[],i=partes.findIndex(p=>p.toLowerCase()===trecho.toLowerCase());
 if(i>=0)partes.splice(i,1);else partes.push(trecho);
 const novo=partes.join(', ');
 return novo&&novo[0].toUpperCase()+novo.slice(1);
}

// O que falta para enviar, na ordem da ficha. É a mesma lista de exigências do servidor, dita antes e no lugar certo.
export function pendencias(quesito,dados){
 const faltas=[],falta=(indice,campo,texto)=>faltas.push({indice,campo,texto}),vazio=v=>!String(v??'').trim();
 dados.itens.forEach((x,i)=>{
  if('estado' in x){
   if(x.estado==='pendente')falta(i,'.estado','Falta avaliar este item.');
   else if(x.estado==='desconto'&&!x.ocorrencias.length)falta(i,'.estado','Escolha o peso do desconto.');
   else if(x.estado==='desconto'&&('descritivo' in x?vazio(x.descritivo):x.ocorrencias.some(o=>vazio(o.descritivo))))falta(i,'textarea','Escreva o descritivo do desconto.');
  }else if(x.valor===null||Number.isNaN(x.valor))falta(i,'.valor','Falta a nota deste item.');
 });
 if(quesito==='harmonia'&&dados.valorizacao>0&&vazio(dados.justificativaValorizacao))falta(null,'.justBonus','Justifique a valorização.');
 if(quesito==='interpretacao'){
  if(dados.tradicionalidade>0&&vazio(dados.descritivoTradicionalidade))falta(null,'.descTrad','Escreva o descritivo da tradicionalidade.');
  // Nota máxima: o servidor exige a justificativa em cada item.
  if(dados.tradicionalidade===0&&dados.itens.every(x=>x.valor===4))dados.itens.forEach((x,i)=>{if(vazio(x.descritivo))falta(i,'textarea','Nota máxima pede a justificativa deste item.');});
 }
 if(quesito==='indumentaria'){
  if(dados.estadoFiscalizacao==='pendente')falta(null,'#fiscalizacao .estado','Falta avaliar a fiscalização de pilcha.');
  else if(dados.estadoFiscalizacao==='desconto'&&!dados.fiscalizacao.length)falta(null,'#fiscalizacao .estado','Adicione a ocorrência da fiscalização.');
  else if(dados.fiscalizacao.some(o=>o.valor===null))falta(null,'#fiscalizacao .peso','Informe o desconto de cada ocorrência da fiscalização: de 0,001 a 2,000, com até três casas decimais.');
  else if(dados.fiscalizacao.some(o=>vazio(o.participante)))falta(null,'#fiscalizacao .participante','Diga quem é o participante da ocorrência.');
  else if(dados.fiscalizacao.some(o=>vazio(o.descritivo)))falta(null,'#fiscalizacao .descritivo','Escreva o descritivo da ocorrência da fiscalização.');
 }
 if(vazio(dados.parecer))falta(null,'#parecer','Falta o parecer.');
 return faltas;
}

// Lista de fichas pela situação do tablado. Sem essa informação (ou sem a fase 2) a lista fica na ordem do servidor, sem títulos.
export function organizarLista(fichas,agora){
 if(!agora)return [{tipo:'todas',titulo:'',fichas}];
 const onde=new Map(),ordem=new Map();let n=0;
 for(const a of agora.apresentacoes)for(const id of a.fichas){onde.set(id,a);ordem.set(id,n++);}
 const enviada=f=>f.status==='enviada',situacao=f=>onde.get(f.id)?.situacao;
 const secoes=[
  {tipo:'dancando',titulo:'Dançando agora',fichas:fichas.filter(f=>!enviada(f)&&situacao(f)==='dancando')},
  {tipo:'atrasada',titulo:'Já dançou e falta enviar',fichas:fichas.filter(f=>!enviada(f)&&situacao(f)==='encerrada')},
  {tipo:'aguardando',titulo:'Ainda não dançou',fichas:fichas.filter(f=>!enviada(f)&&!['dancando','encerrada'].includes(situacao(f)))},
  {tipo:'enviada',titulo:'Enviadas',fichas:fichas.filter(enviada)},
 ];
 for(const s of secoes)s.fichas.sort((a,b)=>(ordem.get(a.id)??Infinity)-(ordem.get(b.id)??Infinity)||0);
 return secoes.filter(s=>s.fichas.length);
}
// A próxima do mesmo grupo; se o grupo acabou, a primeira que falta, começando por quem está dançando.
export function proximaFicha(secoes,atual,pular=()=>false){
 const todas=secoes.flatMap(s=>s.fichas),aberta=todas.find(f=>f.id===atual);
 const faltam=todas.filter(f=>f.status!=='enviada'&&f.id!==atual&&!pular(f.id));
 return faltam.find(f=>f.grupo===aberta?.grupo)??faltam[0]??null;
}

// Ditado pelo próprio navegador, quando ele oferece. O áudio é transformado em texto pelo serviço do navegador e precisa de internet;
// o sistema recebe só o texto, que fica no campo para a pessoa conferir.
export function criarDitado(janela=globalThis){
 const Reconhecedor=janela.SpeechRecognition??janela.webkitSpeechRecognition;
 if(!Reconhecedor)return null;
 let ativo=null;
 return {parar(){ativo?.stop();},ouvindo:()=>!!ativo,ouvir(receber,{aoFim=()=>{},aoErro=()=>{}}={}){
  if(ativo){ativo.stop();return false;}
  const r=new Reconhecedor();ativo=r;r.lang='pt-BR';r.interimResults=false;r.maxAlternatives=1;
  r.onresult=e=>{const t=[...e.results].slice(e.resultIndex).map(x=>x[0].transcript).join(' ').trim();if(t)receber(t);};
  r.onerror=e=>aoErro(e.error);r.onend=()=>{ativo=null;aoFim();};
  try{r.start();}catch(e){ativo=null;aoErro(e.message);aoFim();return false;}
  return true;
 }};
}
