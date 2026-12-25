// Conferência automática do regulamento da inscrição (tela 17) e cálculo da taxa. Funções puras: sem banco, sem relógio.
//
import { createHash } from 'node:crypto';
//
// Gravidade de cada item:
//   ok        regra atendida
//   bloqueio  impede ENVIAR a inscrição (estrutura do grupo fora do regulamento ou dados incompletos)
//   pendencia permite enviar, mas impede APROVAR (a organização devolve ou aguarda a correção)
//
// Decisão do Will (04/12/2026): a inscrição NÃO valida a categoria pela idade (a coordenação do evento confere).
// A idade só é usada para exigir a autorização do responsável de quem tem menos de 18 anos na data de referência.

export const PARES = ['peao', 'prenda'];
export const LIMITES_LISTA = { dancarinos: 80, musicos: 20 };
const texto = (v, max) => typeof v === 'string' && v.trim().length >= 1 && v.length <= max;
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataValida(s) {
  const m = typeof s === 'string' && s.match(DATA);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && +m[1] >= 1900;
}

// Auditoria geral P2-E19-01: instante com data e hora e fuso obrigatório (prazos e início da ordem). O Date.parse do V8 aceita
// datas inexistentes e as desloca (2026-02-31 vira 03/03), então cada componente é conferido antes: mês 1..12, dia existente
// no mês (inclusive 29/02 só em ano bissexto), hora 00..23, minuto e segundo 00..59 e minutos do fuso 00..59.
// fracao: false recusa fração de segundo (o início da ordem nunca aceitou).
const INSTANTE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|([+-])(\d{2}):(\d{2}))$/;
export function instanteValido(v, { fracao = true } = {}) {
  const m = typeof v === 'string' && INSTANTE.exec(v);
  if (!m || (!fracao && m[7] !== undefined)) return false;
  if (!dataValida(m[1] + '-' + m[2] + '-' + m[3])) return false;
  if (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59)) return false;
  if (m[8] !== 'Z' && (+m[10] > 23 || +m[11] > 59)) return false;
  return Number.isFinite(Date.parse(v));
}

// Documento comparável: só letras e dígitos, maiúsculas. "12.345.678-9" e "123456789" são o mesmo documento.
export const normalizarDocumento = d => typeof d === 'string' ? d.normalize('NFKD').replace(/[^0-9a-z]/gi, '').toUpperCase() : '';

// Reauditoria P2-GERAL-08: IDENTIDADE do dançarino = documento normalizado + nome canônico + nascimento. Aprovação de cartão
// e autorização de menor ficam presas a ela: mudou nome ou nascimento com o mesmo documento, é outra pessoa para efeito de
// documentos. Formatação irrelevante não muda a chave: espaços nas pontas e repetidos, maiúsculas/minúsculas, pontuação
// do documento e composição Unicode (NFC). Acento e qualquer outra letra mudam (é dado, não formatação).
const nomeCanonico = n => typeof n === 'string' ? n.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR') : '';
export function chaveIdentidade(d) {
  const doc = normalizarDocumento(d?.documento);
  if (!doc) return '';
  const nasc = typeof d?.nascimento === 'string' ? d.nascimento.trim() : '';
  return doc + '~' + createHash('sha256').update(['w9-identidade-v1', doc, nomeCanonico(d?.nome), nasc].join('\n')).digest('hex').slice(0, 16);
}
export const documentoDaChave = k => typeof k === 'string' ? k.split('~')[0] : '';

// Idade completa em uma data (YYYY-MM-DD), sem fuso: compara ano, mês e dia.
export function idadeEm(nascimento, referencia) {
  if (!dataValida(nascimento) || !dataValida(referencia)) return null;
  const [an, mn, dn] = nascimento.split('-').map(Number), [ar, mr, dr] = referencia.split('-').map(Number);
  return ar - an - (mr < mn || (mr === mn && dr < dn) ? 1 : 0);
}

// Nascimento depois da data de referência (as duas já válidas, AAAA-MM-DD: a comparação de texto é a de datas).
export const nascimentoPosterior = (nascimento, referencia) => nascimento > referencia;

// Taxa em centavos: inscrição do grupo + valor por dançarino.
export function calcularTaxa(taxas, dados) {
  const n = Array.isArray(dados?.dancarinos) ? dados.dancarinos.length : 0;
  const grupo = taxas?.grupo ?? 0, porDancarino = taxas?.porDancarino ?? 0;
  return { grupo, porDancarino, dancarinos: n, total: grupo + porDancarino * n };
}

// Auditoria da23173 (04, P2): o que falta pagar é a taxa devida hoje menos o valor gravado na confirmação do pagamento.
// Confirmação antiga não cobre taxa maior: grupo que cresceu ou tabela que subiu volta a ter pendência só da diferença.
export function calcularQuitacao(pagamento, devido, pago) {
  if (pagamento === 'isento') return { devido: 0, pago: 0, falta: 0, aMais: 0 };
  const valor = pagamento === 'confirmado' ? pago ?? 0 : 0;
  return { devido, pago: valor, falta: Math.max(0, devido - valor), aMais: Math.max(0, valor - devido) };
}
const emReais = centavos => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(centavos / 100);

const item = (id, rotulo, estado, detalhe = null, extra = {}) => ({ id, rotulo, estado, detalhe, ...extra });

// regra: a modalidade da configuração ({ dancarinos:{min,max}, musicos:{max}, paresIguais })
// contexto: { dataReferenciaIdade, autorizacoes: Set de chaves de identidade (chaveIdentidade) com autorização anexada,
//             conflitos: Map documento normalizado -> [{ entidade, inscricao_id }] de OUTRAS inscrições da mesma categoria,
//             pagamento: situação do pagamento, quitacao: calcularQuitacao(...) (sem ela, só a situação é conferida),
//             revelarConflitos: true só para a organização }
export function conferir(dados, regra, contexto = {}) {
  const itens = [];
  const dancarinos = Array.isArray(dados?.dancarinos) ? dados.dancarinos : [];
  const musicos = Array.isArray(dados?.musicos) ? dados.musicos : [];

  const responsaveis = texto(dados?.patrao?.nome, 120) && texto(dados?.instrutor?.nome, 120);
  itens.push(item('responsaveis', 'Patrão e instrutor informados', responsaveis ? 'ok' : 'bloqueio', responsaveis ? null : 'Informe o nome do patrão e do instrutor'));

  // Auditoria geral P2-E19-02: nascimento posterior à data de referência da idade daria idade negativa; é dado errado,
  // não menor de idade. Bloqueia como linha incompleta (impede enviar e, por consequência, aprovar).
  const refIdade = dataValida(contexto.dataReferenciaIdade) ? contexto.dataReferenciaIdade : null;
  const posteriores = refIdade ? dancarinos.map((d, i) => dataValida(d?.nascimento) && nascimentoPosterior(d.nascimento, refIdade) ? i + 1 : null).filter(Boolean) : [];
  const faltando = dancarinos.map((d, i) => (texto(d?.nome, 120) && PARES.includes(d?.par) && dataValida(d?.nascimento) && normalizarDocumento(d?.documento).length >= 3) ? null : i + 1).filter(Boolean);
  const incompletos = [...new Set([...faltando, ...posteriores])].sort((a, b) => a - b);
  itens.push(item('dados_dancarinos', 'Dados de cada dançarino (nome, par, nascimento, documento)', incompletos.length ? 'bloqueio' : 'ok',
    incompletos.length ? [faltando.length ? 'Linhas incompletas: ' + faltando.join(', ') : null,
      posteriores.length ? 'Nascimento depois da data de referência da idade (' + refIdade + '): ' + posteriores.join(', ') : null].filter(Boolean).join(' · ') : null,
    { linhas: incompletos }));

  const { min, max } = regra?.dancarinos ?? { min: 1, max: LIMITES_LISTA.dancarinos };
  itens.push(item('qtd_dancarinos', `Nº de dançarinos (mín. ${min} · máx. ${max})`, dancarinos.length >= min && dancarinos.length <= max ? 'ok' : 'bloqueio', String(dancarinos.length)));

  if (regra?.paresIguais) {
    const peoes = dancarinos.filter(d => d?.par === 'peao').length, prendas = dancarinos.filter(d => d?.par === 'prenda').length;
    itens.push(item('pares', 'Peões e prendas em número igual', peoes === prendas ? 'ok' : 'bloqueio', `${peoes} + ${prendas}`));
  }

  const maxMusicos = regra?.musicos?.max ?? LIMITES_LISTA.musicos;
  const musicosIncompletos = musicos.map((m, i) => texto(m?.nome, 120) && texto(m?.instrumento, 60) ? null : i + 1).filter(Boolean);
  itens.push(item('qtd_musicos', `Número de músicos (máx. ${maxMusicos})`, musicos.length <= maxMusicos && !musicosIncompletos.length ? 'ok' : 'bloqueio',
    musicosIncompletos.length ? `${musicos.length} · linhas incompletas: ${musicosIncompletos.join(', ')}` : String(musicos.length)));

  const vistos = new Map(), repetidos = new Set();
  for (const d of dancarinos) { const k = normalizarDocumento(d?.documento); if (!k) continue; if (vistos.has(k)) repetidos.add(k); vistos.set(k, d?.nome); }
  itens.push(item('documento_repetido', 'Mesmo documento repetido no grupo', repetidos.size ? 'bloqueio' : 'ok',
    repetidos.size ? [...repetidos].map(k => vistos.get(k)).join(', ') : null));

  // Dançarino em outra inscrição da mesma categoria (outra entidade ou outra modalidade). Só a organização vê onde.
  const conflitos = [];
  for (const d of dancarinos) {
    const lista = contexto.conflitos?.get(normalizarDocumento(d?.documento));
    if (lista?.length) conflitos.push({ nome: d.nome, documento: normalizarDocumento(d.documento), ...(contexto.revelarConflitos ? { em: lista } : {}) });
  }
  itens.push(item('outro_grupo', 'Dançarino inscrito em outro grupo da mesma categoria', conflitos.length ? 'pendencia' : 'ok',
    conflitos.length ? conflitos.map(c => c.nome + (c.em ? ' (também em ' + c.em.map(x => x.entidade).join(', ') + ')' : '')).join('; ') : null, { conflitos }));

  // Autorização do responsável para menores de 18 anos na data de referência.
  // Auditoria geral P1-GERAL-02: sem data de referência válida a idade não pode ser determinada, então ninguém é tratado
  // como adulto: o item fica pendente (permite enviar, impede aprovar) até a organização definir a data.
  const ref = dataValida(contexto.dataReferenciaIdade) ? contexto.dataReferenciaIdade : null;
  const menores = ref ? dancarinos.filter(d => { const i = idadeEm(d?.nascimento, ref); return i != null && i < 18; }) : [];
  const semAutorizacao = menores.filter(d => !contexto.autorizacoes?.has(chaveIdentidade(d)));
  const semReferencia = !ref && dancarinos.length > 0;
  itens.push(item('autorizacao_menor', 'Autorização do responsável (menor de 18)' + (ref ? '' : ' · defina a data de referência'),
    semAutorizacao.length || semReferencia ? 'pendencia' : 'ok',
    semReferencia ? 'Idade indeterminável: a organização precisa definir a data de referência da idade'
      : semAutorizacao.length ? semAutorizacao.map(d => d.nome).join(', ') : (menores.length ? menores.length + ' autorizada(s)' : null),
    { faltando: semAutorizacao.map(d => normalizarDocumento(d.documento)), semReferencia }));

  const pago = ['confirmado', 'isento'].includes(contexto.pagamento), q = contexto.quitacao, falta = pago && q?.falta > 0;
  // Confirmação anterior ao registro do valor: o número é um cálculo, não a prova do que foi recebido.
  const valorPago = q && emReais(q.pago) + (q.reconstruido ? ' (calculado, confira o comprovante)' : '');
  itens.push(item('pagamento', 'Pagamento confirmado pela organização', pago && !falta ? 'ok' : 'pendencia',
    falta ? `pago ${valorPago} de ${emReais(q.devido)}, falta ${emReais(q.falta)}`
      : pago ? (contexto.pagamento === 'isento' ? 'isento' : q?.aMais > 0 ? `pago ${valorPago}, ${emReais(q.aMais)} acima da taxa` : q?.reconstruido ? `pago ${valorPago}` : null)
        : contexto.pagamento === 'comprovante_enviado' ? 'comprovante enviado, aguardando conferência' : 'aguardando comprovante'));

  const bloqueios = itens.filter(i => i.estado === 'bloqueio').length, pendencias = itens.filter(i => i.estado === 'pendencia').length;
  return { itens, bloqueios, pendencias, podeEnviar: bloqueios === 0, podeAprovar: bloqueios === 0 && pendencias === 0 };
}
