// Etapa 3B: regras puras do sorteio da ordem de apresentação (tela 19). Sem banco, sem relógio: tudo aqui é
// determinístico, para que qualquer pessoa refaça o sorteio a partir da ata (semente revelada na publicação).
//
// Sorteio: a semente (16 bytes aleatórios) é gerada pelo servidor ao abrir a ordem; durante a cerimônia só o
// compromisso SHA-256(semente) é mostrado. O n-ésimo sorteio escolhe o índice HMAC-SHA256(semente, "<ordem>|<n>") mod
// tamanho do conjunto de candidatos, com os candidatos em ordem crescente de id. O contador n nunca volta: depois de
// "desfazer o último", o novo sorteio usa outro n e cada tentativa fica na ata.
import { createHash, createHmac } from 'node:crypto';

export const sha256 = s => createHash('sha256').update(s).digest('hex');
export const compromissoCurto = c => c ? c.slice(0, 4) + '-' + c.slice(4, 8) : null;

export function indiceSorteado(semente, ordemId, n, tamanho) {
  if (!Number.isInteger(tamanho) || tamanho < 1) throw new Error('conjunto vazio');
  const h = createHmac('sha256', Buffer.from(semente, 'hex')).update(ordemId + '|' + n).digest('hex');
  return Number(BigInt('0x' + h) % BigInt(tamanho)); // 256 bits: viés de módulo desprezível
}

// ---------------------------------------------------------------- horários
const OFFSET = /(Z|([+-])(\d{2}):(\d{2}))$/;
export function offsetMinutos(iso) {
  const m = OFFSET.exec(iso); if (!m) throw new Error('horário sem fuso');
  return m[1] === 'Z' ? 0 : (m[2] === '-' ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4]));
}
const dois = n => String(n).padStart(2, '0');
const sufixo = off => off === 0 ? 'Z' : (off < 0 ? '-' : '+') + dois(Math.floor(Math.abs(off) / 60)) + ':' + dois(Math.abs(off) % 60);

// Horário previsto da posição (1, 2, ...): início + (posição − 1) × (tempo da dança + troca de grupo), no fuso do início.
export function horarioPrevisto(inicio, tempoMin, trocaMin, posicao) {
  const off = offsetMinutos(inicio);
  const local = new Date(Date.parse(inicio) + ((posicao - 1) * (tempoMin + trocaMin) + off) * 60000);
  const hhmm = dois(local.getUTCHours()) + ':' + dois(local.getUTCMinutes());
  const data = local.getUTCFullYear() + '-' + dois(local.getUTCMonth() + 1) + '-' + dois(local.getUTCDate());
  return { iso: data + 'T' + hhmm + sufixo(off), data, hhmm };
}

// Minutos contados da meia-noite do dia do início (passa de 1440 depois da meia-noite).
export function minutoDoSlot(inicio, tempoMin, trocaMin, posicao) {
  const off = offsetMinutos(inicio), local = new Date(Date.parse(inicio) + off * 60000);
  return local.getUTCHours() * 60 + local.getUTCMinutes() + (posicao - 1) * (tempoMin + trocaMin);
}
// "HH:MM" de um pedido, no mesmo eixo: horário antes do início do evento é entendido como madrugada seguinte.
export function minutoDoPedido(inicio, hhmm) {
  const [h, m] = hhmm.split(':').map(Number), base = minutoDoSlot(inicio, 0, 0, 1), v = h * 60 + m;
  return v < base ? v + 1440 : v;
}

// ---------------------------------------------------------------- regras
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
export const REGRAS_PADRAO = Object.freeze({ mesmaRegiaoEmSequencia: true, fixos: [], pedidos: [] });

// Valida as regras contra os participantes (ids de inscrição). Devolve a forma canônica ou a mensagem de erro.
export function validarRegras(r, participantes) {
  const ids = new Set(participantes);
  if (!chavesExatas(r, ['mesmaRegiaoEmSequencia', 'fixos', 'pedidos'])) return { erro: 'Regras exigem mesmaRegiaoEmSequencia, fixos e pedidos' };
  if (typeof r.mesmaRegiaoEmSequencia !== 'boolean') return { erro: 'Informe se grupos da mesma região podem ficar em sequência' };
  if (!Array.isArray(r.fixos) || !Array.isArray(r.pedidos) || r.fixos.length > participantes.length || r.pedidos.length > participantes.length) return { erro: 'Listas de regras inválidas' };
  const usados = new Set();
  const fixos = [];
  for (const f of r.fixos) {
    if (!chavesExatas(f, ['inscricao_id', 'onde']) || !ids.has(f.inscricao_id) || !['inicio', 'fim'].includes(f.onde) || usados.has(f.inscricao_id)) return { erro: 'Grupo fixo inválido, repetido ou fora da ordem' };
    usados.add(f.inscricao_id); fixos.push({ inscricao_id: f.inscricao_id, onde: f.onde });
  }
  const pedidos = [];
  for (const p of r.pedidos) {
    if (!chavesExatas(p, ['inscricao_id', 'tipo', 'horario', 'motivo']) || !ids.has(p.inscricao_id) || usados.has(p.inscricao_id)) return { erro: 'Pedido de horário inválido, repetido ou de grupo fixo' };
    if (!['nao_antes', 'ate'].includes(p.tipo) || typeof p.horario !== 'string' || !HHMM.test(p.horario)) return { erro: 'Pedido de horário: tipo "nao_antes" ou "ate" e horário HH:MM' };
    if (typeof p.motivo !== 'string' || p.motivo.trim().length < 3 || p.motivo.length > 200) return { erro: 'Informe o motivo do pedido de horário (3 a 200 caracteres)' };
    usados.add(p.inscricao_id); pedidos.push({ inscricao_id: p.inscricao_id, tipo: p.tipo, horario: p.horario, motivo: p.motivo.trim() });
  }
  return { regras: { mesmaRegiaoEmSequencia: r.mesmaRegiaoEmSequencia, fixos, pedidos } };
}

// ---------------------------------------------------------------- próxima posição
// participantes: [{ inscricao_id, entidade, regiao }]; colocados: [{ posicao, inscricao_id }] em ordem;
// tempo: { inicio, tempoMin, trocaMin }; n: número deste sorteio (só usado quando há escolha aleatória).
// Devolve { posicao, inscricao_id, origem, regra, alerta, sorteio_n, candidatos, indice }.
export function proximaPosicao({ semente, ordemId, n, participantes, colocados, regras, tempo }) {
  const total = participantes.length, posicao = colocados.length + 1;
  if (posicao > total) throw new Error('todas as posições já foram sorteadas');
  const porId = new Map(participantes.map(p => [p.inscricao_id, p]));
  const ja = new Set(colocados.map(c => c.inscricao_id));
  const inicio = regras.fixos.filter(f => f.onde === 'inicio'), fim = regras.fixos.filter(f => f.onde === 'fim');
  const fixosIds = new Set(regras.fixos.map(f => f.inscricao_id));
  const base = { posicao, alerta: false, sorteio_n: null, candidatos: null, indice: null };

  // 1) Grupos fixos no início ocupam as primeiras posições, na ordem informada; os do fim, as últimas.
  if (posicao <= inicio.length) return { ...base, inscricao_id: inicio[posicao - 1].inscricao_id, origem: 'fixo_inicio', regra: 'Fixo no início' };
  const primeiraDoFim = total - fim.length + 1;
  if (posicao >= primeiraDoFim) return { ...base, inscricao_id: fim[posicao - primeiraDoFim].inscricao_id, origem: 'fixo_fim', regra: 'Fixo no fim' };

  const restantes = participantes.map(p => p.inscricao_id).filter(id => !ja.has(id) && !fixosIds.has(id)).sort();
  const minuto = pos => minutoDoSlot(tempo.inicio, tempo.tempoMin, tempo.trocaMin, pos);
  const pedido = new Map(regras.pedidos.map(p => [p.inscricao_id, { ...p, minuto: minutoDoPedido(tempo.inicio, p.horario) }]));
  const atende = (id, pos) => { const p = pedido.get(id); if (!p) return true; return p.tipo === 'nao_antes' ? minuto(pos) >= p.minuto : minuto(pos) <= p.minuto; };
  const regrasAplicadas = [];
  let alerta = false;

  // 2) Pedidos de horário: só entra quem é atendido neste horário. Quem precisa ser "até HH:MM" e não caberia na
  //    próxima posição sorteável tem prioridade agora (última chance).
  const atendidos = restantes.filter(id => atende(id, posicao));
  const ultimaSorteavel = primeiraDoFim - 1;
  const ultimaChance = atendidos.filter(id => pedido.get(id)?.tipo === 'ate' && (posicao === ultimaSorteavel || !atende(id, posicao + 1)));
  let conjunto;
  if (ultimaChance.length) { conjunto = ultimaChance; regrasAplicadas.push('Pedido de horário (até ' + pedido.get(ultimaChance[0]).horario + ')'); }
  else if (atendidos.length) conjunto = atendidos;
  else { conjunto = restantes; alerta = true; regrasAplicadas.push('Pedido de horário não atendido: decisão da coordenação'); }

  // 3) Mesma região em sequência: proibida por regra, evita-se quando há alternativa; se não houver, fica o alerta.
  const anterior = colocados.at(-1) && porId.get(colocados.at(-1).inscricao_id);
  if (anterior && !regras.mesmaRegiaoEmSequencia) {
    const outros = conjunto.filter(id => porId.get(id).regiao !== anterior.regiao);
    if (outros.length) conjunto = outros;
    else { alerta = true; regrasAplicadas.push('Mesma região do nº ' + (posicao - 1) + ' sem alternativa: decisão da coordenação'); }
  }
  const indice = indiceSorteado(semente, ordemId, n, conjunto.length);
  const escolhido = conjunto[indice];
  if (anterior && regras.mesmaRegiaoEmSequencia && porId.get(escolhido).regiao === anterior.regiao) regrasAplicadas.push('Mesma região do nº ' + (posicao - 1) + ': permitido');
  return { ...base, inscricao_id: escolhido, origem: 'sorteio', regra: regrasAplicadas.join('; ') || '—', alerta, sorteio_n: n, candidatos: conjunto, indice };
}

// ---------------------------------------------------------------- ordem oficial importada (ENART)
const normalizar = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Texto colado da planilha ou digitado: uma linha por grupo, "posição; entidade" ou só "entidade" na ordem.
// Aceita separador ; tab , ou "-" depois do número. Exige todos os participantes exatamente uma vez.
export function lerOrdemImportada(texto, participantes) {
  if (typeof texto !== 'string' || texto.length > 20000) return { erros: ['Cole a ordem oficial (até 20.000 caracteres)'] };
  const linhas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const porNome = new Map(participantes.map(p => [normalizar(p.entidade), p]));
  const erros = [], itens = [];
  linhas.forEach((l, i) => {
    const m = /^(\d{1,4})\s*(?:[;\t,.)º°-]|\s)\s*(.+)$/.exec(l);
    const posicao = m ? Number(m[1]) : null, nome = (m ? m[2] : l).split(/[;\t]/)[0].trim();
    const p = porNome.get(normalizar(nome));
    if (!p) erros.push('Linha ' + (i + 1) + ': "' + nome.slice(0, 80) + '" não é entidade aprovada nesta modalidade e categoria');
    else itens.push({ posicao, inscricao_id: p.inscricao_id, linha: i + 1 });
  });
  const comNumero = itens.filter(x => x.posicao !== null).length;
  if (comNumero && comNumero !== itens.length) erros.push('Numere todas as linhas ou nenhuma');
  if (comNumero === itens.length && itens.length) {
    const nums = itens.map(x => x.posicao).sort((a, b) => a - b);
    if (nums.some((v, i) => v !== i + 1)) erros.push('As posições devem ir de 1 a ' + itens.length + ', sem repetir nem pular');
    itens.sort((a, b) => a.posicao - b.posicao);
  }
  const vistos = new Set();
  for (const x of itens) { if (vistos.has(x.inscricao_id)) erros.push('Entidade repetida na linha ' + x.linha); vistos.add(x.inscricao_id); }
  const faltam = participantes.filter(p => !vistos.has(p.inscricao_id)).map(p => p.entidade);
  if (faltam.length) erros.push('Faltam na ordem: ' + faltam.join(', '));
  if (erros.length) return { erros };
  return { ordem: itens.map((x, i) => ({ posicao: i + 1, inscricao_id: x.inscricao_id })) };
}
