// Caixa de diálogo das telas. Fica fora de #conteudo, que é redesenhado a cada painel recebido: assim o que a
// pessoa está digitando não se perde. Só existe uma por vez e ela some quando a sessão termina.
import { h, limpar } from './comum.js';

let aberta = null;
export function fecharDialogo() { aberta?.remove(); aberta = null; }
document.addEventListener('w9-sessao-perdida', fecharDialogo);

// Sem campos o foco começa em "Voltar": um segundo toque ou Enter por engano não confirma.
// corpo: nós ou textos. campos: { nome, rotulo, tipo: 'texto' (padrão) ou atributos de <input>, obrigatorio }.
// enviar(valores) é assíncrona; se falhar, a mensagem aparece na própria caixa e nada do que foi digitado é perdido.
export function abrirDialogo({ titulo, corpo = [], campos = [], confirmar, perigo = false, enviar }) {
  fecharDialogo();
  const erro = h('div', { class: 'erro oculto', role: 'alert' });
  const ok = h('button', { type: 'submit', id: 'dialogo-confirmar', class: perigo ? 'alerta' : null }, confirmar);
  const form = h('form', { onsubmit: async ev => {
    ev.preventDefault();
    if (ok.disabled) return; // um envio por vez
    const valores = Object.fromEntries(new FormData(form));
    ok.disabled = true; erro.classList.add('oculto');
    try { await enviar(valores); if (aberta === caixa) fecharDialogo(); }
    catch (e) { if (e?.descartada) return; limpar(erro, e.message || String(e)); erro.classList.remove('oculto'); ok.disabled = false; }
  } },
    h('h2', { id: 'dialogo-titulo' }, titulo), ...corpo,
    campos.map(c => h('label', {}, c.rotulo, c.atributos ? h('input', { name: c.nome, required: !!c.obrigatorio, ...c.atributos }) : h('textarea', { name: c.nome, maxlength: 1000, required: !!c.obrigatorio }))),
    erro, h('div', { class: 'linha' }, ok, h('button', { type: 'button', class: 'sec', id: 'dialogo-voltar', autofocus: !campos.length, onclick: fecharDialogo }, 'Voltar')));
  const caixa = h('dialog', { id: 'dialogo', 'aria-labelledby': 'dialogo-titulo', onclose: () => { if (aberta === caixa) fecharDialogo(); } }, form);
  aberta = caixa;
  document.body.append(caixa);
  caixa.showModal();
  return caixa;
}
