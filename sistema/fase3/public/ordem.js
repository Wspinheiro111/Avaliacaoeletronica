// Tela 19 — ordem de apresentação. Rodeios: cerimônia de sorteio ao vivo (sortear próximo, desfazer o último com motivo,
// regras configuráveis, representantes presentes, ata). ENART: a coordenação cola ou digita a ordem oficial do MTG.
// Publicar trava a ordem e a entidade vê a posição no celular.
import { $, h, limpar, api, exigirLogin, sair, mostrarErro, sessao, dataHora, ROTULO_CATEGORIA } from './fase3.js';

let lista = null, sel = null, det = null, mensagem = null, ocupado = false, geracao = 0, regras = null, presentes = null, tempo = null;

$('#sair').addEventListener('click', sair);
document.addEventListener('w9-sessao-perdida', () => { lista = null; det = null; geracao++; });
exigirLogin(['coordenador'], s => { $('#usuario').textContent = 'Organização · ' + s.nome; carregar(); });

const rotulo = i => i.modalidadeNome + ' · ' + (ROTULO_CATEGORIA[i.categoria] ?? i.categoria);
const chave = i => i.modalidade + '|' + i.categoria;

async function carregar() {
  const minha = ++geracao;
  try {
    const l = await api('fase3/ordens');
    if (minha !== geracao) return;
    lista = l;
    const item = lista.itens.find(i => chave(i) === sel) ?? lista.itens.find(i => i.ordem) ?? lista.itens[0] ?? null;
    sel = item ? chave(item) : null;
    det = item?.ordem ? await api('fase3/ordens/' + item.ordem.id) : null;
    if (minha !== geracao) return;
    regras = det ? structuredClone(det.regras) : null; presentes = det ? [...det.presentes] : null;
    tempo = det ? { inicio: det.inicio, tempoMin: det.tempoMin, trocaMin: det.trocaMin } : null;
    $('#conexao').textContent = '● sincronizado';
    desenhar();
  } catch (e) { if (!e.descartada && e.status !== 401 && e.status !== 403) mostrarErro($('#conteudo'), e); }
}

async function acao(fn, texto) {
  if (ocupado) return;
  ocupado = true; mensagem = null; desenhar();
  try { await fn(); mensagem = { tipo: 'sucesso', texto }; }
  catch (e) { if (e.descartada) return; mensagem = { tipo: 'erro', texto: e.message }; }
  finally { ocupado = false; }
  await carregar();
}
const corpoVersao = extra => ({ versao: det.versao, ...extra });
const postar = (sub, extra) => api('fase3/ordens/' + det.id + '/' + sub, 'POST', corpoVersao(extra));

function desenhar() {
  if (!lista || !sessao()) return;
  const vivo = det?.modo === 'sorteio' && det.situacao === 'aberta' && det.posicoes.length > 0;
  $('#aovivo').textContent = vivo ? '🔴 ao vivo' : ''; $('#aovivo').style.display = vivo ? '' : 'none';
  const escolha = h('div', { class: 'lista-insc', id: 'modalidades' }, lista.itens.map(i => h('button', { type: 'button', class: chave(i) === sel ? 'sel' : '', 'data-chave': chave(i),
    onclick: () => { sel = chave(i); carregar(); } }, rotulo(i) + ' · ' + i.aprovadas + ' aprovado' + (i.aprovadas === 1 ? '' : 's') + (i.ordem ? (i.ordem.situacao === 'publicada' ? ' · publicada' : ' · ' + i.ordem.colocadas + '/' + i.ordem.total) : ''))));
  const msg = mensagem ? h('div', { class: mensagem.tipo, id: 'mensagem' }, mensagem.texto) : null; mensagem = null;
  const item = lista.itens.find(i => chave(i) === sel);
  const corpo = !item ? h('div', { class: 'aviso' }, 'Nenhuma modalidade aberta: configure as inscrições primeiro.') : !det ? abrirForm(item) : telaOrdem();
  limpar($('#conteudo'), h('div', { class: 'card' }, h('h2', {}, 'Modalidade e categoria'), escolha,
    lista.prazoSorteio ? h('div', { class: 'muted' }, 'Prazo do sorteio: ' + dataHora(lista.prazoSorteio)) : null), msg, corpo);
}

// ---------------------------------------------------------------- abrir a ordem
function abrirForm(item) {
  if (!item.aprovadas) return h('div', { class: 'aviso', id: 'sem-aprovadas' }, 'Só inscrição aprovada entra na ordem. Nenhuma aprovada em ' + rotulo(item) + ' ainda.');
  const modo = h('select', { id: 'modo' }, h('option', { value: 'sorteio' }, 'Sorteio pelo sistema (rodeio)'), h('option', { value: 'importada' }, 'Ordem oficial do MTG (ENART)'));
  const inicio = h('input', { id: 'inicio', type: 'datetime-local' }), fuso = h('input', { id: 'fuso', value: '-03:00', size: 6 });
  const tempoMin = h('input', { id: 'tempo', type: 'number', min: 1, max: 180, value: 25 }), troca = h('input', { id: 'troca', type: 'number', min: 0, max: 120, value: 5 });
  const regiao = h('input', { id: 'mesma-regiao', type: 'checkbox', checked: true });
  return h('div', { class: 'card', id: 'abrir-ordem' }, h('h2', {}, 'Abrir a ordem · ' + rotulo(item) + ' · ' + item.aprovadas + ' grupos aprovados'),
    h('div', { class: 'grade-config' }, h('label', {}, 'Como a ordem é definida', modo), h('label', {}, 'Início da primeira apresentação', inicio), h('label', {}, 'Fuso (ex.: -03:00)', fuso),
      h('label', {}, 'Tempo de cada grupo (min)', tempoMin), h('label', {}, 'Troca de grupo (min)', troca),
      h('label', { class: 'cats' }, regiao, 'Grupos da mesma região podem ficar em sequência')),
    h('div', { class: 'muted' }, 'No sorteio, o sistema gera uma semente secreta agora e mostra só o compromisso (resumo SHA-256). A semente é revelada na ata, ao publicar, para qualquer pessoa refazer o sorteio. Grupos fixos e pedidos de horário são definidos depois de abrir, antes do primeiro sorteio.'),
    h('div', { class: 'acoes' }, h('button', { type: 'button', id: 'abrir', disabled: ocupado, onclick: () => {
      if (!inicio.value) { mensagem = { tipo: 'erro', texto: 'Informe o início' }; return desenhar(); }
      acao(() => api('fase3/ordens', 'POST', { modalidade: item.modalidade, categoria: item.categoria, modo: modo.value, inicio: inicio.value + fuso.value.trim(),
        tempoMin: Number(tempoMin.value), trocaMin: Number(troca.value), regras: { mesmaRegiaoEmSequencia: regiao.checked, fixos: [], pedidos: [] } }), 'Ordem aberta.');
    } }, 'Abrir a ordem')));
}

// ---------------------------------------------------------------- ordem aberta ou publicada
function telaOrdem() {
  const o = det, aberta = o.situacao === 'aberta', sorteio = o.modo === 'sorteio', completa = o.posicoes.length === o.total;
  const titulo = h('div', { class: 'linha' }, h('h2', { id: 'titulo-ordem' }, (sorteio ? 'Sorteio da ordem de apresentação · ' : 'Ordem oficial do MTG · ') + rotulo(o)),
    h('span', { class: 'muted' }, (aberta ? (sorteio ? 'Ao vivo · transmitido no telão' : 'Aguardando a ordem do MTG') : 'Publicada em ' + dataHora(o.publicado_em)) + ' · ' + o.total + ' grupos aprovados'));
  const tabela = h('table', { id: 'posicoes' }, h('tr', {}, ['Pos.', 'Entidade', 'Cidade', 'Região', 'Regra aplicada', 'Horário previsto'].map(t => h('th', {}, t))),
    o.posicoes.map(p => h('tr', { class: p.alerta ? 'linha-erro' : '', 'data-posicao': p.posicao }, h('td', { class: 'num' }, h('b', {}, String(p.posicao))), h('td', {}, p.entidade), h('td', {}, p.cidade),
      h('td', {}, p.regiao), h('td', {}, p.regra), h('td', { class: 'num' }, p.horario.hhmm))),
    aberta && !completa && sorteio ? h('tr', {}, h('td', { class: 'num' }, String(o.posicoes.length + 1)), h('td', { colspan: 4 }, h('b', {}, 'próximo a sortear…')), h('td', { class: 'num' }, o.proximaHora?.hhmm ?? '')) : null);
  const esquerda = [titulo, aberta && sorteio ? cerimonia() : null, aberta && !sorteio ? importar() : null, h('div', { class: 'card' }, o.posicoes.length ? tabela : h('div', { class: 'muted' }, 'Nenhuma posição definida ainda.')),
    aberta && o.posicoes.length >= 2 ? trocar() : null];
  const direita = [aberta && sorteio ? cartaoRegras() : resumoRegras(), auditoria(), aberta ? reiniciar() : null,
    aberta ? h('button', { type: 'button', id: 'publicar', class: 'grande', disabled: ocupado || !completa,
      onclick: () => acao(() => postar('publicar'), 'Ordem publicada: travada, e cada entidade já vê a posição.') }, 'Encerrar e publicar a ordem →') : null,
    aberta ? h('div', { class: 'muted' }, 'Ao publicar, a ordem fica travada e a entidade recebe a posição no celular.') : null];
  return h('div', { class: 'grid2' }, h('div', { style: 'display:grid;gap:16px;align-content:start' }, esquerda), h('div', { style: 'display:grid;gap:16px;align-content:start' }, direita));
}

function cerimonia() {
  const o = det, ult = o.posicoes.slice(-3), completa = o.posicoes.length === o.total;
  const motivo = h('input', { id: 'motivo-desfazer', placeholder: 'Motivo para desfazer o último (obrigatório)', maxlength: 500 });
  return h('div', { class: 'card', id: 'cerimonia' },
    h('h3', {}, completa ? 'Todas as ' + o.total + ' posições sorteadas' : 'Sorteando a posição ' + (o.posicoes.length + 1) + ' de ' + o.total),
    h('div', { class: 'sorteados' }, ult.map((p, i) => h('div', { class: 'sorteado' + (i === ult.length - 1 ? ' ultimo' : ''), 'data-ultimo': i === ult.length - 1 ? '1' : null },
      h('b', {}, 'nº ' + p.posicao), h('span', {}, p.entidade)))),
    h('div', { class: 'acoes' },
      h('button', { type: 'button', id: 'sortear', disabled: ocupado || completa, onclick: () => acao(() => postar('sortear'), 'Posição sorteada.') }, '🎲 Sortear próximo'),
      motivo, h('button', { type: 'button', class: 'sec', id: 'desfazer', disabled: ocupado || !o.posicoes.length,
        onclick: () => acao(() => postar('desfazer', { motivo: motivo.value }), 'Último sorteio desfeito.') }, 'Desfazer último')));
}

function importar() {
  const texto = h('textarea', { id: 'texto-mtg', rows: 8, placeholder: 'Cole da planilha ou digite, uma linha por grupo:\n1; CTG Exemplo\n2; CTG Outro\n… (ou só os nomes, na ordem)' });
  return h('div', { class: 'card', id: 'importar' }, h('h3', {}, 'ENART · ordem sorteada pelo MTG'),
    h('div', { class: 'muted' }, 'No ENART o sistema não sorteia: cole a ordem oficial. Todas as entidades aprovadas precisam aparecer uma vez. O resto segue igual (horário previsto, publicação, aviso à entidade).'),
    texto, h('div', { class: 'acoes' }, h('button', { type: 'button', id: 'importar-mtg', disabled: ocupado, onclick: () => acao(() => postar('importar', { texto: texto.value }), 'Ordem oficial importada.') }, '⤒ Importar ordem do MTG')));
}

function trocar() {
  const a = h('input', { id: 'troca-a', type: 'number', min: 1, max: det.total, size: 4 }), b = h('input', { id: 'troca-b', type: 'number', min: 1, max: det.total, size: 4 });
  const motivo = h('input', { id: 'motivo-troca', placeholder: 'Motivo (vai para a ata)', maxlength: 500 });
  return h('div', { class: 'card', id: 'trocar' }, h('h3', {}, 'Decisão da coordenação: trocar duas posições'),
    h('div', { class: 'acoes' }, 'nº', a, 'com nº', b, motivo, h('button', { type: 'button', class: 'sec', id: 'trocar-btn', disabled: ocupado,
      onclick: () => acao(() => postar('trocar', { a: Number(a.value), b: Number(b.value), motivo: motivo.value }), 'Posições trocadas.') }, 'Trocar')));
}

const nomeDe = id => det.participantes.find(p => p.inscricao_id === id)?.entidade ?? id;
function cartaoRegras() {
  const iniciado = det.posicoes.length > 0, bloq = ocupado || iniciado;
  const livres = det.participantes.filter(p => !regras.fixos.some(f => f.inscricao_id === p.inscricao_id) && !regras.pedidos.some(x => x.inscricao_id === p.inscricao_id));
  const escolha = id => h('select', { id }, livres.map(p => h('option', { value: p.inscricao_id }, p.entidade)));
  const fixoSel = escolha('fixo-grupo'), fixoOnde = h('select', { id: 'fixo-onde' }, h('option', { value: 'inicio' }, 'no início'), h('option', { value: 'fim' }, 'no fim'));
  const pedSel = escolha('pedido-grupo'), pedTipo = h('select', { id: 'pedido-tipo' }, h('option', { value: 'ate' }, 'até'), h('option', { value: 'nao_antes' }, 'não antes das'));
  const pedHora = h('input', { id: 'pedido-hora', type: 'time' }), pedMotivo = h('input', { id: 'pedido-motivo', placeholder: 'motivo (viagem, menores…)', maxlength: 200 });
  const reg = h('input', { type: 'checkbox', id: 'regra-regiao', checked: regras.mesmaRegiaoEmSequencia, disabled: bloq, onchange: ev => { regras.mesmaRegiaoEmSequencia = ev.target.checked; } });
  const tIni = h('input', { id: 'ajuste-inicio', value: tempo.inicio, disabled: bloq, onchange: ev => { tempo.inicio = ev.target.value.trim(); } });
  const tTempo = h('input', { id: 'ajuste-tempo', type: 'number', value: tempo.tempoMin, disabled: bloq, onchange: ev => { tempo.tempoMin = Number(ev.target.value); } });
  const tTroca = h('input', { id: 'ajuste-troca', type: 'number', value: tempo.trocaMin, disabled: bloq, onchange: ev => { tempo.trocaMin = Number(ev.target.value); } });
  return h('div', { class: 'card', id: 'regras' }, h('h3', {}, 'Regras do sorteio (configuráveis)'),
    iniciado ? h('div', { class: 'muted' }, 'O sorteio já começou: regras e horários travados (reinicie se precisar mudar).') : null,
    h('label', { class: 'cats' }, reg, 'Grupos da mesma região em sequência permitidos'),
    h('div', { class: 'grade-config' }, h('label', {}, 'Início', tIni), h('label', {}, 'Tempo (min)', tTempo), h('label', {}, 'Troca (min)', tTroca)),
    h('h4', {}, 'Grupos fixos'),
    regras.fixos.length ? regras.fixos.map((f, i) => h('div', { class: 'linha' }, nomeDe(f.inscricao_id) + ' · ' + (f.onde === 'inicio' ? 'no início' : 'no fim'),
      h('button', { type: 'button', class: 'sec', disabled: bloq, onclick: () => { regras.fixos.splice(i, 1); desenhar(); } }, 'remover'))) : h('div', { class: 'muted' }, 'nenhum'),
    !iniciado && livres.length ? h('div', { class: 'acoes' }, fixoSel, fixoOnde, h('button', { type: 'button', class: 'sec', id: 'add-fixo', disabled: bloq,
      onclick: () => { regras.fixos.push({ inscricao_id: fixoSel.value, onde: fixoOnde.value }); desenhar(); } }, '+ fixo')) : null,
    h('h4', {}, 'Pedidos de horário'),
    regras.pedidos.length ? regras.pedidos.map((p, i) => h('div', { class: 'linha', 'data-pedido': p.inscricao_id }, nomeDe(p.inscricao_id) + ' · ' + (p.tipo === 'ate' ? 'até ' : 'não antes das ') + p.horario + ' (' + p.motivo + ')',
      h('button', { type: 'button', class: 'sec', disabled: bloq, onclick: () => { regras.pedidos.splice(i, 1); desenhar(); } }, 'remover'))) : h('div', { class: 'muted' }, 'nenhum'),
    !iniciado && livres.length ? h('div', { class: 'acoes' }, pedSel, pedTipo, pedHora, pedMotivo, h('button', { type: 'button', class: 'sec', id: 'add-pedido', disabled: bloq,
      onclick: () => { if (!pedHora.value) return; regras.pedidos.push({ inscricao_id: pedSel.value, tipo: pedTipo.value, horario: pedHora.value, motivo: pedMotivo.value }); desenhar(); } }, '+ pedido')) : null,
    h('div', { class: 'muted' }, 'Atendidos pelo sistema dentro da regra; o que não couber aparece em vermelho para decisão da coordenação.'),
    !iniciado ? h('button', { type: 'button', id: 'salvar-regras', disabled: ocupado, onclick: () => salvarAjuste('Regras salvas.') }, 'Salvar regras e horários') : null);
}

function resumoRegras() {
  const r = det.regras;
  return h('div', { class: 'card resumo', id: 'regras' }, h('h3', {}, 'Regras'),
    h('div', {}, h('span', {}, 'Definição da ordem'), h('b', {}, det.modo === 'sorteio' ? 'sorteio pelo sistema' : 'feita pelo MTG')),
    h('div', {}, h('span', {}, 'Mesma região em sequência'), h('b', {}, r.mesmaRegiaoEmSequencia ? 'permitido' : 'evitado')),
    h('div', {}, h('span', {}, 'Grupos fixos'), h('b', {}, r.fixos.length ? r.fixos.map(f => nomeDe(f.inscricao_id) + (f.onde === 'inicio' ? ' (início)' : ' (fim)')).join(', ') : 'nenhum')),
    h('div', {}, h('span', {}, 'Pedidos de horário'), h('b', {}, r.pedidos.length ? r.pedidos.length + ' pedido(s)' : 'nenhum')),
    h('div', {}, h('span', {}, 'Tempo + troca'), h('b', {}, det.tempoMin + ' + ' + det.trocaMin + ' min')));
}

function salvarAjuste(texto) {
  return acao(() => api('fase3/ordens/' + det.id, 'PUT', corpoVersao({ inicio: tempo.inicio, tempoMin: tempo.tempoMin, trocaMin: tempo.trocaMin, regras, presentes })), texto);
}

function auditoria() {
  const o = det, aberta = o.situacao === 'aberta';
  const entidades = [...new Map(o.participantes.map(p => [p.entidade_id, p.entidade])).entries()];
  return h('div', { class: 'card resumo', id: 'auditoria' }, h('h3', {}, 'Auditoria'),
    o.modo === 'sorteio' ? h('div', {}, h('span', {}, aberta ? 'Compromisso da semente' : 'Semente do sorteio'), h('b', { id: 'semente' }, aberta ? o.compromissoCurto : o.semente)) : null,
    h('div', {}, h('span', {}, 'Representantes presentes'), h('b', { id: 'presentes' }, o.presentes.length + ' de ' + entidades.length)),
    aberta ? h('details', {}, h('summary', {}, 'Marcar presentes'), entidades.map(([id, nome]) => h('label', { class: 'cats' },
      h('input', { type: 'checkbox', 'data-presente': id, checked: presentes.includes(id), disabled: ocupado,
        onchange: ev => { presentes = ev.target.checked ? [...presentes, id] : presentes.filter(x => x !== id); } }), nome)),
      h('button', { type: 'button', class: 'sec', id: 'salvar-presentes', disabled: ocupado, onclick: () => salvarAjuste('Presentes registrados.') }, 'Salvar presentes')) : null,
    o.hash_publicado ? h('div', {}, h('span', {}, 'Resumo da ordem publicada'), h('b', {}, o.hash_publicado.slice(0, 16) + '…')) : null,
    h('div', {}, h('span', {}, 'Ata'), h('a', { href: '/fase3/ata?id=' + encodeURIComponent(o.id), id: 'link-ata' }, aberta ? 'ver (parcial)' : 'abrir e imprimir')));
}

function reiniciar() {
  const motivo = h('input', { id: 'motivo-reiniciar', placeholder: 'Motivo (vai para a ata)', maxlength: 500 });
  return h('details', { class: 'card' }, h('summary', {}, 'Reiniciar a ordem'),
    h('div', { class: 'muted' }, 'Apaga as posições, relê as inscrições aprovadas e, no sorteio, troca a semente (a anterior fica revelada na ata).'),
    h('div', { class: 'acoes' }, motivo, h('button', { type: 'button', class: 'sec', id: 'reiniciar', disabled: ocupado, onclick: () => acao(() => postar('reiniciar', { motivo: motivo.value }), 'Ordem reiniciada.') }, 'Reiniciar')));
}
