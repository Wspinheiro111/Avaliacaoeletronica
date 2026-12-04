// Entidade tradicionalista. Pensado para o Brasil todo e para várias organizações (MTG-RS, outros movimentos), não só RTs do RS.
export const criarEntidade = ({ nome, cidade, regiao, estado, organizacao = 'MTG-RS' }) => {
  const falta = Object.entries({ nome, cidade, regiao, estado }).filter(([, v]) => !v || !String(v).trim()).map(([k]) => k);
  if (falta.length) throw new Error(`entidade sem: ${falta.join(', ')}`);
  return { nome: nome.trim(), cidade: cidade.trim(), regiao: String(regiao).trim(), estado: estado.trim().toUpperCase(), organizacao };
};

// Cabeçalho que vai em toda planilha.
export const cabecalhoPlanilha = (e) => ({ entidade: e.nome, cidade: e.cidade, regiao: e.regiao, estado: e.estado });
