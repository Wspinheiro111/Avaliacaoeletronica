// Contratos da fase 1 de que a fase 2 depende. Se a fase 1 mudar algum deles, estes testes falham primeiro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { transaction } from '../../fase1/src/fase1-db.js';
import { fecharManifesto } from '../../fase1/src/apuracao.js';
import { LIMITES_AVALIADORES, QUESITOS, criarVerificador } from '../src/contexto.js';
import { exigirEsquema, instalarFase2 } from '../src/esquema.js';
import { criarBanco, iniciar, novaApresentacao, enviar, enviarTodas, SEGREDO, configRodeio } from './apoio.js';

const raiz = new URL('../../../', import.meta.url);

test('Motor de cálculo da fase 1 intacto (MOTOR.sha256)', () => {
  const [hash, arquivo] = readFileSync(new URL('sistema/fase1/MOTOR.sha256', raiz), 'utf8').trim().split(/\s+/);
  const atual = createHash('sha256').update(readFileSync(new URL('sistema/fase1/' + arquivo, raiz))).digest('hex');
  assert.equal(atual, hash);
});

// Base da fase 1 sobre a qual a fase 2 foi construída. Ao incorporar uma base validada nova, atualize este SHA
// (ou passe W9_FASE1_BASE) para que o teste continue provando que a fase 2 não altera a fase 1.
const BASE_FASE1 = process.env.W9_FASE1_BASE || 'dd5ef634b1123ff06da0a5fa6d70118fbdeb7311';

// Caminhos que a fase 2 pode tocar. Todo o resto (fase 1, motor, workflows, docs existentes, raiz) é protegido.
// A fase 3 é aditiva (pasta e documentos próprios) e também não toca a fase 1: entra na mesma regra de isolamento.
export const PERMITIDO = c => c.startsWith('sistema/fase2/') || c.startsWith('sistema/fase3/') || /^docs\/W9-FASE[23]-[^/]+$/.test(c);
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });

// Tudo o que mudou em relação à base, SEM detecção de renomeação: um arquivo protegido movido para a pasta
// permitida aparece como exclusão (caminho original) + adição (destino), e o caminho original não some (P3-F2-15).
// Documentos que o PR da base (w9/fase1-integracao) recebeu DEPOIS do SHA base e que o CI do PR #4 traz pelo merge com essa base.
// São só leitura (documentação, sem código) e só são aceitos com o conteúdo exato (SHA-256) do commit c200c87: qualquer
// outra alteração neles, ou qualquer outro documento, continua sendo reprovada.
export const DOCS_POSTERIORES_DA_BASE = {
  'docs/ADR-001-SUPABASE-OFFLINE-FIRST.md': 'e97e43eae1678ece617087aa1c9746fe3ac7111e51d36b4c9f35e37621e3c438',
};
const docDaBase = (cwd, c, docs) => {
  try { return createHash('sha256').update(readFileSync(join(cwd, c))).digest('hex') === docs[c]; } catch { return false; }
};
export function foraDoEscopo(cwd, base, docs = DOCS_POSTERIORES_DA_BASE) {
  git(cwd, 'cat-file', '-e', base + '^{commit}'); // sem git ou sem a base o teste falha: não pode pular em silêncio
  const alterados = git(cwd, 'diff', '--no-renames', '--name-only', base).split('\n').filter(Boolean);
  const novos = git(cwd, 'ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
  return [...new Set([...alterados, ...novos])].filter(c => !PERMITIDO(c) && !(c in docs && docDaBase(cwd, c, docs))).sort();
}

// Integração fase 1 + fase 2 (autorizada por Will em 06/12/2026): ÚNICOS arquivos da fase 1 que a integração altera,
// cada um ligado a uma dependência (D2 provisionamento do revisor, D4 gancho de fechamento do manifesto, D6 outbox).
// Qualquer outro arquivo fora da fase 2 continua proibido; motor, fórmulas e protocolo de assinatura ficam intactos.
export const INTEGRACAO_FASE1 = [
  '.github/workflows/w9-fase1-validacao.yml', // CI: único workflow autorizado pelo Will (job PG da fase 2 e job fase2), conforme docs/W9-FASE2-PROPOSTA-CI.md
  'sistema/fase1/public/fase1.html', // atalhos da coordenação para as telas da fase 2 (11/12, autorizado pelo Will)
  'sistema/fase1/public/fase1.js', // idem: mostra os atalhos só ao coordenador e só com a fase 2 montada
  'sistema/fase1/public/sw.js', // idem: nova versão do cache estático
  'sistema/fase1/scripts/validar-sync-postgres.mjs', // D6: ensaio PG transporta os 11 tipos da fase 2
  'sistema/fase1/sql/sync-central-migracao-f2.sql', // D6: migração preparada, NÃO aplicada
  'sistema/fase1/sql/sync-central.sql', // D6: CHECK de tipo ampliado
  'sistema/fase1/src/apuracao.js', // D4: gancho registrarGuardaManifesto
  'sistema/fase1/src/provisionar.js', // D2: perfil revisor
  'sistema/fase1/src/sync-outbox.js', // D6: TIPOS_FASE2
  'sistema/fase1/test/provisionar.test.js', // D2
  'sistema/fase1/test/sync-fase2-tipos.test.js', // D6
  // Perfil 'portaria' na fase 1 (schema v9), escolhido pelo Will em 13/12/2026 para a portaria da fase 3 (tela 21).
  'sistema/fase1/README.md', // v9: manifesto e migração documentados
  'sistema/fase1/scripts/gerar-manifesto-postgres.mjs', // v9: manifesto gerado com schema 9
  'sistema/fase1/scripts/validar-migracao-v9-postgres.mjs', // v9: ensaio PG v9 → v8 → v9
  'sistema/fase1/sql/migracao-v9-perfil-portaria.sql', // v9: migração PG (só o CHECK de perfil)
  'sistema/fase1/sql/migracao-v9-reverter.sql', // v9: reversão PG
  'sistema/fase1/sql/schema-postgres-v8.json', // v9: substituído pelo manifesto v9 (sai do repositório)
  'sistema/fase1/sql/schema-postgres-v9.json', // v9: manifesto novo (só o hash de restrições muda)
  'sistema/fase1/src/exportar-postgres.js', // v9: exporta snapshot SQLite v9
  'sistema/fase1/src/fase1-db.js', // v9: migração SQLite do CHECK de perfil
  'sistema/fase1/src/postgres-schema.js', // v9: lê o manifesto v9
  'sistema/fase1/test/apuracao.test.js', // v9: versão final esperada 9
  'sistema/fase1/test/assinatura-individual.test.js', // idem
  'sistema/fase1/test/classificacao.test.js', // idem
  'sistema/fase1/test/complementares.test.js', // idem
  'sistema/fase1/test/integridade.test.js', // idem
  'sistema/fase1/test/perfil-portaria.test.js', // v9: migração SQLite e conta de portaria sem acesso à fase 1
  // Auditoria da23173 (docs/W9-FASE3-AUDITORIA-DA23173-CORRECOES.md), correções autorizadas pelo Will em 22/12/2026.
  'sistema/fase1/scripts/fixtures/postgres-perda-fixture.mjs', // 03: worker sintético do teste
  'sistema/fase1/src/postgres-db.js', // 03: avisa a perda da conexão
  'sistema/fase1/src/postgres-protocolo.js', // 03: idem
  'sistema/fase1/src/postgres-worker.js', // 03: idem, sem pedido em curso
  'sistema/fase1/src/queda-banco.js', // 03: encerra o processo com erro para ser reiniciado
  'sistema/fase1/src/rede-local.js', // 02: endereço de quem acessa, quando a conexão vem do proxy da própria máquina
  'sistema/fase1/scripts/sincronizar-local.mjs', // reauditoria do PR 24 (P2-DA23-01): avisa central sem a migração de tipos
  'sistema/fase1/scripts/validar-cli-sync-tls.mjs', // idem: ensaio do CLI com central antigo
  'sistema/fase1/src/server.js', // 02: limite de logins conta só falhas; 03: encerra sem o banco
  'sistema/fase1/src/sync-central.js', // P2-DA23-01: confere no central o tipo antes de gravar
  'sistema/fase1/src/sync-contrato-central.js', // reauditoria do 601045f (P2-DA23-01): contrato que o central precisa cumprir antes da gravação
  'sistema/fase1/src/sync-cursor.js', // idem: estado próprio, sem quarentena
  'sistema/fase1/test/limite-login.test.js', // 02
  'sistema/fase1/test/queda-banco.test.js', // 03
  'sistema/fase1/test/sync-falha-operacional.test.js', // P2-DA23-01
  // Achados leves da mesma auditoria (docs/W9-FASE3-AUDITORIA-DA23173-ACHADOS-LEVES.md), autorizados pelo Will em 25/12/2026.
  'sistema/fase1/src/ciclo-chave.js', // 07: PIN novo libera a espera da conta (só o contador de login; protocolo de chave igual)
  'sistema/fase1/src/limite-login.js', // 07: espera por conta e endereço
  'sistema/fase1/src/reemitir-pin.js', // 07: PIN novo libera a espera da conta
  'sistema/fase1/public/valorizacao-harmonia.js', // 12: o que o painel oficial de Harmonia permite de valorização conforme os descontos da ficha
  'sistema/fase1/src/avaliacao.js', // 12: recusa a valorização acima desse limite; a conta da nota não muda
  'sistema/fase1/test/valorizacao-harmonia.test.js', // 12
  'sistema/fase1/src/quesitos-complementares.js', // 13: desconto da pilcha em milésimos, até o teto do regulamento; a conta não muda
  'sistema/fase1/scripts/e2e-impressao.py', // abre "Mais opções" antes de verificar o comprovante
  'sistema/fase1/scripts/e2e-local.py', // 13: o ensaio digita o desconto em vez de escolher na lista
  // Design Bandeira (docs/W9-FASE3-DESIGN-BANDEIRA.md), escolhido pelo Will em 25/12/2026: só a aparência das telas.
  'sistema/fase1/public/fontes/LICENCAS.txt', // origem e licenças das duas letras
  'sistema/fase1/public/fontes/roboto-slab.woff2', // letra dos títulos, servida pelo próprio sistema (funciona sem internet)
  'sistema/fase1/public/fontes/roboto.woff2', // letra dos textos, idem
  // Ficha rápida (docs/W9-FASE3-DEMONSTRACAO-E-FICHA-RAPIDA.md), escolhida pelo Will em 25/12/2026: menos toques e textos simples.
  // Os dados enviados, o cálculo e a assinatura não mudam; os ensaios passam a procurar os textos novos.
  'sistema/fase1/public/ficha-rapida.js', // o que a tela oferece: trechos prontos, fala, o que falta, ordem da lista
  'sistema/fase1/scripts/e2e-envio-reservado.py', // textos novos
  'sistema/fase1/scripts/e2e-pacote.py', // textos novos e "Mais opções"
  'sistema/fase1/scripts/e2e-rascunhos.py', // textos novos
  'sistema/fase1/scripts/e2e-supervisor-origem.py', // texto novo
];
test('Nenhum arquivo fora da fase 2 alterado em relação à base da fase 1, exceto a lista fechada da integração (D2, D4, D6)', () => {
  // Em CI é preciso histórico completo (fetch-depth: 0); ver docs/W9-FASE2-PROPOSTA-CI.md.
  assert.deepEqual(foraDoEscopo(fileURLToPath(raiz), BASE_FASE1), [...INTEGRACAO_FASE1].sort());
});

// CI do PR #4: o merge com a base traz o ADR-001. Com o conteúdo exato é aceito; alterado, ou outro documento, não.
test('Documento da base posterior ao SHA base: aceito só com o conteúdo exato', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-adr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => git(dir, ...a);
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'docs'), { recursive: true }); writeFileSync(join(dir, 'docs/outro.md'), 'x\n');
  g('add', '-A'); g('commit', '-qm', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  const adr = join(dir, 'docs/ADR-001-SUPABASE-OFFLINE-FIRST.md');
  const docs = { 'docs/ADR-001-SUPABASE-OFFLINE-FIRST.md': createHash('sha256').update('conteudo da base\n').digest('hex') };
  writeFileSync(adr, 'conteudo da base\n');
  assert.deepEqual(foraDoEscopo(dir, base, docs), [], 'conteúdo exato é aceito');
  writeFileSync(adr, 'conteudo da base\nalterado\n');
  assert.deepEqual(foraDoEscopo(dir, base, docs), ['docs/ADR-001-SUPABASE-OFFLINE-FIRST.md'], 'conteúdo diferente é reprovado');
  rmSync(adr); writeFileSync(join(dir, 'docs/ADR-002.md'), 'y\n');
  assert.deepEqual(foraDoEscopo(dir, base, docs), ['docs/ADR-002.md'], 'outro documento é reprovado');
});

// v9: o teste de migração da assinatura muda SÓ a versão final esperada do schema (user_version 8 → 9). Exceção fechada:
// qualquer outra linha alterada nele (ou em outro arquivo de assinatura) reprova.
const SO_VERSAO_DO_SCHEMA = 'sistema/fase1/test/assinatura-individual.test.js';
export function soVersaoDoSchema(cwd, base, arquivo = SO_VERSAO_DO_SCHEMA) {
  const linhas = git(cwd, 'diff', '-U0', '--no-renames', base, '--', arquivo).split('\n').filter(l => /^[-+]/.test(l) && !/^(---|\+\+\+) /.test(l));
  const menos = linhas.filter(l => l[0] === '-').map(l => l.slice(1)), mais = linhas.filter(l => l[0] === '+').map(l => l.slice(1));
  return menos.length > 0 && menos.length === mais.length && menos.every((l, i) => l.includes('user_version,8)') && l.replaceAll('user_version,8)', 'user_version,9)') === mais[i]);
}
test('A integração não toca motor, fórmulas, regulamentos, assinatura nem workflows', () => {
  for (const c of INTEGRACAO_FASE1) {
    if (c === SO_VERSAO_DO_SCHEMA) { assert.ok(soVersaoDoSchema(fileURLToPath(raiz), BASE_FASE1), c + ': só a versão do schema pode mudar'); continue; }
    assert.doesNotMatch(c, c === '.github/workflows/w9-fase1-validacao.yml' ? /calculo|MOTOR|regulamento|assinatura/i : /calculo|MOTOR|regulamento|assinatura|\.github\//i, c);
  }
});

test('Regra de isolamento: só sistema/fase2, sistema/fase3 e docs/W9-FASE2-* ou W9-FASE3-* são permitidos', () => {
  for (const c of ['sistema/fase2/src/revisao.js', 'docs/W9-FASE2-DESENVOLVIMENTO.md', 'sistema/fase3/src/inscricao.js', 'docs/W9-FASE3-ETAPA-3A-INSCRICAO.md']) assert.equal(PERMITIDO(c), true, c);
  for (const c of ['sistema/fase1/src/calculo.js', 'sistema/fase1/MOTOR.sha256', '.github/workflows/w9-fase1-validacao.yml', 'docs/W9-FASE1.md', 'docs/W9-FASE2-x/y.md', 'docs/W9-FASE3-x/y.md', 'sistema/fase4/a.js', 'README.md', 'package.json', 'src/app.js'])
    assert.equal(PERMITIDO(c), false, c);
});

// Regressão com Git real em repositório temporário: cada tipo de alteração em arquivo protegido é detectado.
test('Isolamento detecta arquivo protegido modificado, adicionado, excluído, renomeado para a fase 2 e não rastreado', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-iso-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => git(dir, ...a);
  const escrever = (c, txt = 'x\n') => { mkdirSync(dirname(join(dir, c)), { recursive: true }); writeFileSync(join(dir, c), txt); };
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  const conteudo = 'linha 1\nlinha 2\nlinha 3\nlinha 4\nlinha 5\nlinha 6\n';
  escrever('sistema/fase1/src/a.js', conteudo); escrever('sistema/fase1/src/b.js', 'outro\n'); escrever('.github/workflows/w.yml', 'w\n'); escrever('sistema/fase2/src/ok.js');
  g('add', '-A'); g('commit', '-qm', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  assert.deepEqual(foraDoEscopo(dir, base), [], 'sem alterações');
  escrever('sistema/fase2/src/novo.js'); escrever('docs/W9-FASE2-X.md');
  assert.deepEqual(foraDoEscopo(dir, base), [], 'alterações permitidas');

  const caso = (nome, mexer, esperado) => {
    mexer(); g('add', '-A');
    assert.deepEqual(foraDoEscopo(dir, base), esperado, nome);
    g('reset', '-q', '--hard', 'HEAD'); g('clean', '-qfd');
    escrever('sistema/fase2/src/novo.js'); escrever('docs/W9-FASE2-X.md');
  };
  caso('modificado', () => escrever('sistema/fase1/src/a.js', conteudo + 'mais\n'), ['sistema/fase1/src/a.js']);
  caso('adicionado', () => escrever('sistema/fase1/src/c.js'), ['sistema/fase1/src/c.js']);
  caso('excluído', () => rmSync(join(dir, 'sistema/fase1/src/b.js')), ['sistema/fase1/src/b.js']);
  caso('workflow modificado', () => escrever('.github/workflows/w.yml', 'mudou\n'), ['.github/workflows/w.yml']);
  // O contorno da auditoria: mover o arquivo protegido para a pasta permitida. O caminho original tem de aparecer.
  caso('renomeado para a fase 2', () => { rmSync(join(dir, 'sistema/fase1/src/a.js')); escrever('sistema/fase2/src/a.js', conteudo); }, ['sistema/fase1/src/a.js']);
  // Prova de que o comando sem --no-renames esconderia o caminho original.
  rmSync(join(dir, 'sistema/fase1/src/a.js')); escrever('sistema/fase2/src/a.js', conteudo); g('add', '-A');
  const comRenomeacao = g('diff', '--name-only', base).split('\n').filter(Boolean);
  assert.ok(!comRenomeacao.includes('sistema/fase1/src/a.js'), 'o comando antigo omitia o caminho original');
  g('reset', '-q', '--hard', 'HEAD'); g('clean', '-qfd');
  // Não rastreado (nem adicionado ao índice).
  escrever('raiz-solta.txt');
  assert.deepEqual(foraDoEscopo(dir, base), ['raiz-solta.txt'], 'não rastreado fora do escopo');
});

test('Limites de avaliadores espelham fecharManifesto() da fase 1', t => {
  const { db } = criarBanco(t);
  const u = db.prepare("SELECT * FROM usuario WHERE id='coord'").get();
  const dancas = db.prepare('SELECT DISTINCT danca_id FROM escala WHERE danca_id IS NOT NULL ORDER BY danca_id').all().map(x => x.danca_id);
  const base = { grupo_id: 'grupo-demo', grupo_origem_id: 'grupo-demo', etapa: 'Final', dancas };
  const roster = { correcao: ['a1', 'a2'], interpretacao: ['i1'], harmonia: ['h1'], musica: ['musica'], indumentaria: ['indumentaria'], entrada: ['entrada'], saida: ['saida'] };
  // Acima do máximo ou abaixo do mínimo: a fase 1 recusa por quantidade, antes de olhar a escala.
  for (const q of QUESITOS) {
    const [min, max] = LIMITES_AVALIADORES[q];
    const acima = Array.from({ length: max + 1 }, (_, i) => 'x' + i);
    assert.throws(() => transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: { ...roster, [q]: acima } })), /Quantidade ou avaliadores incompatíveis/, q + ' máximo');
    if (min > 0) assert.throws(() => transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: { ...roster, [q]: [] } })), /Quantidade ou avaliadores incompatíveis/, q + ' mínimo');
  }
  // Dentro dos limites o manifesto fecha (sem manifesto parcial em caso de erro).
  const m = transaction(db, () => fecharManifesto(db, u, { ...base, avaliadores: roster }));
  assert.equal(m.esperado.length, 18);
});

test('Backend PostgreSQL só é aceito depois de instalarFase2 medir o schema (D1)', () => {
  assert.throws(() => exigirEsquema({ backend: 'postgresql' }), e => e.status === 500 && e.code === 'W9_FASE2_SCHEMA_NAO_VERIFICADO');
  assert.doesNotThrow(() => exigirEsquema({ backend: 'sqlite' }));
  // O ensaio com PostgreSQL real está em test/postgres.e2e.mjs (banco descartável).
});

test('instalarFase2 é aditivo e idempotente; não altera user_version nem tabelas da fase 1', t => {
  const { db } = criarBanco(t);
  const antes = db.prepare("SELECT name, sql FROM sqlite_master WHERE substr(tbl_name,1,3)<>'f2_' ORDER BY name").all();
  const versao = db.prepare('PRAGMA user_version').get().user_version;
  instalarFase2(db); instalarFase2(db);
  assert.deepEqual(db.prepare("SELECT name, sql FROM sqlite_master WHERE substr(tbl_name,1,3)<>'f2_' ORDER BY name").all(), antes);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, versao);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'f2_%' ORDER BY name").all().map(x => x.name), ['f2_config_evento', 'f2_ficha_versao', 'f2_liberacao', 'f2_reabertura', 'f2_revisao_acao', 'f2_tablado', 'f2_tpo_decisao']);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('Verificador da fase 2 concorda com a integridade que a fase 1 publica em /api/planilhas', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  const m = await novaApresentacao(env, 'Grupo contrato');
  await enviar(env, m, m.esperado[0]);
  const verificar = criarVerificador(env.db, SEGREDO);
  const lista = (await env.req('/api/planilhas', 'GET', null, env.tokens.coord)).dados;
  const enviada = lista.find(x => x.id === m.esperado[0].id);
  assert.equal(enviada.integridade, 'verificado');
  assert.equal(verificar('demo', m.esperado[0].id).estado, 'verificado');
  assert.equal(verificar('demo', m.esperado[0].id).snapshot.nota, enviada.nota);
  assert.equal(verificar('demo', m.esperado[1].id).estado, 'nao_iniciada');
  assert.equal(verificar('outro-evento', m.esperado[0].id).estado, 'inexistente');
  // Adulteração: a fase 1 deixa de publicar a nota e a fase 2 vê a ficha como inválida.
  env.db.exec('DROP TRIGGER registro_imutavel');
  env.db.prepare('UPDATE registro_enviado SET payload=? WHERE escala_id=?').run('{"x":1}', m.esperado[0].id);
  const depois = (await env.req('/api/planilhas', 'GET', null, env.tokens.coord)).dados.find(x => x.id === m.esperado[0].id);
  assert.equal(depois.integridade, 'invalido');
  assert.equal(verificar('demo', m.esperado[0].id).estado, 'invalido');
});

test('Rotas da fase 1 continuam respondendo com a fase 2 montada', async t => {
  const env = await iniciar(t);
  assert.equal((await env.req('/api/fase2/configuracao', 'PUT', { versao: 0, config: configRodeio() }, env.tokens.coord)).status, 200);
  assert.equal((await env.req('/', 'GET')).status, 200);
  assert.equal((await env.req('/api/preparacao', 'GET', null, env.tokens.coord)).status, 200);
  assert.equal((await env.req('/api/preparacao', 'GET', null, env.tokens['rev-interpretacao'])).status, 403);
  const m = await novaApresentacao(env, 'Grupo rotas');
  await enviarTodas(env, m);
  const p = await env.req('/api/apresentacoes/' + m.id + '/previa', 'POST', { tpo: 0, reg: 0, justificativa: 'teste' }, env.tokens.coord);
  assert.equal(p.status, 200);
  assert.equal(p.dados.completa, true);
  assert.equal(p.dados.homologavel, false);
});

test('Exceção do schema v9 no teste da assinatura: aceita só 8 → 9 na versão; qualquer outra mudança reprova', t => {
  const dir = mkdtempSync(join(tmpdir(), 'w9-v9-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => git(dir, ...a), arq = 'a.test.js', escrever = txt => writeFileSync(join(dir, arq), txt);
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  escrever("x;assert.equal(v.user_version,8);y\nz\n"); g('add', '.'); g('commit', '-qm', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  assert.equal(soVersaoDoSchema(dir, base, arq), false, 'sem mudança não é a exceção');
  escrever("x;assert.equal(v.user_version,9);y\nz\n");
  assert.equal(soVersaoDoSchema(dir, base, arq), true);
  escrever("x;assert.equal(v.user_version,9);y\nz2\n");
  assert.equal(soVersaoDoSchema(dir, base, arq), false, 'outra linha mudou');
  escrever("x;assert.equal(v.user_version,9);y;assinar()\nz\n");
  assert.equal(soVersaoDoSchema(dir, base, arq), false, 'mesma linha com outra mudança');
});
