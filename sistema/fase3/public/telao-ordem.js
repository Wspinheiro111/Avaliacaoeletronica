// Telão da cerimônia de sorteio (tela 19, "transmitido no telão"): perfil telão (ou a organização).
// Mostra as posições já definidas de cada ordem; da semente, só o compromisso até a publicação.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, repetir, ROTULO_CATEGORIA, textoTentativas } from './fase3.js';

let ocupado = false;
$('#sair').addEventListener('click', sair);
exigirLogin(['telao', 'coordenador'], () => { atualizar(); repetir(atualizar, 3000); });

async function atualizar() {
  if (ocupado) return; ocupado = true;
  try {
    const ordens = await api('fase3/telao/ordens');
    $('#conexao').textContent = '● ao vivo';
    limpar($('#conteudo'), ordens.length ? ordens.map(o => h('div', { class: 'card', 'data-ordem': o.id },
      h('h2', {}, o.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[o.categoria] ?? o.categoria) + ' · ' + (o.situacao === 'publicada' ? 'ordem publicada' : o.modo === 'sorteio' ? 'sorteando (' + o.posicoes.length + ' de ' + o.total + ')' : 'aguardando a ordem do MTG')),
      o.compromissoCurto ? h('div', { class: 'muted' }, 'Compromisso da semente: ' + o.compromissoCurto) : null,
      o.tentativas.reinicios || o.tentativas.desfeitos ? h('div', { class: 'muted', 'data-tentativas': '' }, textoTentativas(o.tentativas)) : null,
      h('div', { class: 'telao-lista' }, o.posicoes.map(p => h('div', { class: 'telao-pos' }, h('b', {}, String(p.posicao)), h('span', {}, p.entidade), h('small', {}, p.cidade + ' · ' + p.regiao + ' · ' + p.horario)))))) : h('div', { class: 'aviso' }, 'Nenhum sorteio aberto.'));
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
  finally { ocupado = false; }
}
