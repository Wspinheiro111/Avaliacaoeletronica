// Inventário de dados pessoais guardados pela fase 3, por evento (reauditoria P2-GERAL-14, parte técnica).
// SOMENTE LEITURA e só contagens: nunca imprime nome, documento, nascimento ou conteúdo de arquivo.
// Serve para a decisão de retenção e descarte (que depende do Will): mostra o que existe, onde, desde quando e quanto.
// Uso: W9_DB=<arquivo.sqlite> node scripts/inventario-dados-pessoais.mjs
//      W9_DB_BACKEND=postgresql W9_PG_DEMO=1 W9_DATABASE_URL=<dsn> node scripts/inventario-dados-pessoais.mjs
import { openConfiguredDb } from '../../fase1/src/fase1-db.js';
import { instalarFase3 } from '../src/esquema.js';

// Categoria de dado pessoal de cada tabela (o mesmo mapa vai em docs/W9-FASE3-DADOS-PESSOAIS.md).
export const CATEGORIAS = {
  f3_entidade: 'contato da entidade (nome, cidade, região)',
  f3_inscricao: 'lista de dançarinos e músicos: nome, par, nascimento, documento (JSON em dados)',
  f3_anexo: 'autorizações de menor e comprovantes de pagamento (arquivos)',
  f3_documento: 'cartões tradicionalistas (arquivos), nº no MTG',
  f3_documento_situacao: 'situação do cartão por dançarino (chave de identidade)',
  f3_substituicao: 'pedido de substituição: dados de quem sai e de quem entra',
  f3_substituicao_anexo: 'anexos do pedido de substituição (arquivos)',
  f3_cracha: 'crachás: nome e referência da pessoa',
  f3_portaria_leitura: 'leituras de crachá na portaria',
  f3_portaria_divergencia: 'divergências da portaria (pessoa, motivo)',
  f3_historico: 'trilha de auditoria das inscrições (pode citar documento e nomes)',
};
const ARQUIVOS = new Set(['f3_anexo', 'f3_documento', 'f3_substituicao_anexo']);

export function inventarioDadosPessoais(f3) {
  const get = (sql, ...a) => f3.prepare(sql).get(...a), all = (sql, ...a) => f3.prepare(sql).all(...a);
  const eventos = all('SELECT DISTINCT evento_id FROM f3_inscricao UNION SELECT DISTINCT evento_id FROM f3_entidade ORDER BY 1').map(r => r.evento_id);
  return eventos.map(ev => {
    const tabelas = Object.keys(CATEGORIAS).map(t => {
      const col = ['f3_historico', 'f3_portaria_leitura'].includes(t) ? 'x.em' : t === 'f3_documento_situacao' ? 'x.atualizado_em' : 'x.criado_em';
      // f3_substituicao_anexo não tem evento_id: o evento vem do pedido.
      const de = t === 'f3_substituicao_anexo' ? 'f3_substituicao_anexo x JOIN f3_substituicao s ON s.id=x.substituicao_id WHERE s.evento_id=?' : t + ' x WHERE x.evento_id=?';
      const r = get(`SELECT count(*) n, min(${col}) desde, max(${col}) ate${ARQUIVOS.has(t) ? ', coalesce(sum(x.tamanho),0) bytes' : ''} FROM ${de}`, ev);
      return { tabela: t, categoria: CATEGORIAS[t], linhas: Number(r.n), desde: r.desde ?? null, ate: r.ate ?? null, ...(ARQUIVOS.has(t) ? { bytes: Number(r.bytes) } : {}) };
    });
    let dancarinos = 0, musicos = 0, menores = 0;
    for (const r of all("SELECT dados FROM f3_inscricao WHERE evento_id=?", ev)) {
      const d = JSON.parse(r.dados); dancarinos += d.dancarinos?.length ?? 0; musicos += d.musicos?.length ?? 0;
    }
    menores = Number(get("SELECT count(*) n FROM f3_anexo WHERE evento_id=? AND tipo='autorizacao_menor' AND removido_em IS NULL", ev).n);
    const situacoes = Object.fromEntries(all('SELECT situacao, count(*) n FROM f3_inscricao WHERE evento_id=? GROUP BY situacao ORDER BY situacao', ev).map(r => [r.situacao, Number(r.n)]));
    const removidos = Number(get('SELECT count(*) n FROM f3_anexo WHERE evento_id=? AND removido_em IS NOT NULL', ev).n);
    return { evento_id: ev, inscricoes: situacoes, pessoas_nas_listas: { dancarinos, musicos }, autorizacoes_de_menor_vigentes: menores, anexos_marcados_removidos_mas_guardados: removidos, tabelas };
  });
}

if (process.argv[1]?.endsWith('inventario-dados-pessoais.mjs')) {
  const db = openConfiguredDb(process.env);
  try { console.log(JSON.stringify(inventarioDadosPessoais(instalarFase3(db)), null, 2)); } finally { db.close(); }
}
