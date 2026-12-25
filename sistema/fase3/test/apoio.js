// Ambiente sintético da fase 3. Reaproveita o banco de teste da fase 2 (fase 1 semeada com dados fictícios)
// e monta fase 1 + fase 2 + fase 3 como o ponto de entrada src/servidor.js. Nada real.
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { passwordHash } from '../../fase1/src/fase1-db.js';
import { criarBanco, fecharServidor, SEGREDO, pins } from '../../fase2/test/apoio.js';
import { criarAppFase3 } from '../src/servidor.js';
import { instalarFase3, TABELAS } from '../src/esquema.js';
import { adaptadorPg } from '../src/esquema-pg.js';
import { PDF_VALIDO, PNG_VALIDO, JPEG_VALIDO } from './arquivos-sinteticos.js';

// W9_FASE3_PG=1 (com W9_PG_TEST_DISPOSABLE=1 e PG* de um banco w9_test_*): os MESMOS testes rodam sobre o runtime
// PostgreSQL da fase 1 com o schema w9_fase3 (npm run test:postgres). Cada teste ganha um banco recém-importado.
export const EM_PG = process.env.W9_FASE3_PG === '1';

// Acesso direto ao banco nos testes de gatilho: no PostgreSQL roda como PROPRIETÁRIO via psql (as regras valem até para ele)
// e devolve a mensagem do gatilho; o runtime, que só recebe o código do erro, é exercitado pelas rotas.
function bancoProprietario(runtime) {
  const { qualificar } = adaptadorPg(TABELAS);
  // Arquivo (Buffer) vai em base64, como no adaptador do runtime (coluna conteudo é TEXT base64 no PostgreSQL).
  const lit = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : v instanceof Uint8Array ? "'" + Buffer.from(v).toString('base64') + "'" : "'" + String(v).replaceAll("'", "''") + "'";
  const executar = (sql, params, linhas) => {
    let i = 0; const corpo = qualificar(sql).replace(/\?/g, () => lit(params[i++]));
    const comando = 'SET search_path = w9_avaliacao, pg_catalog; ' + (linhas ? `SELECT coalesce(jsonb_agg(x), '[]') FROM (${corpo}) x` : corpo);
    try {
      const out = execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', comando], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      return linhas ? JSON.parse(out) : { changes: null };
    } catch (e) { throw Object.assign(new Error(String(e.stderr || e.message)), { code: 'PG' }); }
  };
  return new Proxy(runtime, { get(alvo, prop) {
    if (prop === 'prepare') return sql => ({ run: (...a) => executar(sql, a, false), get: (...a) => executar(sql, a, true)[0], all: (...a) => executar(sql, a, true) });
    const v = alvo[prop]; return typeof v === 'function' ? v.bind(alvo) : v;
  } });
}

async function abrirBanco(t) {
  if (!EM_PG) return criarBanco(t, { fecharAoFinal: false });
  const { prepararPostgres } = await import('../scripts/fixture-postgres-fase3.mjs');
  const { openPostgres } = await import('../../fase1/src/postgres-db.js');
  const amb = prepararPostgres();
  const dir = mkdtempSync(join(tmpdir(), 'w9-f3pg-'));
  try { return { db: openPostgres(amb.dsn), dir, amb }; } catch (e) { amb.limpar(); throw e; }
}

export const PIN_COORD = pins[2];
// P2-GERAL-09: desfazer, trocar e reiniciar exigem um segundo coordenador (dados fictícios, só nos testes).
export const SEGUNDO = { login: 'coord2', pin: '864209' };
export const AGORA_INICIAL = Date.parse('2026-12-10T12:00:00-03:00');

// Configuração de exemplo: valores fictícios, como no protótipo da tela 17.
export const configExemplo = (extra = {}) => ({
  esquema: 1,
  prazos: { inscricao: '2026-12-20T23:59:00-03:00', substituicao: '2026-12-28T23:59:00-03:00', pesquisaIndumentaria: '2027-01-05T23:59:00-03:00', sorteio: '2027-01-07T19:00:00-03:00' },
  dataReferenciaIdade: '2026-01-01',
  taxas: { grupo: 30000, porDancarino: 2000 },
  modalidades: [
    { id: 'dancas_tradicionais', categorias: ['juvenil', 'adulta'], dancarinos: { min: 4, max: 32 }, musicos: { max: 8 }, paresIguais: true },
    { id: 'entrada_saida', categorias: ['adulta'], dancarinos: { min: 2, max: 40 }, musicos: { max: 8 }, paresIguais: false },
  ],
  ...extra,
});

let seq = 0;
// Dançarinos fictícios: nomes e documentos gerados, nenhum dado real.
export const dancarino = (n, { par = n % 2 ? 'peao' : 'prenda', nascimento = '1998-03-12', documento } = {}) =>
  ({ nome: 'Dançarino fictício ' + n, par, nascimento, documento: documento ?? 'DOC' + String(n).padStart(5, '0') });
export const dadosValidos = (qtd = 4, base = 1) => ({
  patrao: { nome: 'Patrão fictício' }, instrutor: { nome: 'Instrutor fictício' },
  dancarinos: Array.from({ length: qtd }, (_, i) => dancarino(base + i)), musicos: [{ nome: 'Gaiteiro fictício', instrumento: 'gaita' }],
});
// Reauditoria P2-GERAL-10: arquivos estruturalmente válidos (o servidor agora confere a estrutura, não só o prefixo).
// Reauditoria 3, P2-GERAL-08: envio e devolução de cartão exigem a identidade que a tela mostrou. Lê os itens como a
// tela faz e acrescenta a `identidade` do dançarino ao corpo (ou um valor que não confere, se ele não estiver na lista).
export async function comIdentidade(env, inscricaoId, corpo, token) {
  const r = await env.req('/api/fase3/inscricoes/' + inscricaoId + '/documentos', 'GET', undefined, token);
  const ref = String(corpo.referencia).replace(/[^0-9a-z]/gi, '').toUpperCase();
  return { ...corpo, identidade: r.dados?.itens?.find(x => x.referencia === ref)?.identidade ?? 'nao-listado' };
}
export const PDF = PDF_VALIDO.toString('base64');
export const PNG = PNG_VALIDO.toString('base64');
export const JPEG = JPEG_VALIDO.toString('base64');

export async function iniciar(t) {
  const { db: bruto, dir, amb } = await abrirBanco(t);
  const relogio = { agora: AGORA_INICIAL };
  const { app } = criarAppFase3({ db: bruto, secret: SEGREDO, intervaloMs: 40, relogio: () => relogio.agora });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await fecharServidor(app);
    try { if (bruto.isOpen !== false) bruto.close(); } finally { rmSync(dir, { recursive: true, force: true }); amb?.limpar(); }
  });
  const db = EM_PG ? bancoProprietario(instalarFase3(bruto)) : bruto;
  const base = 'http://127.0.0.1:' + app.address().port;
  const req = async (caminho, metodo = 'GET', corpo, token) => {
    const r = await fetch(base + caminho, { method: metodo, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}) });
    const buf = Buffer.from(await r.arrayBuffer()); let dados; try { dados = JSON.parse(buf.toString()); } catch { dados = buf; }
    return { status: r.status, dados, headers: r.headers };
  };
  const login = async (login, pin) => {
    const r = await req('/api/login', 'POST', { evento: 'demo', login, pin });
    if (r.status !== 200) throw Error('login ' + login + ': ' + JSON.stringify(r.dados));
    return r.dados.token;
  };
  const coord = await login('coord', PIN_COORD);
  const evento = db.prepare("SELECT evento_id FROM usuario WHERE login='coord'").all()[0].evento_id;
  db.prepare('INSERT INTO usuario(id,evento_id,nome,login,hash,perfil,quesito) VALUES(?,?,?,?,?,?,NULL)')
    .run('coord2-' + randomBytes(4).toString('hex'), evento, 'Segunda coordenadora fictícia', SEGUNDO.login, passwordHash(SEGUNDO.pin), 'coordenador');
  // Abre inscrições e cria uma entidade; devolve o token da entidade.
  const abrir = async (config = configExemplo()) => { const r = await req('/api/fase3/config', 'PUT', { versao: 0, config }, coord); if (r.status !== 200) throw Error(JSON.stringify(r.dados)); return r.dados; };
  const novaEntidade = async (nome = 'CTG fictício ' + (++seq), conta = 'ctg' + seq + 'x', regiao = '7ª RT') => {
    const r = await req('/api/fase3/entidades', 'POST', { nome, cidade: 'Cidade fictícia', regiao, estado: 'RS', login: conta }, coord);
    if (r.status !== 201) throw Error(JSON.stringify(r.dados));
    return { ...r.dados, conta, token: await login(conta, r.dados.pin) };
  };
  // Etapa 3B: entidade nova com inscrição APROVADA (dados válidos, pagamento confirmado). Documentos únicos por entidade.
  let docBase = 1000;
  const aprovada = async (nome, regiao = '7ª RT', modalidade = 'dancas_tradicionais', categoria = 'adulta') => {
    const conta = 'apr' + (++seq) + 'x', e = await novaEntidade(nome, conta, regiao);
    let r = await req('/api/fase3/inscricoes', 'POST', { modalidade, categoria }, e.token); let i = r.dados;
    r = await req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados: dadosValidos(4, docBase), versao: i.versao }, e.token); i = r.dados; docBase += 10;
    r = await req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token); i = r.dados;
    r = await req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, coord); i = r.dados;
    r = await req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, coord);
    if (r.status !== 200) throw Error('aprovar: ' + JSON.stringify(r.dados));
    return { ...e, inscricao: r.dados };
  };
  return { db, app, base, req, login, coord, relogio, abrir, novaEntidade, aprovada, amb };
}
