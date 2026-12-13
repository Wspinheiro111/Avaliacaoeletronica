// Etapa 6 de deploy/restaurar-backup.sh (auditoria geral P2-GERAL-12): sobe o runtime REAL no banco restaurado, como o
// papel de runtime, e confere o que só o runtime confere. Não grava nada no banco (a transação de escrita é desfeita).
// Entradas (ambiente): W9_RUNTIME_URL (DSN do papel de runtime; o banco é trocado), W9_RESTAURAR_BANCO, W9_SIGNING_KEY,
// W9_RESTAURAR_PROVA e W9_RESTAURAR_INICIO (reauditoria 4: marca gravada pelo administrador no banco restaurado e início
// do postmaster da instância dele; a conexão do runtime precisa ler as duas, senão está noutro banco ou instância).
// Saída: uma linha por verificação; contagens, nunca dados pessoais, senhas ou a chave. Código 0 só com tudo OK.
import { openPostgres } from '../../fase1/src/postgres-db.js';
import { auditarPostgres } from '../../fase1/src/auditar-registros.js';
import { verificarSchemaFase2 } from '../../fase2/src/esquema-pg.js';
import { instalarFase3 } from '../src/esquema.js';
import { criarAppFase3 } from '../src/servidor.js';

const { W9_RUNTIME_URL, W9_RESTAURAR_BANCO, W9_SIGNING_KEY, W9_RESTAURAR_PROVA, W9_RESTAURAR_INICIO } = process.env;
if (!W9_RUNTIME_URL || !/^[a-z_][a-z0-9_]{0,62}$/.test(W9_RESTAURAR_BANCO ?? '') || !W9_SIGNING_KEY || !/^w9-restauracao:[0-9a-f]{32}$/.test(W9_RESTAURAR_PROVA ?? '') || !W9_RESTAURAR_INICIO) {
  console.error('Defina W9_RUNTIME_URL, W9_RESTAURAR_BANCO, W9_SIGNING_KEY, W9_RESTAURAR_PROVA e W9_RESTAURAR_INICIO (use deploy/restaurar-backup.sh)'); process.exit(2);
}
const url = new URL(W9_RUNTIME_URL); url.pathname = '/' + W9_RESTAURAR_BANCO;
let ok = 0, total = 0;
const checa = (nome, cond, detalhe = '') => { total++; if (cond) ok++; console.log('  ' + (cond ? 'OK   ' : 'FALHA') + ' ' + nome + (detalhe ? ' (' + detalhe + ')' : '')); return cond; };
let db, app;
try {
  try { db = openPostgres(url.href); checa('runtime abre o banco: manifesto da fase 1 e acesso do papel conferidos', true); }
  catch (e) { checa('runtime abre o banco: manifesto da fase 1 e acesso do papel conferidos', false, e.code ?? e.message); throw e; }
  const alvo = db.prepare("SELECT current_database() AS banco, shobj_description(oid, 'pg_database') AS prova, pg_postmaster_start_time()::text AS inicio FROM pg_database WHERE datname = current_database()").get();
  if (!checa('runtime conectado ao banco restaurado nesta instância (marca do administrador e início do postmaster)',
    alvo?.banco === W9_RESTAURAR_BANCO && alvo?.prova === W9_RESTAURAR_PROVA && alvo?.inicio === W9_RESTAURAR_INICIO,
    alvo?.prova === W9_RESTAURAR_PROVA ? '' : 'a DSN do runtime aponta para outro banco ou outra instância')) throw Object.assign(new Error('instância ou banco diferente'), { code: 'W9_RESTAURACAO_OUTRA_INSTANCIA' });
  try { verificarSchemaFase2(db); checa('manifesto da fase 2 (w9_fase2)', true); } catch (e) { checa('manifesto da fase 2 (w9_fase2)', false, e.code ?? e.message); }
  let f3 = null;
  try { f3 = instalarFase3(db); checa('manifesto da fase 3 (w9_fase3)', true); } catch (e) { checa('manifesto da fase 3 (w9_fase3)', false, e.code ?? e.message); }
  const a = auditarPostgres(db, W9_SIGNING_KEY);
  checa('assinaturas HMAC de fichas, classificações e manifestos', a.ok && a.falhas.length === 0,
    Object.entries(a.contagens).map(([k, v]) => k + '=' + v).join(' ') + (a.falhas.length ? ' falhas=' + a.falhas.length + ' ex.: ' + a.falhas.slice(0, 3).map(f => f.tipo + ':' + f.motivo).join('; ') : ''));
  // Reauditoria 3: "nenhuma falha" com zero registros assinados não prova a chave. Diz isso explicitamente.
  const assinados = a.contagens.verificadas + a.contagens.classificacoes;
  console.log(assinados > 0 ? `  CHAVE comprovada: ${assinados} registro(s) assinado(s) conferido(s) com a chave informada`
    : '  AVISO chave NÃO comprovada: o banco não tem nenhum registro assinado para conferir a chave informada');
  const n = (s, b = db) => Number(b.prepare(s).get().n);
  checa('usuários, grupos e fichas presentes', true, `usuarios=${n('SELECT count(*) n FROM usuario')} grupos=${n('SELECT count(*) n FROM grupo')} planilhas=${n('SELECT count(*) n FROM planilha')} auditoria=${n('SELECT count(*) n FROM auditoria')}`);
  if (f3) checa('fase 3 legível pelo runtime', true, `inscricoes=${n('SELECT count(*) n FROM f3_inscricao', f3)} historico=${n('SELECT count(*) n FROM f3_historico', f3)} crachas=${n('SELECT count(*) n FROM f3_cracha', f3)} documentos=${n('SELECT count(*) n FROM f3_documento', f3)}`);
  // Escrita: o runtime obtém o escritor único (advisory lock) e a transação é desfeita sem gravar.
  try { db.exec('BEGIN IMMEDIATE'); db.exec('ROLLBACK'); checa('runtime obtém o escritor único (transação desfeita)', true); }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* já encerrada */ } checa('runtime obtém o escritor único (transação desfeita)', false, e.code ?? e.message); }
  // HTTP: o servidor integrado (fases 1, 2 e 3) sobe sobre o banco restaurado, em loopback e porta efêmera.
  ({ app } = criarAppFase3({ db, secret: W9_SIGNING_KEY }));
  await new Promise((res, rej) => { app.once('error', rej); app.listen(0, '127.0.0.1', res); });
  const base = 'http://127.0.0.1:' + app.address().port;
  for (const p of ['/', '/fase3/inscricoes', '/fase3/portaria']) checa('GET ' + p, (await fetch(base + p)).status === 200);
  checa('API da fase 3 sem login recusada', (await fetch(base + '/api/fase3/gestao')).status === 401);
} catch (e) {
  if (!total || ok === total) checa('verificação do runtime', false, e.code ?? e.message);
} finally {
  if (app) await new Promise(r => app.close(r));
  try { db?.close(); } catch { /* já fechado */ }
}
console.log(`  VERIFICACAO RESTAURACAO ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
