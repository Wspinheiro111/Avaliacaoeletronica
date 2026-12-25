// Valorização harmônica: o que o painel oficial permite conforme os descontos da mesma ficha.
// Regra pura, sem DOM: a tela usa para avisar e o servidor para recusar. Não calcula nem altera nota.
//
// Fonte: Painel Técnico 2026 de Harmonia de Conjunto (MTG/RS), "Possibilidades do ganho de nota". São dois ganhos, de 0,005 a 0,015 cada:
// 1. formações propostas: "este ganho não existirá na hipótese de haver algum evento de má disposição ou má formação do grupo de
//    danças na sala";
// 2. desenvolvimento e expectativa harmônica: "este ganho não haverá, na hipótese de algum erro individual ou de par nas referidas figuras".
// A ficha tem um campo só para os dois. Com desconto de má disposição sobra o segundo ganho: o limite cai de 0,030 para 0,015.
// No erro individual ou de par a ficha não diz em que figura foi: é só aviso, e quem avalia decide.
const SEM_FORMACOES=.015;
const MA_DISPOSICAO=/^ma (?:disposicao|formacao)\b/,ERRO_INDIVIDUAL_OU_DE_PAR=/^erro (?:individual|de par(?:es)?)\b/;
const norm=s=>typeof s==='string'?s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim():'';
const mil=v=>v.toFixed(3).replace('.',',');
// Primeiro item da ficha com esse nome que recebeu desconto.
const descontado=(ficha,itens,nome)=>ficha.find((c,i)=>nome.test(norm(c?.item))&&itens[i]?.estado==='desconto');

export function limiteValorizacao(ficha,itens){
 const item=descontado(ficha,itens,MA_DISPOSICAO);
 return item?{maximo:SEM_FORMACOES,motivo:`Com desconto em “${item.item}”, a valorização vai só até ${mil(SEM_FORMACOES)}: não existe o ganho por formações propostas (Painel Técnico 2026 de Harmonia).`}:null;
}
// Textos para quem avalia e para quem revisa. Vazio quando não há valorização ou nada a conferir.
export function avisosValorizacao(ficha,{itens,valorizacao}){
 if(!(valorizacao>0))return [];
 const avisos=[];
 const limite=limiteValorizacao(ficha,itens);
 if(limite)avisos.push(limite.motivo);
 if(descontado(ficha,itens,ERRO_INDIVIDUAL_OU_DE_PAR))avisos.push('Há desconto por erro individual ou de par: se foi nas figuras valorizadas, não existe o ganho por desenvolvimento e expectativa harmônica (Painel Técnico 2026 de Harmonia).');
 return avisos;
}
