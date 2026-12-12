// Ata da ordem de apresentação (tela 19, "Ata em PDF"): página para imprimir ou salvar em PDF pelo navegador.
// Traz o evento, as regras, os presentes, cada passo da cerimônia (sorteio n, candidatos, índice, desfazer, troca),
// a ordem final com horários, a semente (revelada só depois de publicar) e o resumo SHA-256 da ordem publicada.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, dataHora, ROTULO_CATEGORIA } from './fase3.js';

$('#sair').addEventListener('click', sair);
$('#imprimir').addEventListener('click', () => window.print());
exigirLogin(['coordenador'], async s => {
  $('#usuario').textContent = 'Organização · ' + s.nome;
  try { desenhar(await api('fase3/ordens/' + encodeURIComponent(new URLSearchParams(location.search).get('id') ?? ''))); }
  catch (e) { if (!e.descartada) mostrarErro($('#conteudo'), e); }
});

const ACAO = { abrir: 'Abertura', ajustar: 'Ajuste de regras, horários ou presentes', sortear: 'Sorteio', desfazer: 'Desfeito', trocar: 'Troca pela coordenação', reiniciar: 'Reinício', importar: 'Ordem do MTG importada', publicar: 'Publicação' };

function desenhar(o) {
  const nome = id => o.participantes.find(p => p.inscricao_id === id)?.entidade ?? id;
  const ent = id => o.participantes.find(p => p.entidade_id === id)?.entidade ?? id;
  const e = o.evento;
  const linha = (k, v) => h('div', {}, h('span', {}, k), h('b', {}, v));
  const passo = r => {
    const d = r.detalhe;
    const txt = r.acao === 'sortear' ? (d.origem === 'sorteio' ? 'nº ' + d.posicao + ': ' + nome(d.inscricao_id) + ' (sorteio ' + d.n + ', índice ' + d.indice + ' de ' + d.candidatos.length + ' candidatos' + (d.regra !== '—' ? '; ' + d.regra : '') + ')' : 'nº ' + d.posicao + ': ' + nome(d.inscricao_id) + ' (' + d.regra + ')')
      : r.acao === 'desfazer' ? 'nº ' + d.posicao + ' (' + nome(d.inscricao_id) + ') desfeito. Motivo: ' + d.motivo
      : r.acao === 'trocar' ? 'nº ' + d.a + ' ↔ nº ' + d.b + '. Motivo: ' + d.motivo
      : r.acao === 'reiniciar' ? 'Motivo: ' + d.motivo + (d.sementeAnterior ? '. Semente anterior revelada: ' + d.sementeAnterior : '') + (d.compromisso ? '. Novo compromisso: ' + d.compromisso : '')
      : r.acao === 'abrir' ? (d.modo === 'sorteio' ? 'Sorteio pelo sistema. Compromisso da semente: ' + d.compromisso : 'Ordem feita pelo MTG') + '. ' + d.participantes.length + ' inscrições aprovadas.'
      : r.acao === 'importar' ? 'Texto importado (SHA-256 ' + d.sha256Texto.slice(0, 16) + '…), ' + d.ordem.length + ' grupos'
      : r.acao === 'publicar' ? 'Resumo SHA-256 da ordem publicada: ' + d.hash
      : r.acao === 'ajustar' ? 'Início ' + d.inicio + ', ' + d.tempoMin + ' + ' + d.trocaMin + ' min, ' + d.presentes.length + ' presentes' : JSON.stringify(d);
    return h('tr', {}, h('td', {}, dataHora(r.em)), h('td', {}, ACAO[r.acao] ?? r.acao), h('td', {}, txt), h('td', {}, r.usuario));
  };
  limpar($('#conteudo'), h('div', { class: 'card', id: 'ata' },
    h('h2', {}, 'Ata da ordem de apresentação' + (o.situacao === 'aberta' ? ' (PARCIAL, ordem ainda aberta)' : '')),
    h('div', { class: 'resumo' },
      linha('Evento', e.nome + ' · ' + e.promotora), linha('Local', e.cidade + ' · ' + e.regiao + ' · ' + e.estado),
      linha('Modalidade e categoria', o.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[o.categoria] ?? o.categoria)),
      linha('Definição da ordem', o.modo === 'sorteio' ? 'sorteio pelo sistema (HMAC-SHA256 da semente)' : 'ordem oficial do MTG, importada'),
      o.modo === 'sorteio' ? linha('Compromisso da semente (SHA-256)', o.compromisso) : null,
      o.modo === 'sorteio' ? linha('Semente', o.semente ?? 'revelada na publicação') : null,
      linha('Início, tempo e troca', o.inicio + ' · ' + o.tempoMin + ' min + ' + o.trocaMin + ' min'),
      linha('Grupos da mesma região em sequência', o.regras.mesmaRegiaoEmSequencia ? 'permitido' : 'evitado'),
      linha('Grupos fixos', o.regras.fixos.map(f => nome(f.inscricao_id) + (f.onde === 'inicio' ? ' (início)' : ' (fim)')).join(', ') || 'nenhum'),
      linha('Pedidos de horário', o.regras.pedidos.map(p => nome(p.inscricao_id) + (p.tipo === 'ate' ? ' até ' : ' não antes das ') + p.horario + ' (' + p.motivo + ')').join('; ') || 'nenhum'),
      linha('Representantes presentes', o.presentes.length + ' de ' + new Set(o.participantes.map(p => p.entidade_id)).size + (o.presentes.length ? ': ' + o.presentes.map(ent).join(', ') : '')),
      o.publicado_em ? linha('Publicada em', dataHora(o.publicado_em)) : null,
      o.hash_publicado ? linha('Resumo SHA-256 da ordem publicada', o.hash_publicado) : null),
    h('h3', {}, 'Ordem'),
    h('table', { id: 'ata-ordem' }, h('tr', {}, ['Pos.', 'Entidade', 'Cidade', 'Região', 'Horário previsto', 'Regra aplicada'].map(t => h('th', {}, t))),
      o.posicoes.map(p => h('tr', {}, h('td', { class: 'num' }, String(p.posicao)), h('td', {}, p.entidade), h('td', {}, p.cidade), h('td', {}, p.regiao), h('td', { class: 'num' }, p.horario.data.split('-').reverse().join('/') + ' ' + p.horario.hhmm), h('td', {}, p.regra)))),
    h('h3', {}, 'Registro da cerimônia'),
    h('table', { id: 'ata-registro' }, h('tr', {}, ['Quando', 'Ação', 'Detalhe', 'Quem'].map(t => h('th', {}, t))), o.registro.map(passo)),
    h('div', { class: 'muted' }, 'Conferência: com a semente revelada, o n-ésimo sorteio escolhe o índice HMAC-SHA256(semente, "' + o.id + '|n") módulo o nº de candidatos, com os candidatos em ordem crescente de identificador. Assinaturas:'),
    h('div', { class: 'assinaturas' }, h('div', {}, 'Coordenação'), h('div', {}, 'Representante'), h('div', {}, 'Representante'))));
}
