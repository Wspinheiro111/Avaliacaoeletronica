import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { descontoPorQuantidades } from './apuracao.js';

const r3 = (x) => Math.round((x + Number.EPSILON) * 1000) / 1000;

// Planilha de Correção de uma dança, preenchida por um avaliador.
// itens: [{ item, quantidades: { '0.05': 2 }, descritivo }] — descritivo é obrigatório em todo desconto (regra do Will).
export const criarPlanilhaCorrecao = ({ cabecalho, grupo, danca, avaliador, itens }) => {
  const semDescritivo = itens.filter((i) => descontoPorQuantidades(i.quantidades ?? {}) > 0 && !String(i.descritivo ?? '').trim());
  const descontos = r3(itens.reduce((s, i) => s + descontoPorQuantidades(i.quantidades ?? {}), 0));
  return { tipo: 'correcao', cabecalho, grupo, danca, avaliador, itens, descontos, nota: r3(Math.max(0, 3 - descontos)),
    pendencias: semDescritivo.map((i) => i.item), assinatura: null };
};

const conteudo = (p) => JSON.stringify({ tipo: p.tipo, cabecalho: p.cabecalho, grupo: p.grupo, danca: p.danca, avaliador: p.avaliador,
  itens: p.itens, descontos: p.descontos, nota: p.nota });

// Assinatura digital: trava a nota ao enviar, com nome e horário. A chave fica no servidor; o QR leva só o código.
export const assinar = (p, { chave, agora = new Date() }) => {
  if (p.assinatura) throw new Error('planilha já assinada');
  if (p.pendencias.length) throw new Error(`descritivo obrigatório em: ${p.pendencias.join(', ')}`);
  const assinadoEm = agora.toISOString();
  const codigo = createHmac('sha256', chave).update(conteudo(p) + '|' + p.avaliador.nome + '|' + assinadoEm).digest('hex');
  return Object.freeze({ ...p, assinatura: Object.freeze({ nome: p.avaliador.nome, assinadoEm, codigo }) });
};

// Confere que a planilha (impressa ou guardada) não foi alterada depois de assinada.
export const verificar = (p, chave) => {
  if (!p.assinatura) return false;
  const esperado = createHmac('sha256', chave).update(conteudo(p) + '|' + p.assinatura.nome + '|' + p.assinatura.assinadoEm).digest();
  const dado = Buffer.from(p.assinatura.codigo, 'hex');
  return dado.length === esperado.length && timingSafeEqual(dado, esperado);
};

// Texto que vai dentro do QR da planilha impressa: link curto com o código; o servidor responde se confere.
export const payloadQR = (p, baseUrl) => `${baseUrl}/verificar/${p.assinatura.codigo.slice(0, 32)}`;
export const impressaoDigital = (p) => createHash('sha256').update(conteudo(p)).digest('hex').slice(0, 16);

// Regulamento versionado por organização (preparado, ainda não usado): cada evento aponta para uma versão.
export const regulamento = ({ organizacao, ano, versao, regras }) => Object.freeze({ organizacao, ano, versao, regras });
