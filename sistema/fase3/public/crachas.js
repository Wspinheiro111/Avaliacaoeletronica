// Crachás do grupo para imprimir (etapa 3D). Um por pessoa da lista vigente, com número e QR do código "W9-CRACHA:0000".
// O QR vem do servidor como matriz de módulos e é desenhado em canvas (sem imagem externa, sem HTML montado).
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, ROTULO_CATEGORIA } from './fase3.js';

const MODALIDADE = { dancas_tradicionais: 'Danças tradicionais', entrada_saida: 'Entrada e saída', dancas_salao: 'Danças de salão' };
const inscricao = new URLSearchParams(location.search).get('inscricao');
$('#sair').addEventListener('click', sair);
$('#imprimir').addEventListener('click', () => window.print());
exigirLogin(['coordenador', 'entidade'], s => { $('#usuario').textContent = s.nome; carregar(); });

function qr(matriz, px = 4) {
  const n = matriz.length, borda = 4, lado = (n + borda * 2) * px;
  const c = h('canvas', { width: lado, height: lado, class: 'qr', 'data-modulos': n });
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, lado, lado); g.fillStyle = '#000';
  matriz.forEach((linha, i) => linha.forEach((v, j) => { if (v) g.fillRect((j + borda) * px, (i + borda) * px, px, px); }));
  return c;
}

async function carregar() {
  if (!inscricao) return mostrarErro($('#conteudo'), new Error('Abra pela tela da inscrição ou da portaria (falta o grupo).'));
  try {
    const d = await api('fase3/portaria/' + encodeURIComponent(inscricao) + '/crachas');
    if (!sessao()) return;
    $('#conexao').textContent = '● sincronizado';
    const grupo = d.entidade + ' · ' + (MODALIDADE[d.modalidade] ?? d.modalidade) + ' · ' + (ROTULO_CATEGORIA[d.categoria] ?? d.categoria);
    limpar($('#conteudo'),
      h('div', { class: 'card nao-imprimir' }, h('b', {}, grupo), h('div', { class: 'muted' }, d.crachas.length ? d.crachas.length + ' crachá(s). Quem sair numa substituição tem o crachá cancelado na portaria.' : 'A organização ainda não emitiu os crachás deste grupo.')),
      h('div', { class: 'crachas', id: 'crachas' }, d.crachas.map(c => h('div', { class: 'cracha', 'data-cracha': c.numero },
        h('div', { class: 'cracha-evento' }, d.evento ?? ''),
        h('div', { class: 'cracha-num' }, String(c.numero).padStart(4, '0')),
        h('div', { class: 'cracha-nome' }, c.nome),
        h('div', { class: 'cracha-funcao' }, c.funcaoNome + ' · ' + d.entidade),
        qr(c.qr),
        h('div', { class: 'cracha-codigo' }, c.codigo)))));
  } catch (e) { if (!e.descartada && e.status !== 401) mostrarErro($('#conteudo'), e); }
}
