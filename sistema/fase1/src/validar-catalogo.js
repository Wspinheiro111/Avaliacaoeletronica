// Evita reintroduzir o rodapé comprovadamente extraído como critério.
// Não infere pesos ausentes, não modifica versões já gravadas.
export function rejeitarRodapeCorrecao(itens,nome){
 if(Array.isArray(itens)&&itens.some(x=>typeof x?.item==='string'&&x.item.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()==='quantidade de itens'))throw Error(`Catálogo contém rodapé de Correção em ${nome}; execute o saneamento documental antes de criar nova versão`);
}
