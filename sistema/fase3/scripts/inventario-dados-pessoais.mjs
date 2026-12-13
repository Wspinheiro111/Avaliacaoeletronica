// Inventário de dados pessoais guardados pela fase 3, por evento (reauditoria P2-GERAL-14, parte técnica).
// SOMENTE LEITURA e só contagens: nunca imprime nome, documento, nascimento ou conteúdo de arquivo.
// Serve para a decisão de retenção e descarte (que depende do Will): mostra o que existe, onde, desde quando e quanto.
// Uso: W9_DB=<arquivo.sqlite> node scripts/inventario-dados-pessoais.mjs
//      W9_DB_BACKEND=postgresql W9_PG_DEMO=1 W9_DATABASE_URL=<dsn> node scripts/inventario-dados-pessoais.mjs
// Reauditoria 3: a CLI é de fato somente leitura. SQLite: o arquivo precisa existir e é aberto em modo readOnly (sem
// criar tabela, sem migrar, sem trocar o journal); faltando tabela ou coluna, recusa. PostgreSQL: o runtime abre com os
// manifestos conferidos, o schema w9_fase3 é só verificado (nunca criado) e a leitura roda numa transação de leitura.
import { existsSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { transaction } from '../../fase1/src/fase1-db.js';
import { configuracaoBanco } from '../../fase1/src/configuracao-banco.js';
import { openPostgres } from '../../fase1/src/postgres-db.js';
import { instalarFase3 } from '../src/esquema.js';
import { chaveIdentidade } from '../src/conferencia.js';
import { dancarinosVigentes } from '../src/vigente.js';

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
// Colunas que o inventário lê (conferidas antes, no SQLite).
const COLUNAS = { f3_inscricao: ['id', 'evento_id', 'dados', 'situacao', 'criado_em'], f3_anexo: ['evento_id', 'inscricao_id', 'tipo', 'referencia', 'tamanho', 'removido_em', 'criado_em'],
  f3_substituicao: ['id', 'inscricao_id', 'evento_id', 'situacao', 'sequencia', 'sai_ref', 'entra', 'criado_em'], f3_substituicao_anexo: ['substituicao_id', 'tipo', 'tamanho', 'criado_em'],
  f3_documento_situacao: ['evento_id', 'atualizado_em'], f3_historico: ['evento_id', 'em'], f3_portaria_leitura: ['evento_id', 'em'] };

// Autorizações de menor separadas por estado (reauditoria 3): guardadas (todas), removidas (marcadas pela entidade),
// vigentes (presas à identidade de quem está HOJE na lista vigente do grupo) e obsoletas (não removidas, mas de uma
// identidade que não está mais na lista: nome/nascimento mudou, saiu por substituição, ou referência legada).
function autorizacoes(f3, ev) {
  const all = (sql, ...a) => f3.prepare(sql).all(...a);
  const r = { guardadas: 0, vigentes: 0, obsoletas: 0, removidas: 0, em_pedidos_de_substituicao: { de_quem_esta_na_lista: 0, outras: 0 } };
  const chavesVigentes = new Map();
  const vigentesDe = id => {
    if (!chavesVigentes.has(id)) {
      const ins = f3.prepare('SELECT id, dados FROM f3_inscricao WHERE id=?').get(id);
      chavesVigentes.set(id, new Set(ins ? dancarinosVigentes(f3, ins).map(chaveIdentidade) : []));
    }
    return chavesVigentes.get(id);
  };
  for (const a of all("SELECT inscricao_id, referencia, removido_em FROM f3_anexo WHERE evento_id=? AND tipo='autorizacao_menor'", ev)) {
    r.guardadas++;
    if (a.removido_em) r.removidas++;
    else if (vigentesDe(a.inscricao_id).has(a.referencia)) r.vigentes++;
    else r.obsoletas++;
  }
  for (const a of all("SELECT s.inscricao_id, s.situacao, s.entra FROM f3_substituicao_anexo x JOIN f3_substituicao s ON s.id=x.substituicao_id WHERE s.evento_id=? AND x.tipo='autorizacao_menor'", ev)) {
    const naLista = a.situacao === 'aprovada' && vigentesDe(a.inscricao_id).has(chaveIdentidade(JSON.parse(a.entra)));
    r.em_pedidos_de_substituicao[naLista ? 'de_quem_esta_na_lista' : 'outras']++;
  }
  return r;
}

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
    let dancarinos = 0, musicos = 0;
    for (const r of all("SELECT dados FROM f3_inscricao WHERE evento_id=?", ev)) {
      const d = JSON.parse(r.dados); dancarinos += d.dancarinos?.length ?? 0; musicos += d.musicos?.length ?? 0;
    }
    const situacoes = Object.fromEntries(all('SELECT situacao, count(*) n FROM f3_inscricao WHERE evento_id=? GROUP BY situacao ORDER BY situacao', ev).map(r => [r.situacao, Number(r.n)]));
    const removidos = Number(get('SELECT count(*) n FROM f3_anexo WHERE evento_id=? AND removido_em IS NOT NULL', ev).n);
    return { evento_id: ev, inscricoes: situacoes, pessoas_nas_listas: { dancarinos, musicos }, autorizacoes_de_menor: autorizacoes(f3, ev), anexos_marcados_removidos_mas_guardados: removidos, tabelas };
  });
}

// Abre o banco SEM escrever nada. Recusa (erro com código W9_INVENTARIO_RECUSADO) caminho inexistente e schema incompleto.
export function abrirSomenteLeitura(env = process.env) {
  const recusa = msg => { const e = new Error(msg); e.code = 'W9_INVENTARIO_RECUSADO'; throw e; };
  const c = configuracaoBanco(env);
  if (c.backend === 'postgresql') {
    let db;
    try { db = openPostgres(c.dsn); } catch (e) { recusa('PostgreSQL indisponível ou sem os manifestos esperados: ' + (e.code ?? e.message)); }
    try { return { f3: instalarFase3(db), fechar: () => db.close(), backend: 'postgresql', db }; }
    catch (e) { db.close(); recusa('schema w9_fase3 ausente ou incompleto: ' + (e.code ?? e.message)); }
  }
  if (!c.path || !existsSync(c.path) || !statSync(c.path).isFile()) recusa('arquivo SQLite não existe: ' + c.path);
  const db = new DatabaseSync(c.path, { readOnly: true });
  try {
    const tem = t => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    const faltam = Object.keys(CATEGORIAS).filter(t => !tem(t));
    if (faltam.length) recusa('schema da fase 3 incompleto: faltam ' + faltam.join(', '));
    for (const [t, cols] of Object.entries(COLUNAS)) {
      const existentes = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(x => x.name));
      const sem = cols.filter(x => !existentes.has(x));
      if (sem.length) recusa(`schema da fase 3 incompleto: ${t} sem ${sem.join(', ')}`);
    }
  } catch (e) { db.close(); throw e; }
  return { f3: db, fechar: () => db.close(), backend: 'sqlite', db };
}

export function inventarioSomenteLeitura(env = process.env) {
  const { f3, fechar, backend, db } = abrirSomenteLeitura(env);
  try {
    return backend === 'postgresql' ? transaction(db, () => inventarioDadosPessoais(f3), { leitura: true }) : inventarioDadosPessoais(f3);
  } finally { fechar(); }
}

if (process.argv[1]?.endsWith('inventario-dados-pessoais.mjs')) {
  try {
    console.log(JSON.stringify(inventarioSomenteLeitura(process.env), null, 2));
  } catch (e) {
    console.error('Inventário recusado: ' + e.message); process.exit(1);
  }
}
