// Setas de movimento da classificação ao vivo (P3-F2-16). Módulo puro: o relógio entra por parâmetro,
// então o comportamento pode ser testado com tempo controlado, sem navegador.
// Regra: a seta aparece quando a posição muda entre dois rankings e vale por VALIDADE_MS.
// Fronteira: visível enquanto (agora - instante) < VALIDADE_MS; aos 60 000 ms exatos já expirou.
export const VALIDADE_MS = 60000;

export function criarMovimentos(validadeMs = VALIDADE_MS) {
  const posicoes = new Map(), setas = new Map();
  return {
    // Recebe o ranking atual (lista de { chave, posicao }) e o instante. Devolve nada; consulte com seta().
    atualizar(linhas, agora) {
      const vistas = new Set();
      for (const { chave, posicao } of linhas) {
        vistas.add(chave);
        const antes = posicoes.get(chave);
        if (antes != null && antes !== posicao) setas.set(chave, { delta: antes - posicao, em: agora });
        posicoes.set(chave, posicao);
      }
      for (const chave of [...posicoes.keys()]) if (!vistas.has(chave)) { posicoes.delete(chave); setas.delete(chave); }
    },
    // Remove as expiradas; devolve true se alguma saiu (a tela precisa redesenhar).
    expirar(agora) {
      let saiu = false;
      for (const [k, s] of setas) if (agora - s.em >= validadeMs) { setas.delete(k); saiu = true; }
      return saiu;
    },
    seta(chave, agora) { const s = setas.get(chave); return s && agora - s.em < validadeMs ? s.delta : null; },
    limpar() { posicoes.clear(); setas.clear(); },
    // Cópia do histórico e restauração: um painel que não pôde ser exibido não deixa rastro nos movimentos (P3-F2-21).
    copiar: () => ({ posicoes: new Map(posicoes), setas: new Map(setas) }),
    restaurar(c) { posicoes.clear(); setas.clear(); for (const [k, v] of c.posicoes) posicoes.set(k, v); for (const [k, v] of c.setas) setas.set(k, v); },
    tamanho: () => ({ posicoes: posicoes.size, setas: setas.size }),
  };
}
