// Banco das danças do concurso ENART (Regulamento 2026, art. 24). Tipo (fila/roda/pares) a confirmar no Livro de Danças.
export const BLOCOS = {
  1: ['Anu', 'Cana Verde', 'Chote de Sete Voltas', 'Chote de "Quatro Passi"', 'Pau de Fitas', 'Sarrabalho', 'Tirana do Ombro'],
  2: ['Balaio', 'Chimarrita', 'Caranguejo', 'Rilo', 'Quero Mana', 'Tatu (Castanholas)', 'Valsa da Mão Trocada'],
  3: ['Chico Sapateado', 'Chimarrita Balão', 'Chote Carreirinho', 'Meia Canha', 'Maçanico', 'Tirana do Lenço', 'Vanerão Sapateado'],
  4: ['Chote de Duas Damas', 'Roseira', 'Rancheira de Carreirinha', 'Chote Inglês', 'Pezinho', 'Havaneira Marcada', 'Tatu de Volta no Meio'],
};

// Art. 24 §8º: 2025 sem bloco 3, 2026 sem bloco 2, 2027 sem bloco 1, 2028 sem bloco 4, e assim sucessivamente.
const CICLO = [3, 2, 1, 4]; // bloco que não vai a sorteio em 2025, 2026, 2027, 2028
export const blocoExcluido = (ano) => CICLO[(((ano - 2025) % 4) + 4) % 4];

export const dancasDoAno = (ano) => {
  const fora = blocoExcluido(ano);
  return Object.entries(BLOCOS).filter(([b]) => Number(b) !== fora)
    .flatMap(([b, nomes]) => nomes.map((nome) => ({ nome, bloco: Number(b), limiteMin: LIMITE_25.has(nome) ? 25 : 20 })));
};

// Danças com 25 minutos de apresentação (NI do ENART); as demais têm 20.
const LIMITE_25 = new Set(['Pau de Fitas', 'Meia Canha', 'Roseira', 'Anu', 'Valsa da Mão Trocada']);
