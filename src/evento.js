// Quesitos e quantos avaliadores cada um tem no evento. Pode subir ou descer até perto do dia, sem perder notas.
export const QUESITOS = ['correcao', 'interpretacao', 'harmonia'];
export const MAX_AVALIADORES = 5;

export const criarEvento = ({ nome, tipo = 'rodeio', avaliadores = {}, promotora, cidade, regiao, mtg, estado, arredondamento = 'truncar' }) => {
  if (!['truncar', 'arredondar'].includes(arredondamento)) throw new Error("arredondamento deve ser 'truncar' ou 'arredondar'");
  const falta = Object.entries({ nome, promotora, cidade, regiao, mtg, estado }).filter(([, v]) => !v || !String(v).trim()).map(([k]) => k);
  if (falta.length) throw new Error(`evento sem: ${falta.join(', ')}`);
  const n = Object.fromEntries(QUESITOS.map((q) => [q, avaliadores[q] ?? 1]));
  for (const q of QUESITOS) validarQtd(n[q]);
  return { nome, tipo, promotora, cidade, regiao, mtg, estado: estado.toUpperCase(), arredondamento, avaliadores: n, notas: {} }; // notas[grupo][quesito][slot] = [d1,d2,d3]
};

const validarQtd = (n) => {
  if (!Number.isInteger(n) || n < 1 || n > MAX_AVALIADORES) throw new Error(`avaliadores deve ser de 1 a ${MAX_AVALIADORES}`);
};

// Muda a quantidade. Aumentar abre vagas novas; diminuir tira as vagas do fim, mas as notas já lançadas ficam guardadas
// (ficam fora da apuração) e voltam se a quantidade subir de novo.
export const definirAvaliadores = (evento, quesito, qtd) => {
  validarQtd(qtd);
  return { ...evento, avaliadores: { ...evento.avaliadores, [quesito]: qtd } };
};

export const notasAtivas = (evento, grupo, quesito) =>
  (evento.notas[grupo]?.[quesito] ?? []).slice(0, evento.avaliadores[quesito]).filter(Boolean);

// Dados do evento que vão no cabeçalho de toda planilha (junto com os da entidade do grupo).
export const cabecalhoEvento = (e) => ({ evento: e.nome, promotora: e.promotora, cidade: e.cidade, regiao: e.regiao, mtg: e.mtg, estado: e.estado });
