// Limite de tempo por apresentação (Regulamento ENART 2026, art. 25): 20 minutos contados da liberação do microfone;
// 25 quando for sorteada Pau de Fitas, Meia Canha, Roseira, Anu ou Valsa da Mão Trocada (parágrafo único).
// A lista é a mesma de src/dancas.js (demonstração da raiz); test/tempo.test.js confere que as duas não divergem.
// As danças vêm do manifesto fechado da fase 1, que é imutável: nada aqui altera o manifesto.
export const DANCAS_TEMPO_ESPECIAL = Object.freeze(['Pau de Fitas', 'Meia Canha', 'Roseira', 'Anu', 'Valsa da Mão Trocada']);
export const TEMPO_ESPECIAL_PADRAO = 25;

// "Pau-de-Fitas", "pau de fitas " e "ANÚ" são a mesma dança: ignora acento, caixa, hífen e espaço repetido.
const chave = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ESPECIAIS = new Set(DANCAS_TEMPO_ESPECIAL.map(chave));

// Configuração gravada antes deste campo não o tem: vale o regulamento, sem nunca ficar abaixo do tempo comum do evento.
export const tempoEspecialMinutos = regras => regras.tempoEspecialMinutos ?? Math.max(TEMPO_ESPECIAL_PADRAO, regras.tempoMinutos);

// Limite que vale para a apresentação e as danças que o elevaram (vazio = tempo comum). Sem configuração: null.
export function limiteDaApresentacao(config, dancas) {
  if (!config) return { minutos: null, dancasEspeciais: [] };
  const dancasEspeciais = dancas.map(d => d.nome).filter(n => ESPECIAIS.has(chave(n)));
  return { minutos: dancasEspeciais.length ? tempoEspecialMinutos(config.regras) : config.regras.tempoMinutos, dancasEspeciais };
}
