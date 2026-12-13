// P2-GERAL-12: backup oficial (deploy/fazer-backup.sh) e recuperação oficial (deploy/restaurar-backup.sh) ponta a ponta
// em PostgreSQL 16 DESCARTÁVEL, com o runtime real subindo no banco restaurado. Só roda com W9_FASE3_PG=1.
//   W9_FASE3_PG=1 node --test test/restauracao.e2e.mjs      (incluído em npm run test:postgres)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, truncateSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { iniciar, PDF, EM_PG, comIdentidade } from './apoio.js';
import { SEGREDO, pins, configRodeio, novaApresentacao, enviar } from '../../fase2/test/apoio.js';

const FAZER = fileURLToPath(new URL('../deploy/fazer-backup.sh', import.meta.url));
const RESTAURAR = fileURLToPath(new URL('../deploy/restaurar-backup.sh', import.meta.url));
const psql = (db, sql) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8' }).trim();
const existe = db => psql('postgres', `SELECT count(*) FROM pg_database WHERE datname='${db}'`) === '1';

async function cenario(t, { assinadas = true } = {}) {
  // Limpeza registrada ANTES do ambiente: os bancos restaurados (que têm GRANT ao papel de runtime de teste) saem antes
  // de o ambiente remover o papel e os schemas.
  const dir = mkdtempSync(join(tmpdir(), 'w9-rest-')), bancos = [];
  t.after(() => { rmSync(dir, { recursive: true, force: true }); for (const b of bancos) psql('postgres', `DROP DATABASE IF EXISTS ${b} WITH (FORCE)`); });
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício restauração');
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: a.inscricao.id }, env.coord);
  // Fichas ASSINADAS da fase 1 (manifesto fechado + envio de música e indumentária), para que a auditoria HMAC da
  // etapa 6 tenha o que conferir e a chave errada seja de fato detectada.
  if (assinadas) {
    const tokens = { coord: env.coord };
    for (const [l, p] of [['musica', pins[5]], ['indumentaria', pins[8]]]) tokens[l] = (await env.req('/api/login', 'POST', { evento: 'demo', login: l, pin: p })).dados.token;
    const f2 = { req: (c, m, b, tk) => env.req(c, m, b ?? undefined, tk), tokens };
    assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.coord)).status, 200);
    const m = await novaApresentacao(f2, 'Grupo fictício restauração');
    for (const s of m.esperado.filter(x => x.quesito === 'musica' || x.quesito === 'indumentaria')) await enviar(f2, m, s);
  }
  const origem = new URL(env.amb.dsn).pathname.slice(1);
  const backup = (pasta = dir) => {
    const r = spawnSync(FAZER, [pasta], { encoding: 'utf8', env: { ...process.env, PGDATABASE: origem } });
    assert.equal(r.status, 0, r.stderr); t.diagnostic(r.stdout.trim());
    const base = readdirSync(pasta).find(f => f.endsWith('.dump')).slice(0, -5);
    return { dump: join(pasta, base + '.dump'), inv: join(pasta, base + '.inventario'), soma: join(pasta, base + '.sha256') };
  };
  const restaurar = (dump, { banco, chave = SEGREDO, emergencial = false, papel = env.amb.papel.user } = {}) => {
    // Só os bancos criados aqui são removidos no fim; um nome passado pelo teste (ex.: o de origem) nunca é removido.
    if (!banco) { banco = 'w9_test_rest' + randomBytes(3).toString('hex'); bancos.push(banco); }
    const r = spawnSync(RESTAURAR, [...(emergencial ? ['--emergencial'] : []), dump, banco], { encoding: 'utf8', env: { ...process.env,
      W9_RUNTIME_ROLE: papel, W9_RUNTIME_URL: env.amb.dsn, W9_SIGNING_KEY: chave } });
    return { ...r, banco, saida: r.stdout + r.stderr };
  };
  // Cópia de um backup noutra pasta (mesmo nome-base), com o dump, o inventário e o manifesto escolhidos pelo teste.
  let copias = 0;
  const copia = (b, { dump = b.dump, inv = b.inv, manifesto = 'completo' } = {}) => {
    const pasta = join(dir, 'c' + ++copias); execFileSync('mkdir', [pasta]);
    const nome = b.dump.split('/').pop().slice(0, -5), d = join(pasta, nome + '.dump');
    writeFileSync(d, readFileSync(dump));
    if (inv) writeFileSync(join(pasta, nome + '.inventario'), readFileSync(inv));
    if (manifesto === 'original') writeFileSync(join(pasta, nome + '.sha256'), readFileSync(b.soma));
    else if (manifesto === 'so-dump') writeFileSync(join(pasta, nome + '.sha256'), readFileSync(b.soma, 'utf8').split('\n').filter(l => l.endsWith('.dump')).join('\n') + '\n');
    else if (manifesto === 'completo') execFileSync('sh', ['-c', `cd "${pasta}" && sha256sum ${inv ? `"${nome}.dump" "${nome}.inventario"` : `"${nome}.dump"`} > "${nome}.sha256"`]);
    return d;
  };
  return { env, a, dir, origem, backup, restaurar, copia };
}

test('P2-GERAL-12: backup com inventário no mesmo snapshot e restauração oficial em banco novo, conferida até o runtime', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { env, a, origem, backup, restaurar } = await cenario(t);
  // Um anexo e um cartão gravados para que a etapa 5 confira sha256 de conteúdo real.
  const id = a.inscricao.id;
  const r0 = await env.req('/api/fase3/inscricoes/' + id + '/documentos/cartao_tradicionalista', 'POST', await comIdentidade(env, id, { referencia: a.inscricao.dados.dancarinos[0].documento, numero_mtg: 'MTG-9', nome: 'c.pdf', mime: 'application/pdf', conteudo: PDF, versao: 0 }, a.token), a.token);
  assert.equal(r0.status, 201);
  const b = backup();
  assert.equal(statSync(b.dump).mode & 0o777, 0o600);
  const inv = readFileSync(b.inv, 'utf8');
  assert.match(inv, /^formato\|w9-inventario-v1$/m); assert.match(inv, /^tabela\|w9_fase3\.f3_inscricao\|\d+\|[0-9a-f]{32}$/m);
  assert.match(inv, /^tabela\|w9_avaliacao\.planilha\|/m); assert.match(inv, /^gatilhos\|w9_fase3\|[1-9]\d*$/m);
  const r = restaurar(b.dump);
  t.diagnostic(r.saida.trim());
  assert.equal(r.status, 0, r.saida);
  for (const n of [1, 2, 3, 4, 5, 6, 7]) assert.match(r.stdout, new RegExp('^\\[' + n + '/7\\]', 'm'));
  assert.match(r.stdout, /inventário idêntico ao do backup/);
  assert.match(r.stdout, /OK +assinaturas HMAC/); assert.match(r.stdout, /OK +manifesto da fase 3/);
  assert.match(r.stdout, /OK +runtime obtém o escritor único/); assert.match(r.stdout, /RESTAURAÇÃO CONFERIDA \(certificada/);
  assert.match(r.stdout, /^Modo: certificado$/m); assert.match(r.stdout, /manifesto sha256 conferido/);
  assert.match(r.stdout, /CHAVE comprovada: [1-9]\d* registro/); assert.match(r.stdout, /Chave de assinatura: comprovada/);
  assert.doesNotMatch(r.saida, new RegExp(SEGREDO));
  assert.match(r.stdout, /enviadas=([1-9]\d*) verificadas=\1 /); assert.match(r.stdout, /[1-9]\d* arquivo\(s\) conferido\(s\)/); assert.doesNotMatch(r.saida, /password|senha=/i);
  // O banco de origem não foi tocado e o restaurado tem os mesmos dados (independente da comparação do script).
  const conta = db => psql(db, 'SELECT (SELECT count(*) FROM w9_fase3.f3_cracha) || \',\' || (SELECT count(*) FROM w9_fase3.f3_documento) || \',\' || (SELECT count(*) FROM w9_avaliacao.planilha)');
  assert.equal(conta(r.banco), conta(origem));
  // Imutabilidade preservada no banco restaurado.
  assert.throws(() => psql(r.banco, `UPDATE w9_fase3.f3_inscricao SET mensagem='x' WHERE situacao='aprovada'`), /aprovada é imutável/);
});

test('P2-GERAL-12: a recuperação recusa dump corrompido, banco existente, inventário divergente, gatilho desabilitado e chave errada', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { dir, origem, backup, restaurar, copia } = await cenario(t);
  const b = backup();
  // 1) Dump truncado: com o manifesto, o sha256 acusa; em modo emergencial (sem manifesto), o pg_restore recusa.
  let d = copia(b, { manifesto: 'original' }); truncateSync(d, Math.floor(statSync(d).size / 2));
  let r = restaurar(d);
  assert.equal(r.status, 1); assert.match(r.saida, /FALHA na etapa 1: sha256 do dump não confere/); assert.match(r.saida, /NÃO liberar/); assert.equal(existe(r.banco), false);
  d = copia(b, { inv: null, manifesto: null }); truncateSync(d, Math.floor(statSync(d).size / 2));
  r = restaurar(d, { emergencial: true });
  assert.equal(r.status, 1); assert.match(r.saida, /FALHA na etapa [12]: pg_restore/); assert.equal(existe(r.banco), false);
  d = copia(b, { manifesto: 'original' }); writeFileSync(d, Buffer.concat([readFileSync(d), Buffer.from('x')]));
  r = restaurar(d);
  assert.match(r.saida, /FALHA na etapa 1: sha256 do dump não confere/); assert.equal(existe(r.banco), false);
  // 2) Banco de destino que já existe (por exemplo, o próprio banco em operação): recusado antes de qualquer escrita.
  r = restaurar(b.dump, { banco: origem });
  assert.match(r.saida, /FALHA na etapa 2: banco .* já existe/);
  // 3) Inventário divergente (cópia de inventário de outro momento, com manifesto recalculado): recusado na etapa 4.
  const invRuim = join(dir, 'inv-ruim'); writeFileSync(invRuim, readFileSync(b.inv, 'utf8').replace(/^(tabela\|w9_fase3\.f3_cracha\|)(\d+)/m, (_, p, n) => p + (Number(n) + 1)));
  r = restaurar(copia(b, { inv: invRuim }));
  assert.match(r.saida, /FALHA na etapa 4: inventário diverge do backup/); assert.match(r.saida, /f3_cracha/);
  // 4) Chave de assinatura errada: o runtime sobe, mas a auditoria HMAC falha na etapa 6.
  r = restaurar(b.dump, { chave: randomBytes(32).toString('hex') });
  assert.match(r.saida, /FALHA {1,}assinaturas HMAC/); assert.match(r.saida, /FALHA na etapa 6/);
  // 5) Backup feito com um gatilho de imutabilidade desabilitado: a restauração acusa na etapa 4.
  psql(origem, 'ALTER TABLE w9_fase3.f3_historico DISABLE TRIGGER USER');
  let b2;
  try { const p = join(dir, 'g'); execFileSync('mkdir', [p]); b2 = backup(p); }
  finally { psql(origem, 'ALTER TABLE w9_fase3.f3_historico ENABLE TRIGGER USER'); }
  r = restaurar(b2.dump);
  assert.match(r.saida, /FALHA na etapa 4: \d+ gatilho\(s\) desabilitado\(s\)/);
});

test('P2-GERAL-12 (rodada 3): recuperação CERTIFICADA exige manifesto completo e inventário; arquivos trocados e papel errado são recusados', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { env, dir, backup, restaurar, copia } = await cenario(t);
  const b = backup();
  // Outro backup (depois de uma mudança), na mesma pasta-base de nome, para trocar arquivos entre os dois.
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: (await env.aprovada('CTG fictício troca')).inscricao.id }, env.coord);
  const p2 = join(dir, 'b2'); execFileSync('mkdir', [p2]); const outro = backup(p2);
  const casos = [
    ['sem manifesto', copia(b, { manifesto: null }), /FALHA na etapa 1: manifesto .* ausente/],
    ['sem inventário', copia(b, { inv: null, manifesto: 'original' }), /FALHA na etapa 1: inventário .* listado no manifesto não existe/],
    ['manifesto incompleto (só o dump)', copia(b, { manifesto: 'so-dump' }), /FALHA na etapa 1: manifesto .* incompleto/],
    ['dump trocado pelo de outro backup', copia(b, { dump: outro.dump, manifesto: 'original' }), /FALHA na etapa 1: sha256 do dump não confere/],
    ['inventário trocado pelo de outro backup', copia(b, { inv: outro.inv, manifesto: 'original' }), /FALHA na etapa 1: sha256 do inventário não confere/],
  ];
  for (const [nome, dump, re] of casos) {
    const r = restaurar(dump);
    assert.equal(r.status, 1, nome + ': ' + r.saida); assert.match(r.saida, re, nome); assert.equal(existe(r.banco), false, nome + ': nenhum banco criado');
  }
  // W9_RUNTIME_ROLE diferente do usuário da DSN de runtime.
  const r = restaurar(b.dump, { papel: process.env.PGUSER ?? 'postgres' });
  assert.equal(r.status, 1); assert.match(r.saida, /FALHA na etapa 2: W9_RUNTIME_ROLE .* não é o usuário da DSN/);
});

test('P2-GERAL-12 (rodada 3): modo EMERGENCIAL restaura sem manifesto e sem inventário, mas nunca como certificado (código 10)', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { backup, restaurar, copia } = await cenario(t);
  const b = backup();
  const d = copia(b, { inv: null, manifesto: null });
  let r = restaurar(d);
  assert.equal(r.status, 1); assert.match(r.saida, /manifesto .* ausente/);
  r = restaurar(d, { emergencial: true });
  t.diagnostic(r.saida.trim());
  assert.equal(r.status, 10, r.saida); assert.match(r.stdout, /^Modo: emergencial$/m);
  assert.match(r.stdout, /RESTAURAÇÃO EMERGENCIAL NÃO CERTIFICADA/); assert.doesNotMatch(r.stdout, /RESTAURAÇÃO CONFERIDA/);
  assert.match(r.stdout, /sem manifesto/); assert.match(r.stdout, /sem inventário/);
  assert.equal(existe(r.banco), true, 'o banco emergencial existe para decisão do responsável');
});

test('P2-GERAL-12 (rodada 3): banco sem nenhum registro assinado: restauração conferida, mas a chave NÃO é dada como comprovada', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { backup, restaurar } = await cenario(t, { assinadas: false });
  const r = restaurar(backup().dump);
  assert.equal(r.status, 0, r.saida);
  assert.match(r.stdout, /enviadas=0 /); assert.match(r.stdout, /AVISO chave NÃO comprovada/);
  assert.match(r.stdout, /Chave de assinatura: NÃO comprovada: nenhum registro assinado/); assert.doesNotMatch(r.stdout, /CHAVE comprovada/);
});
