// D3 — conferência integral da ficha a reconfirmar. Parte pura (sem DOM) para poder ser testada nos sete quesitos.
// Usa o mesmo formato do comprovante da fase 1 (linhasComprovante). Só é "ok" se TODAS as linhas e o parecer foram montados:
// qualquer exceção ou formato inesperado vira ok:false, e a tela não deixa conferir nem assinar.
export function prepararConferencia(layout, snapshot) {
  try {
    if (!layout || typeof layout.linhasComprovante !== 'function') throw new Error('formato da ficha indisponível');
    const v = layout.linhasComprovante(snapshot);
    if (!v || !Array.isArray(v.rows) || v.rows.length === 0 || typeof v.parecer !== 'string') throw new Error('ficha sem linhas para conferir');
    for (const l of v.rows) if (!Array.isArray(l) || l.length !== 4 || l.some(c => typeof c !== 'string')) throw new Error('linha da ficha inválida');
    return { ok: true, rows: v.rows, parecer: v.parecer, erro: null };
  } catch (e) { return { ok: false, rows: [], parecer: '', erro: e?.message || 'ficha ilegível' }; }
}
