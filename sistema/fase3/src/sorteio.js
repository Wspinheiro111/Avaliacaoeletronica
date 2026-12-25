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

// ---------------------------------------------------------------- regras
// Pedidos de horário e grupos fixos NÃO são regra do sistema (Will, 12/12): são combinados antes do sorteio e a
// coordenação ajusta pela troca de posições, com motivo na ata. A única regra configurável é a da mesma região.
const chavesExatas = (o, ks) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === [...ks].sort().join();
export const REGRAS_PADRAO = Object.freeze({ mesmaRegiaoEmSequencia: true });

export function validarRegras(r) {
  if (!chavesExatas(r, ['mesmaRegiaoEmSequencia']) || typeof r.mesmaRegiaoEmSequencia !== 'boolean') return { erro: 'Regras: informe só se grupos da mesma região podem ficar em sequência' };
  return { regras: { mesmaRegiaoEmSequencia: r.mesmaRegiaoEmSequencia } };
}

// ---------------------------------------------------------------- próxima posição
// participantes: [{ inscricao_id, entidade, regiao }]; colocados: [{ posicao, inscricao_id }] em ordem;
// n: número deste sorteio. Devolve { posicao, inscricao_id, origem, regra, alerta, sorteio_n, candidatos, indice }.
export function proximaPosicao({ semente, ordemId, n, participantes, colocados, regras }) {
  const posicao = colocados.length + 1;
  if (posicao > participantes.length) throw new Error('todas as posições já foram sorteadas');
  const porId = new Map(participantes.map(p => [p.inscricao_id, p]));
  const ja = new Set(colocados.map(c => c.inscricao_id));
  let conjunto = participantes.map(p => p.inscricao_id).filter(id => !ja.has(id)).sort();
  const regrasAplicadas = [];
  let alerta = false;
  // Mesma região em sequência: proibida por regra, evita-se quando há alternativa; se não houver, fica o alerta.
  const anterior = colocados.at(-1) && porId.get(colocados.at(-1).inscricao_id);
  if (anterior && !regras.mesmaRegiaoEmSequencia) {
    const outros = conjunto.filter(id => porId.get(id).regiao !== anterior.regiao);
    if (outros.length) conjunto = outros;
    else { alerta = true; regrasAplicadas.push('Mesma região do nº ' + (posicao - 1) + ' sem alternativa: decisão da coordenação'); }
  }
  const indice = indiceSorteado(semente, ordemId, n, conjunto.length);
  const escolhido = conjunto[indice];
  if (anterior && regras.mesmaRegiaoEmSequencia && porId.get(escolhido).regiao === anterior.regiao) regrasAplicadas.push('Mesma região do nº ' + (posicao - 1) + ': permitido');
  return { posicao, inscricao_id: escolhido, origem: 'sorteio', regra: regrasAplicadas.join('; ') || '—', alerta, sorteio_n: n, candidatos: conjunto, indice };
}

// Depois de uma troca de posições (auditoria da23173, 09): refaz a regra da mesma região nas posições mexidas e nas que vêm logo
// depois delas, porque o alerta fica sempre na segunda do par. `lista` já na ordem nova: [{ posicao, regiao, regra, ... }].
const TEXTO_REGIAO = /^Mesma região do nº \d+(: permitido| (sem alternativa|depois da troca): decisão da coordenação)$/;
export function refazerRegiao(lista, mexidas, regras) {
  const por = new Map(lista.map(p => [p.posicao, p]));
  return [...new Set(mexidas.flatMap(n => [n, n + 1]))].filter(n => por.has(n)).sort((x, y) => x - y).map(n => {
    const p = por.get(n), mesma = por.get(n - 1)?.regiao === p.regiao, alerta = mesma && !regras.mesmaRegiaoEmSequencia;
    const outros = p.regra.split('; ').filter(t => t !== '—' && !TEXTO_REGIAO.test(t));
    const regiao = mesma ? ['Mesma região do nº ' + (n - 1) + (alerta ? ' depois da troca: decisão da coordenação' : ': permitido')] : [];
    return { ...p, regra: [...regiao, ...outros].join('; ') || '—', alerta };
  });
}

// ---------------------------------------------------------------- ordem oficial importada (ENART)
const exato = s => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
const normalizar = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Texto colado da planilha ou digitado: uma linha por grupo, "posição; entidade" ou só "entidade" na ordem.
// Aceita separador ; tab , ou "-" depois do número. Exige todos os participantes exatamente uma vez.
// Auditoria da23173 (08): há entidade cujo nome começa com número ("35 CTG"). Com TODAS as linhas numeradas de 1 a n o número é
// posição; fora disso vale primeiro o nome inteiro da linha e só depois "posição + nome".
const NUMERADA = /^(\d{1,4})\s*(?:[;\t,.)º°-]|\s)\s*(.+)$/;
export function lerOrdemImportada(texto, participantes) {
  if (typeof texto !== 'string' || texto.length > 20000) return { erros: ['Cole a ordem oficial (até 20.000 caracteres)'] };
  const linhas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  // Auditoria geral P3-GERAL-07: nomes que só ficam iguais depois de normalizados ("CTG São José" e "CTG Sao Jose") não são
  // resolvidos em silêncio. O nome exato (espaços internos unificados) desambigua; a forma normalizada só vale quando é única.
  const agrupar = chave => { const m = new Map(); for (const p of participantes) { const k = chave(p.entidade); m.set(k, [...(m.get(k) ?? []), p]); } return m; };
  const porExato = agrupar(exato), porNome = agrupar(normalizar);
  const descrever = ps => ps.map(p => p.entidade + (p.cidade ? ' (' + p.cidade + ')' : '')).join(' e ');
  const ler = (posicao, resto) => {
    const nome = resto.split(/[;\t]/)[0].trim(), exatos = porExato.get(exato(nome)) ?? [];
    return { posicao, nome, exatos, candidatos: exatos.length ? exatos : porNome.get(normalizar(nome)) ?? [] };
  };
  const leituras = linhas.map(l => { const m = NUMERADA.exec(l); return { inteira: ler(null, l), numerada: m && ler(Number(m[1]), m[2]) }; });
  const todasNumeradas = leituras.every(x => x.numerada);
  const completa = todasNumeradas && leituras.every(x => x.numerada.candidatos.length)
    && leituras.map(x => x.numerada.posicao).sort((a, b) => a - b).every((v, i) => v === i + 1);
  const escolher = ({ inteira, numerada }) => {
    if (!numerada) return inteira;
    if (completa) return numerada;
    if (inteira.candidatos.length) return inteira;
    // Nome desconhecido numa lista sem numeração: a mensagem mostra a linha como foi escrita ("35 CTG", e não "CTG").
    return numerada.candidatos.length || todasNumeradas || /^\d+$/.test(inteira.nome) ? numerada : inteira;
  };
  const erros = [], itens = [];
  leituras.map(escolher).forEach(({ posicao, nome, exatos, candidatos }, i) => {
    if (!candidatos.length) erros.push('Linha ' + (i + 1) + ': "' + nome.slice(0, 80) + '" não é entidade aprovada nesta modalidade e categoria');
    else if (candidatos.length > 1) erros.push('Linha ' + (i + 1) + ': "' + nome.slice(0, 80) + '" é ambíguo: corresponde a ' + descrever(candidatos)
      + (exatos.length > 1 ? '; os cadastros têm o mesmo nome: corrija o cadastro de uma delas' : '; escreva o nome exatamente como cadastrado'));
    else itens.push({ posicao, inscricao_id: candidatos[0].inscricao_id, linha: i + 1 });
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

// ---------------------------------------------------------------- reconstrução da cerimônia (P3-GERAL-18)
// Refaz a cerimônia só a partir do retrato publicado: confere o compromisso de cada rodada com a semente revelada
// (a anterior em cada reinício, a última no retrato), refaz cada sorteio com as regras e participantes vigentes naquele
// momento (abertura, ajustes, reinícios), aplica desfazer e trocas e compara candidatos, índices, sorteados e a ordem
// final. Devolve { ok, divergencias, posicoes }. Não lê banco: qualquer pessoa com o retrato refaz.
export function reconstruirCerimonia(retrato) {
  const div = [], cer = retrato.cerimonia ?? [];
  if (retrato.modo !== 'sorteio') return { ok: false, divergencias: ['ordem importada do MTG: não há sorteio a refazer'], posicoes: [] };
  const sementes = [...cer.filter(x => x.acao === 'reiniciar').map(x => x.sementeAnterior), retrato.semente];
  const reserva = new Map((retrato.participantesDados ?? []).map(p => [p.inscricao_id, p]));
  const dados = (lista, ids) => lista ?? (ids ?? []).map(i => reserva.get(i) ?? { inscricao_id: i, regiao: null });
  let rodada = 0, participantes = [], regras = null, colocados = [];
  for (const [k, x] of cer.entries()) {
    const onde = '#' + (k + 1) + ' ' + x.acao;
    if (x.acao === 'abrir') {
      participantes = dados(x.participantesDados, x.participantes); regras = x.regras;
      if (sha256(sementes[0]) !== x.compromisso) div.push(onde + ': compromisso inicial não confere com a semente da 1ª rodada');
    } else if (x.acao === 'ajustar') regras = x.regras ?? regras;
    else if (x.acao === 'sortear') {
      let r; try { r = proximaPosicao({ semente: sementes[rodada], ordemId: retrato.ordem_id, n: x.n, participantes, colocados, regras }); } catch (e) { div.push(onde + ': ' + e.message); continue; }
      if (JSON.stringify(r.candidatos) !== JSON.stringify(x.candidatos)) div.push(onde + ' n ' + x.n + ': candidatos diferentes');
      if (r.indice !== x.indice) div.push(onde + ' n ' + x.n + ': índice ' + r.indice + ' ≠ ' + x.indice);
      if (r.inscricao_id !== x.inscricao_id || r.posicao !== x.posicao) div.push(onde + ' n ' + x.n + ': sorteado diferente');
      colocados.push({ posicao: r.posicao, inscricao_id: r.inscricao_id });
    } else if (x.acao === 'desfazer') {
      const u = colocados.pop();
      if (!u || u.posicao !== x.posicao || u.inscricao_id !== x.inscricao_id) div.push(onde + ': desfeito não é o último sorteado');
    } else if (x.acao === 'trocar') {
      const a = colocados.find(p => p.posicao === x.a), b = colocados.find(p => p.posicao === x.b);
      if (!a || !b) div.push(onde + ': posições inexistentes'); else [a.inscricao_id, b.inscricao_id] = [b.inscricao_id, a.inscricao_id];
    } else if (x.acao === 'reiniciar') {
      rodada++; colocados = []; participantes = dados(x.participantesDados, x.participantes);
      if (sementes[rodada] && sha256(sementes[rodada]) !== x.compromisso) div.push(onde + ': compromisso da nova rodada não confere');
    }
  }
  const finais = (retrato.posicoes ?? []).map(p => ({ posicao: p.posicao, inscricao_id: p.inscricao_id }));
  if (JSON.stringify(finais) !== JSON.stringify(colocados)) div.push('ordem final reconstruída diferente da publicada');
  return { ok: div.length === 0, divergencias: div, posicoes: colocados };
}
