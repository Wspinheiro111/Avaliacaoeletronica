// P2-GERAL-12: backup oficial (deploy/fazer-backup.sh) e recuperação oficial (deploy/restaurar-backup.sh) ponta a ponta
// em PostgreSQL 16 DESCARTÁVEL, com o runtime real subindo no banco restaurado. Só roda com W9_FASE3_PG=1.
//   W9_FASE3_PG=1 node --test test/restauracao.e2e.mjs      (incluído em npm run test:postgres)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync, symlinkSync, writeFileSync, truncateSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { iniciarSegundaInstancia } from './instancia-pg.js';
import { iniciar, PDF, EM_PG, comIdentidade } from './apoio.js';
import { SEGREDO, pins, configRodeio, novaApresentacao, enviar } from '../../fase2/test/apoio.js';
import { ate, sessaoPsql } from '../../fase2/test/disputa-pg.js';

const FAZER = fileURLToPath(new URL('../deploy/fazer-backup.sh', import.meta.url));
const RESTAURAR = fileURLToPath(new URL('../deploy/restaurar-backup.sh', import.meta.url));
const TROCAR = fileURLToPath(new URL('../deploy/trocar-banco.sh', import.meta.url));
const SISTEMA = fileURLToPath(new URL('../..', import.meta.url));
const psql = (db, sql) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql], { encoding: 'utf8' }).trim();
const existe = db => psql('postgres', `SELECT count(*) FROM pg_database WHERE datname='${db}'`) === '1';
// O certificado da restauração (etapa 7) é o comentário do banco: '' quer dizer que ele não tem, e trocar-banco.sh o recusa.
const certificado = db => psql('postgres', `SELECT coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname='${db}'`);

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
  const restaurar = (dump, { banco, chave = SEGREDO, emergencial = false, papel = env.amb.papel.user, url = env.amb.dsn, pgenv = {}, sistema } = {}) => {
    // Só os bancos criados aqui são removidos no fim; um nome passado pelo teste (ex.: o de origem) nunca é removido.
    if (!banco) { banco = 'w9_test_rest' + randomBytes(3).toString('hex'); bancos.push(banco); }
    const r = spawnSync(RESTAURAR, [...(sistema ? ['--sistema', sistema] : []), ...(emergencial ? ['--emergencial'] : []), dump, banco], { encoding: 'utf8', env: { ...process.env, ...pgenv,
      W9_RUNTIME_ROLE: papel, W9_RUNTIME_URL: String(url), W9_SIGNING_KEY: chave } });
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
  return { env, a, dir, origem, backup, restaurar, copia, bancos };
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
  // O certificado gravado no banco identifica o backup pelos sha256 do manifesto; o banco de origem não recebe nenhum.
  const doManifesto = f => readFileSync(b.soma, 'utf8').split('\n').find(l => l.endsWith(f)).slice(0, 64), base = b.dump.split('/').pop().slice(0, -5);
  assert.match(certificado(r.banco), new RegExp(`^w9-restaurado: certificada; backup ${base}; dump ${doManifesto('.dump')}; inventario ${doManifesto('.inventario')}; versao -; em 20[0-9-]+T[0-9:]+Z$`));
  assert.equal(certificado(origem), ''); assert.match(r.stdout, new RegExp(`trocar-banco\\.sh --backup ${base} ${r.banco}`));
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
  assert.match(r.saida, /FALHA na etapa 4: inventário diverge do backup/); assert.match(r.saida, /f3_cracha/); assert.equal(certificado(r.banco), '', 'recusado não ganha certificado');
  // 4) Chave de assinatura errada: o runtime sobe, mas a auditoria HMAC falha na etapa 6.
  r = restaurar(b.dump, { chave: randomBytes(32).toString('hex') });
  assert.match(r.saida, /FALHA {1,}assinaturas HMAC/); assert.match(r.saida, /FALHA na etapa 6/); assert.equal(certificado(r.banco), '', 'recusado não ganha certificado');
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
  assert.match(certificado(r.banco), new RegExp(`^w9-restaurado: emergencial; backup [A-Za-z0-9-]+; dump ${createHash('sha256').update(readFileSync(d)).digest('hex')}; `));
});

test('P2-GERAL-12 (rodada 3): banco sem nenhum registro assinado: restauração conferida, mas a chave NÃO é dada como comprovada', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { backup, restaurar } = await cenario(t, { assinadas: false });
  const r = restaurar(backup().dump);
  assert.equal(r.status, 0, r.saida);
  assert.match(r.stdout, /enviadas=0 /); assert.match(r.stdout, /AVISO chave NÃO comprovada/);
  assert.match(r.stdout, /Chave de assinatura: NÃO comprovada: nenhum registro assinado/); assert.doesNotMatch(r.stdout, /CHAVE comprovada/);
});

// ---------------------------------------------------------------------------------------------------------------
// Reauditoria 4 (P2-GERAL-12): manifesto lido literalmente e prova de que o runtime fala com o banco restaurado.
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');

test('P2-GERAL-12 (rodada 4): manifesto com nome parecido (metacaractere), duplicado, entrada extra, hashes trocados ou linha malformada é recusado', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { env, dir, backup, restaurar } = await cenario(t);
  const b = backup();
  await env.req('/api/fase3/portaria/crachas', 'POST', { inscricao_id: (await env.aprovada('CTG fictício nome parecido')).inscricao.id }, env.coord);
  const p2 = join(dir, 'outro'); execFileSync('mkdir', [p2]); const outro = backup(p2);
  const nome = b.dump.split('/').pop().slice(0, -5);
  let n = 0;
  // Monta uma pasta com o dump e o inventário PEDIDOS (de outro backup, coerentes entre si) e arquivos extras.
  const pasta = (manifesto, extras = {}) => {
    const p = join(dir, 'r4-' + ++n); execFileSync('mkdir', [p]);
    writeFileSync(join(p, nome + '.dump'), readFileSync(outro.dump)); writeFileSync(join(p, nome + '.inventario'), readFileSync(outro.inv));
    for (const [f, origem] of Object.entries(extras)) writeFileSync(join(p, f), readFileSync(origem));
    writeFileSync(join(p, nome + '.sha256'), manifesto); return join(p, nome + '.dump');
  };
  const [hd, hi, od, oi] = [sha(b.dump), sha(b.inv), sha(outro.dump), sha(outro.inv)];
  const casos = [
    // O caso do auditor: "." do nome vira curinga numa expressão regular; os arquivos "parecidos" têm o conteúdo do
    // backup original, mas o dump pedido é outro. O nome é comparado literalmente: entrada extra.
    ['nome parecido com metacaractere', pasta(`${hd}  ${nome}Xdump\n${hi}  ${nome}Xinventario\n`, { [nome + 'Xdump']: b.dump, [nome + 'Xinventario']: b.inv }), /FALHA na etapa 1: manifesto .* recusado: entrada extra na linha 1/],
    ['nome com prefixo a mais', pasta(`${od}  ./${nome}.dump\n${oi}  ${nome}.inventario\n`), /recusado: entrada extra na linha 1/],
    ['dump duplicado', pasta(`${od}  ${nome}.dump\n${od}  ${nome}.dump\n${oi}  ${nome}.inventario\n`), /recusado: nome repetido na linha 2/],
    ['entrada extra além das duas', pasta(`${od}  ${nome}.dump\n${oi}  ${nome}.inventario\n${hd}  outro.dump\n`), /recusado: entrada extra na linha 3/],
    ['hashes trocados entre dump e inventário', pasta(`${oi}  ${nome}.dump\n${od}  ${nome}.inventario\n`), /FALHA na etapa 1: sha256 do dump não confere/],
    ['hash do backup original para o dump pedido', pasta(`${hd}  ${nome}.dump\n${oi}  ${nome}.inventario\n`), /FALHA na etapa 1: sha256 do dump não confere/],
    ['linha com um espaço só', pasta(`${od} ${nome}.dump\n${oi}  ${nome}.inventario\n`), /recusado: linha 1 fora do formato/],
    ['linha com CR (CRLF)', pasta(`${od}  ${nome}.dump\r\n${oi}  ${nome}.inventario\r\n`), /recusado: entrada extra na linha 1/],
    ['hash em maiúsculas', pasta(`${od.toUpperCase()}  ${nome}.dump\n${oi}  ${nome}.inventario\n`), /recusado: linha 1 fora do formato/],
    ['linha em branco', pasta(`${od}  ${nome}.dump\n\n${oi}  ${nome}.inventario\n`), /recusado: linha 2 fora do formato/],
  ];
  for (const [caso, dump, re] of casos) {
    const r = restaurar(dump);
    assert.equal(r.status, 1, caso + ': ' + r.saida); assert.match(r.saida, re, caso); assert.doesNotMatch(r.saida, /manifesto sha256 conferido/, caso);
    assert.equal(existe(r.banco), false, caso + ': nenhum banco criado');
  }
  // Controle: o mesmo par pedido com o manifesto exato é aceito (nada acima foi recusado por outro motivo).
  const r = restaurar(pasta(`${od}  ${nome}.dump\n${oi}  ${nome}.inventario\n`));
  assert.equal(r.status, 0, r.saida); assert.match(r.stdout, /manifesto sha256 conferido \(nomes exatos/);
  // Emergencial continua aceitando manifesto sem o inventário (pendência), mas nunca um manifesto malformado.
  const e1 = restaurar(pasta(`${od}  ${nome}.dump\n`), { emergencial: true });
  assert.equal(e1.status, 10, e1.saida); assert.match(e1.stdout, /manifesto não lista o inventário/);
  const e2 = restaurar(pasta(`${hd}  ${nome}Xdump\n`, { [nome + 'Xdump']: b.dump }), { emergencial: true });
  assert.equal(e2.status, 1, e2.saida); assert.match(e2.saida, /recusado: entrada extra/);
});

// Segunda instância PostgreSQL 16 descartável (initdb próprio, outra porta), para provar que a DSN do runtime não pode
// apontar para um banco de MESMO NOME noutra instância. Inicialização, diagnóstico, retentativa por colisão de porta e
// carga conferida dos papéis em test/instancia-pg.js (auditoria geral P3-E19-05, rodadas 1 e 2).
const segundaInstancia = t => iniciarSegundaInstancia(t);

test('P2-GERAL-12 (rodada 4): DSN do runtime noutra instância, com banco de mesmo nome e mesmo conteúdo, é recusada na etapa 6', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { env, backup, restaurar, bancos } = await cenario(t);
  const inst = await segundaInstancia(t);
  if (inst.motivo) { t.skip(inst.motivo); return; }
  const b = backup();
  const banco = 'w9_test_rest' + randomBytes(3).toString('hex');
  const url2 = new URL(env.amb.dsn); url2.hostname = '127.0.0.1'; url2.port = inst.porta;
  // Cópia legítima e completa do mesmo backup na segunda instância, pelo próprio script (prova de que ela é "boa").
  const r2 = restaurar(b.dump, { banco, url: url2, pgenv: inst.pgenv });
  assert.equal(r2.status, 0, 'cópia na segunda instância: ' + r2.saida);
  // Recuperação na instância de teste com o mesmo nome de banco, mas a DSN de runtime apontando para a segunda.
  bancos.push(banco);
  const r = restaurar(b.dump, { banco, url: url2 });
  t.diagnostic(r.saida.trim());
  assert.equal(r.status, 1, r.saida);
  assert.match(r.saida, /FALHA +runtime conectado ao banco restaurado nesta instância/); assert.match(r.saida, /outro banco ou outra instância/);
  assert.match(r.saida, /FALHA na etapa 6/); assert.doesNotMatch(r.saida, /RESTAURAÇÃO CONFERIDA/);
  // A marca usada na prova não fica no banco restaurado.
  assert.equal(certificado(banco), '');
  // Controle: na mesma instância, a prova passa.
  const ok = restaurar(b.dump);
  assert.equal(ok.status, 0, ok.saida); assert.match(ok.stdout, /OK +runtime conectado ao banco restaurado nesta instância/);
});

// Reauditoria do PR #20, P2-020-02: reversão DEPOIS do uso da portaria. Com leitura, confirmação, divergência, decisão e
// liberação gravadas por uma conta de portaria: o relatório de uso acusa o estado B, a reversão da v9 é recusada sem
// efeito, nenhuma conta é apagada e todo registro continua identificando o operador. Caminhos documentados:
// correção progressiva (novo PIN não entregue tira o acesso, registros intactos) e restauração integral controlada do
// backup anterior ao uso, com a perda posterior ao backup explícita e o estado atual guardado antes como evidência.
test('P2-020-02: reversão depois do uso da portaria preserva os operadores; restauração integral explicita a perda', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)' }, async t => {
  const { env, a, dir, origem, backup, restaurar } = await cenario(t, { assinadas: false });
  const USO = fileURLToPath(new URL('../sql/portaria-uso-operacional.sql', import.meta.url));
  const REVERTER_V9 = fileURLToPath(new URL('../../fase1/sql/migracao-v9-reverter.sql', import.meta.url));
  const uso = db => execFileSync('psql', ['-X', '-qAt', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-d', db, '-f', USO], { encoding: 'utf8' }).trim().split('\n').map(l => l.split('|'));
  const pasta = n => { const p = join(dir, n); execFileSync('mkdir', [p]); return p; };
  // Estado A: nenhuma conta de portaria. Backup "antes do uso".
  assert.deepEqual(uso(origem).map(l => l.slice(0, 4)), [['resumo', '0', '0', 'A: nenhuma conta de portaria; reversão estrutural permitida']]);
  const antes = backup(pasta('antes-do-uso'));
  // Uso operacional real pela conta de portaria (dados fictícios).
  const ia = a.inscricao.id, P = '/api/fase3/portaria/' + ia;
  const nova = (await env.req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão fictício 1', login: 'portao1' }, env.coord)).dados;
  const port = await env.login('portao1', nova.pin);
  const g = (await env.req(P, 'GET', undefined, port)).dados;
  assert.equal((await env.req(P + '/ler', 'POST', { codigo: g.crachas[0].codigo }, port)).dados.resultado, 'identificar');
  assert.equal((await env.req(P + '/confirmar', 'POST', { codigo: g.crachas[0].codigo, identidade: 'confere' }, port)).dados.resultado, 'conferido');
  const d = (await env.req(P + '/divergencia', 'POST', { nome: 'Pessoa fictícia', detalhe: 'sem crachá na entrada' }, port)).dados.divergencias[0];
  assert.equal((await env.req(P + '/divergencias/' + d.id + '/decidir', 'POST', { acao: 'liberar', justificativa: 'conferida pelo documento' }, port)).status, 200);
  assert.equal((await env.req(P + '/liberar', 'POST', { observacao: 'demais crachás conferidos por lista' }, port)).status, 200);
  // Relatório: estado B, com cada registro contado.
  const r1 = uso(origem), conta = r1.find(l => l[0] === 'conta'), resumo = r1.find(l => l[0] === 'resumo');
  t.diagnostic('uso: ' + JSON.stringify(r1));
  assert.deepEqual(conta.slice(1, 5), [nova.id, 'demo', 'Portão fictício 1', 'portao1']);
  const [leituras, divReg, divDec, lib, autor, alvo, aud] = conta.slice(5, 12).map(Number);
  assert.deepEqual([leituras, divReg, divDec, lib], [1, 1, 1, 1]);
  assert.ok(autor >= 4, 'histórico como autor'); assert.equal(alvo, 1, 'criação da conta no histórico'); assert.ok(aud >= 1, 'login na auditoria da fase 1');
  assert.equal(resumo[1], '1'); assert.match(resumo[3], /^B: /);
  // A reversão da v9 é recusada e não muda nada; a conta continua lá.
  const operadores = () => psql(origem, `SELECT string_agg(x, ',' ORDER BY x) FROM (
      SELECT 'leitura:' || coalesce(u.nome, '?') x FROM w9_fase3.f3_portaria_leitura l LEFT JOIN w9_avaliacao.usuario u ON u.id = l.usuario_id
      UNION ALL SELECT 'div:' || coalesce(u.nome, '?') || '/' || coalesce(v.nome, '?') FROM w9_fase3.f3_portaria_divergencia d
        LEFT JOIN w9_avaliacao.usuario u ON u.id = d.criado_por LEFT JOIN w9_avaliacao.usuario v ON v.id = d.decidido_por
      UNION ALL SELECT 'lib:' || coalesce(u.nome, '?') FROM w9_fase3.f3_portaria_liberacao l LEFT JOIN w9_avaliacao.usuario u ON u.id = l.usuario_id
      UNION ALL SELECT 'hist:' || count(*) FILTER (WHERE u.id IS NULL) FROM w9_fase3.f3_historico h LEFT JOIN w9_avaliacao.usuario u ON u.id = h.usuario_id) s`);
  const esperado = 'div:Portão fictício 1/Portão fictício 1,hist:0,leitura:Portão fictício 1,lib:Portão fictício 1';
  assert.equal(operadores(), esperado);
  // Estado B COM uso: as DUAS reversões estruturais são recusadas, sem mudar schema, funções, privilégios, contas nem registros.
  const REVERTER_V2 = fileURLToPath(new URL('../sql/fase3-postgres-v2-reverter.sql', import.meta.url));
  const instantaneo = () => psql(origem, `SELECT md5(string_agg(x, '|' ORDER BY x)) FROM (
      SELECT 'f:' || p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '') AS x FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'w9_fase3'
      UNION ALL SELECT 'k:' || pg_get_constraintdef(k.oid) FROM pg_constraint k WHERE k.conname = 'usuario_perfil_check'
      UNION ALL SELECT 'u:' || id || perfil || nome FROM w9_avaliacao.usuario
      UNION ALL SELECT 'h:' || seq FROM w9_fase3.f3_historico
      UNION ALL SELECT 'l:' || cracha_numero FROM w9_fase3.f3_portaria_leitura
      UNION ALL SELECT 'd:' || id || situacao FROM w9_fase3.f3_portaria_divergencia
      UNION ALL SELECT 'b:' || inscricao_id FROM w9_fase3.f3_portaria_liberacao) s`);
  const fotoAntes = instantaneo();
  for (const [arq, re] of [[REVERTER_V2, /há contas de portaria; não as apague nem reverta a v2/], [REVERTER_V9, /há contas de portaria; não as apague/]])
    assert.throws(() => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', origem, '-f', arq], { stdio: 'pipe' }), e => re.test(String(e.stderr)));
  assert.equal(instantaneo(), fotoAntes, 'as duas reversões recusadas não alteram nada');
  assert.equal(psql(origem, "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='w9_fase3' AND p.proname='f3_criar_conta_portaria'"), '1');
  assert.equal(psql(origem, "SELECT count(*) FROM w9_avaliacao.usuario WHERE perfil='portaria'"), '1');
  assert.equal(operadores(), esperado);
  // Correção progressiva: a organização gera um PIN novo e não o entrega; a sessão cai, os registros ficam intactos.
  assert.equal((await env.req('/api/fase3/portaria/contas/' + nova.id + '/pin', 'POST', {}, env.coord)).status, 200);
  assert.equal((await env.req('/api/fase3/portaria', 'GET', undefined, port)).status, 401);
  assert.equal(operadores(), esperado);
  // Restauração integral controlada: primeiro o estado atual vira evidência; depois o backup anterior ao uso é restaurado
  // em banco NOVO. A perda (tudo o que foi gravado depois do backup) aparece explicitamente na comparação.
  const evidencia = backup(pasta('evidencia-antes-de-restaurar'));
  const contar = db => psql(db, `SELECT (SELECT count(*) FROM w9_avaliacao.usuario WHERE perfil='portaria') || ',' ||
    (SELECT count(*) FROM w9_fase3.f3_portaria_leitura) || ',' || (SELECT count(*) FROM w9_fase3.f3_portaria_divergencia) || ',' ||
    (SELECT count(*) FROM w9_fase3.f3_portaria_liberacao) || ',' || (SELECT count(*) FROM w9_fase3.f3_historico)`);
  const atual = contar(origem);
  const rAntes = restaurar(antes.dump), rEvid = restaurar(evidencia.dump);
  assert.equal(rAntes.status, 0, rAntes.saida); assert.equal(rEvid.status, 0, rEvid.saida);
  const [cA, cE] = [contar(rAntes.banco), contar(rEvid.banco)];
  t.diagnostic(`portaria,leituras,divergencias,liberacoes,historico — atual ${atual} | backup anterior ao uso ${cA} | evidência ${cE}`);
  assert.equal(cE, atual, 'a evidência guarda o estado atual inteiro');
  assert.deepEqual(cA.split(',').slice(0, 4), ['0', '0', '0', '0'], 'restaurar o backup anterior perde todo o uso da portaria');
  assert.ok(Number(cA.split(',')[4]) < Number(atual.split(',')[4]), 'e o histórico posterior ao backup');
  assert.deepEqual(uso(rAntes.banco).map(l => l[0] + ':' + l[1]), ['resumo:0']);
});

// Reauditoria do PR #20 rodada 2, P2-020-R2-01: estado B SEM uso (conta criada, nada operado), criação concorrente de conta
// durante a reversão e controle negativo (a versão anterior do script derrubava a função mesmo com conta).
test('P2-020-R2-01: estado B sem uso recusa as duas reversões; criação concorrente de conta não passa pela reversão; controle negativo', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)', timeout: 180000 }, async t => {
  const { env, dir, origem, backup, restaurar } = await cenario(t, { assinadas: false });
  const REV_V2 = fileURLToPath(new URL('../sql/fase3-postgres-v2-reverter.sql', import.meta.url));
  const REV_V9 = fileURLToPath(new URL('../../fase1/sql/migracao-v9-reverter.sql', import.meta.url));
  const ANTIGO = join(dir, 'reverter-v2-a22579a.sql');
  writeFileSync(ANTIGO, "BEGIN;\nDROP FUNCTION w9_fase3.f3_criar_conta_portaria(text, text, text, text, text);\nCOMMIT;\n");
  const rodar = (db, arq) => spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-f', arq], { encoding: 'utf8' });
  const funcao = db => psql(db, "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='w9_fase3' AND p.proname='f3_criar_conta_portaria'");
  const contas = db => psql(db, "SELECT count(*) FROM w9_avaliacao.usuario WHERE perfil='portaria'");
  const privilegios = db => psql(db, "SELECT coalesce(p.proacl::text,'') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='w9_fase3' AND p.proname='f3_criar_conta_portaria'");
  // Cada sessão das disputas tem nome próprio: o teste só segue quando o PostgreSQL mostra que ela já está na fila do bloqueio.
  const sessao = (db, programa, ...args) => sessaoPsql({ args: ['-d', db, ...args], env: { ...process.env, PGAPPNAME: programa } });
  const naFila = (db, programa) => ate(() => psql(db, `SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.datname = current_database()
    AND a.application_name = '${programa}' AND l.relation = 'w9_avaliacao.usuario'::regclass AND NOT l.granted`) === '1', 10000, `${programa} na fila do bloqueio de usuario`);
  const criar = id => `SELECT w9_fase3.f3_criar_conta_portaria('${id}', 'demo', 'Portão ${id}', '${id}', 'x')`;
  // Estado A: a reversão é permitida e a v2 volta; reaplicar a v2 e criar a conta leva ao estado B SEM uso.
  assert.equal(funcao(origem), '1'); assert.equal(contas(origem), '0');
  execFileSync('mkdir', [join(dir, 'estado-a')]); const bA = backup(join(dir, 'estado-a')); // backup do estado A (sem conta), para os cenários que precisam dele
  const nova = (await env.req('/api/fase3/portaria/contas', 'POST', { nome: 'Portão sem uso', login: 'semuso' }, env.coord)).dados;
  assert.equal(contas(origem), '1');
  const priv = privilegios(origem);
  for (const arq of [REV_V2, REV_V9]) { const r = rodar(origem, arq); assert.notEqual(r.status, 0, arq); assert.match(r.stderr, /há contas de portaria/); }
  assert.equal(funcao(origem), '1'); assert.equal(contas(origem), '1'); assert.equal(privilegios(origem), priv);
  assert.equal(psql(origem, "SELECT count(*) FROM w9_fase3.f3_portaria_leitura"), '0');
  // Controle negativo: num banco restaurado igual (estado B), a versão ANTERIOR do script derruba a função; a nova recusa antes.
  const b = backup(); const rest = restaurar(b.dump); assert.equal(rest.status, 0, rest.saida);
  assert.notEqual(rodar(rest.banco, REV_V2).status, 0); assert.equal(funcao(rest.banco), '1');
  const velho = rodar(rest.banco, ANTIGO); assert.equal(velho.status, 0, velho.stderr);
  assert.equal(funcao(rest.banco), '0', 'o teste detecta a implementação anterior: ela removia a função com conta existente');
  assert.equal(contas(rest.banco), '1');
  // Concorrência 1: conta criada em transação ainda aberta quando a reversão começa. A reversão espera o lock, vê a conta e recusa.
  // Banco do estado A (nenhuma conta): sem a espera a reversão não veria a conta em criação e removeria a função.
  const banco1 = restaurar(bA.dump); assert.equal(banco1.status, 0, banco1.saida);
  const c1 = sessao(banco1.banco, 'w9-cria-conc1');
  try {
    await c1.executar(`BEGIN; ${criar('conc1')};`); assert.equal(contas(banco1.banco), '0', 'a conta ainda não foi confirmada');
    const r1 = sessao(banco1.banco, 'w9-reverte-conc1', '-f', REV_V2); await naFila(banco1.banco, 'w9-reverte-conc1');
    await c1.executar('COMMIT;');
    const { codigo, erro } = await r1.fim;
    assert.notEqual(codigo, 0); assert.match(erro, /há contas de portaria/);
  } finally { await c1.fechar(); }
  assert.equal(funcao(banco1.banco), '1'); assert.equal(contas(banco1.banco), '1');
  // Concorrência 2: a reversão já tem o lock e uma criação de conta fica ESPERANDO na fila: a reversão recusa (escrita pendente).
  // Banco restaurado do backup do estado A (nenhuma conta): a recusa abaixo vem só da escrita pendente.
  const banco2 = restaurar(bA.dump); assert.equal(banco2.status, 0, banco2.saida);
  assert.equal(contas(banco2.banco), '0'); assert.equal(funcao(banco2.banco), '1');
  const segura = sessao(banco2.banco, 'w9-segura-conc2');
  try {
    await segura.executar('BEGIN; LOCK TABLE w9_avaliacao.usuario IN SHARE ROW EXCLUSIVE MODE;');
    const rev = sessao(banco2.banco, 'w9-reverte-conc2', '-f', REV_V2); await naFila(banco2.banco, 'w9-reverte-conc2');
    const cri = sessao(banco2.banco, 'w9-cria-conc2', '-c', criar('conc2')); await naFila(banco2.banco, 'w9-cria-conc2');
    await segura.executar('COMMIT;'); // solta o bloqueio: quem chegou primeiro na fila, a reversão, passa e vê a criação esperando
    const [rr, rc] = [await rev.fim, await cri.fim];
    assert.notEqual(rr.codigo, 0); assert.match(rr.erro, /escrita pendente em w9_avaliacao\.usuario/);
    assert.equal(rc.codigo, 0, 'a criação que esperava segue depois da recusa: ' + rc.erro); assert.equal(contas(banco2.banco), '1');
  } finally { await segura.fechar(); }
  assert.equal(funcao(banco2.banco), '1', 'a reversão recusada não removeu a função');
  // Estado A de verdade (sem conta e sem escrita): a reversão da v2 é permitida e remove só a função.
  const banco3 = restaurar(bA.dump); assert.equal(banco3.status, 0, banco3.saida);
  const ok = rodar(banco3.banco, REV_V2); assert.equal(ok.status, 0, ok.stderr);
  assert.equal(funcao(banco3.banco), '0');
});

// Reauditoria do PR 24, rodada 4 (P3-DA23-02): a corrente inteira com os scripts reais. O certificado que restaurar-backup.sh grava é o que
// trocar-banco.sh lê; aqui os dois formatos se encontram, com os três schemas de verdade e o runtime real na etapa 6.
test('P3-DA23-02 (rodada 4): backup, restauração conferida, troca, uso e volta, com os scripts reais; só entra o banco certificado e sem mudança', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)', timeout: 180000 }, async t => {
  const { env, dir, backup, restaurar, bancos } = await cenario(t);
  const dados = join(dir, 'dados'), pasta = join(dados, 'backups'); mkdirSync(pasta, { recursive: true });
  const b = backup(pasta), base = b.dump.split('/').pop().slice(0, -5);
  // Na VPS a DSN e a chave ficam em runtime.env, e cada versão numa pasta com o SHA completo.
  const SHA = 'ab'.repeat(20), raiz = join(dir, SHA); mkdirSync(raiz); symlinkSync(SISTEMA, join(raiz, 'sistema'));
  writeFileSync(join(dados, 'runtime.env'), `W9_DATABASE_URL=${env.amb.dsn}\nW9_SIGNING_KEY=${SEGREDO}\nPORT=1\n`);
  const nome = () => { const n = 'w9_test_rest' + randomBytes(3).toString('hex'); bancos.push(n); return n; };
  const comDados = (...args) => { const { W9_RUNTIME_URL, W9_SIGNING_KEY, ...resto } = process.env; const r = spawnSync(RESTAURAR, args, { encoding: 'utf8', env: { ...resto, W9_DADOS: dados, W9_RUNTIME_ROLE: env.amb.papel.user } }); return { status: r.status, saida: r.stdout + r.stderr }; };
  const senha = new URL(env.amb.dsn).password;
  // `op` faz o papel do banco em operação: o mesmo evento, com dado gravado depois do backup.
  const op = nome(), novo = nome(), guard = nome();
  assert.equal(restaurar(b.dump, { banco: op }).status, 0); psql('postgres', `COMMENT ON DATABASE ${op} IS NULL`);
  psql(op, "INSERT INTO w9_avaliacao.auditoria(id, evento_id, usuario_id, acao, alvo, em) SELECT max(id) + 1, min(evento_id), min(usuario_id), 'login', 'x', '2099-01-01T00:00:00.000Z' FROM w9_avaliacao.auditoria");
  const r = comDados('--sistema', join(raiz, 'sistema'), b.dump, novo);
  assert.equal(r.status, 0, r.saida); assert.match(r.saida, /RESTAURAÇÃO CONFERIDA/); assert.doesNotMatch(r.saida, new RegExp(SEGREDO)); if (senha) assert.ok(!r.saida.includes(senha), 'a senha da DSN não aparece');
  assert.match(certificado(novo), new RegExp(`^w9-restaurado: certificada; backup ${base}; .*; versao ${SHA}; em `));
  const trocar = (...args) => { const x = spawnSync('sh', [TROCAR, ...args, novo, guard], { encoding: 'utf8', env: { ...process.env, PGDATABASE: op, W9_DADOS: dados } }); return { status: x.status, saida: x.stdout + x.stderr }; };
  let s = trocar('--situacao'); assert.match(s.saida, new RegExp(`Origem: CONFERE\\. ${novo} é o backup ${base}, inteiro e sem mudança, de: org-demo/demo#[0-9a-f]{16} \\(`), s.saida);
  s = trocar('--backup', base); assert.equal(s.status, 0, s.saida); assert.match(s.saida, new RegExp(`Versão que conferiu este banco na restauração: W9_REF ${SHA}`));
  const depois = db => psql(db, "SELECT count(*) FROM w9_avaliacao.auditoria WHERE em = '2099-01-01T00:00:00.000Z'");
  assert.equal(depois(op), '0', 'em operação, o banco do backup'); assert.equal(depois(guard), '1', 'guardado, o de antes, com tudo');
  assert.equal(trocar('--desfazer').status, 0); assert.equal(depois(op), '1'); assert.equal(depois(novo), '0');
  // Uma cópia do banco em operação (o jeito errado de "restaurar") e o próprio backup restaurado sem este script não têm certificado.
  const aMao = nome(); psql('postgres', `CREATE DATABASE ${aMao} TEMPLATE template0`); execFileSync('pg_restore', ['--exit-on-error', '--single-transaction', '-d', aMao, b.dump]);
  const x = spawnSync('sh', [TROCAR, '--backup', base, aMao, guard], { encoding: 'utf8', env: { ...process.env, PGDATABASE: op, W9_DADOS: dados } });
  assert.equal(x.status, 1); assert.match(x.stderr, /não tem o certificado de uma restauração conferida/); assert.equal(existe(guard), false);
});

test('P3-DA23-02 (rodada 4): --sistema errado, programa faltando, nome estranho e backup de outra versão do schema param com o motivo e sem certificado', { skip: !EM_PG && 'só no PostgreSQL (W9_FASE3_PG=1)', timeout: 180000 }, async t => {
  const { dir, backup, restaurar, copia } = await cenario(t, { assinadas: false }), b = backup();
  const parcial = join(dir, 'parcial', 'sistema'); mkdirSync(join(parcial, 'fase3', 'deploy'), { recursive: true });
  for (const sistema of [join(dir, 'nao-existe'), parcial]) { const r = restaurar(b.dump, { sistema }); assert.equal(r.status, 1); assert.match(r.saida, /FALHA na etapa 1: a pasta de --sistema não existe ou não é a pasta sistema de uma versão completa/); assert.equal(existe(r.banco), false); }
  // Sem o Node (o container do PostgreSQL não o tem): diz o que falta, em vez de acusar o manifesto.
  const bin = join(dir, 'bin'); mkdirSync(bin); for (const c of ['sh', 'dirname', 'basename', 'mktemp', 'rm', 'psql', 'pg_restore', 'sed', 'cat']) symlinkSync(execFileSync('sh', ['-c', `PATH="/usr/bin:/bin:$PATH"; command -v ${c}`], { encoding: 'utf8' }).trim(), join(bin, c));
  let r = restaurar(b.dump, { pgenv: { PATH: bin } }); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /FALHA na etapa 1: falta o programa node/); assert.equal(existe(r.banco), false);
  for (const estranho of ["w9-x'y.dump", 'w9-é.dump', 'w9-x y.dump', '.dump', 'w9;x.dump']) { const d = join(dir, estranho); writeFileSync(d, 'x'); r = restaurar(d, { emergencial: true }); assert.equal(r.status, 1); assert.match(r.saida, /FALHA na etapa 1: o nome do arquivo de backup só pode ter/, estranho); assert.equal(existe(r.banco), false); }
  // Backup do w9_fase2 v2 (o que a volta usa) com as permissões e o runtime do v3: precisa dizer que falta o --sistema da versão anterior.
  const v2 = restaurar(b.dump).banco; execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', v2, '-f', join(SISTEMA, 'fase2/sql/fase2-postgres-v3-reverter.sql')], { stdio: 'pipe' });
  const p = join(dir, 'v2'); mkdirSync(p); const f = spawnSync(FAZER, [p], { encoding: 'utf8', env: { ...process.env, PGDATABASE: v2 } }); assert.equal(f.status, 0, f.stderr);
  r = restaurar(join(p, readdirSync(p).find(a => a.endsWith('.dump')))); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /FALHA na etapa 3: as permissões de fase2.* repita em outro banco com --sistema/); assert.equal(certificado(r.banco), '');
});
