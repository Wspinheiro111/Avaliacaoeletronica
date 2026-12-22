// Regressão dos achados da auditoria geral independente (GPT, main e1923f7, 19/12/2026).
// Cada teste reproduz o cenário do relatório e exige o comportamento corrigido; os de P2-E19-01 e P2-E19-02 falham em
// e1923f7 (evidência: logs/regressao-em-e1923f7.log no pacote de reauditoria). Servidor HTTP real e banco real, sem mocks;
// rodam em SQLite (npm test) e no PostgreSQL 16 (npm run test:postgres).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { iniciar, configExemplo, PDF, EM_PG } from './apoio.js';

// ------------------------------------------------------------------ P2-E19-01

test('P2-E19-01: instante com data inexistente, hora ou minuto fora da faixa é recusado (o Date.parse do V8 aceitaria)', async () => {
  // Import dinâmico: em e1923f7 a função não existe e só este teste falha (os de HTTP mostram o defeito por conta própria).
  const { instanteValido } = await import('../src/conferencia.js');
  assert.equal(typeof instanteValido, 'function', 'validador estrito de instante');
  for (const v of ['2026-02-31T10:00-03:00', '2026-02-29T10:00-03:00', '2026-04-31T23:59:00-03:00', '2026-06-31T08:00Z',
    '2026-12-20T24:00-03:00', '2026-12-20T23:60-03:00', '2026-12-20T23:59:60-03:00', '2026-12-20T23:59-03:60', '2026-00-10T10:00Z', '2026-13-10T10:00Z'])
    assert.equal(instanteValido(v), false, v);
  assert.ok(Number.isFinite(Date.parse('2026-02-31T10:00-03:00')), 'premissa do achado: o motor JS desloca a data em vez de recusar');
  for (const v of ['2028-02-29T10:00-03:00', '2026-12-20T23:59:00-03:00', '2026-12-20T23:59:59.999Z', '2027-01-08T19:00+05:30'])
    assert.equal(instanteValido(v), true, v);
  assert.equal(instanteValido('2026-12-20T23:59:59.5-03:00', { fracao: false }), false, 'início da ordem não aceita fração');
  assert.equal(instanteValido('2026-12-20T23:59:59-03:00', { fracao: false }), true);
});

test('P2-E19-01: prazos com data inexistente são recusados na configuração e a configuração vigente não muda', async t => {
  const env = await iniciar(t); await env.abrir();
  for (const prazo of ['inscricao', 'substituicao', 'pesquisaIndumentaria', 'sorteio']) {
    for (const valor of ['2026-02-31T23:59:00-03:00', '2027-02-29T19:00:00-03:00', '2026-12-20T24:00:00-03:00']) {
      const c = configExemplo(); c.prazos[prazo] = valor;
      const r = await env.req('/api/fase3/config', 'PUT', { versao: 1, config: c }, env.coord);
      assert.equal(r.status, 400, prazo + ' = ' + valor);
    }
  }
  const vigente = (await env.req('/api/fase3/config', 'GET', undefined, env.coord)).dados.vigente;
  assert.equal(vigente.versao, 1); assert.deepEqual(vigente.config.prazos, configExemplo().prazos);
});

test('P2-E19-01: início da ordem de apresentação com data inexistente é recusado ao abrir e ao ajustar', async t => {
  const env = await iniciar(t); await env.abrir();
  await env.aprovada('CTG fictício Horário A'); await env.aprovada('CTG fictício Horário B');
  const abrir = inicio => env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio, tempoMin: 25, trocaMin: 5 }, env.coord);
  for (const inicio of ['2027-02-30T19:00-03:00', '2027-02-29T19:00-03:00', '2027-04-31T08:00-03:00', '2027-01-08T24:00-03:00'])
    assert.equal((await abrir(inicio)).status, 400, inicio);
  let r = await abrir('2027-01-08T19:00-03:00');
  assert.equal(r.status, 201); const o = r.dados;
  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-02-31T20:00-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: [] }, env.coord);
  assert.equal(r.status, 400);
  r = await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord);
  assert.equal(r.dados.inicio, '2027-01-08T19:00-03:00', 'horário não foi deslocado para março');
});

// ------------------------------------------------------------------ P2-E19-02

const enviar = async (env, e, dados, categoria = 'adulta') => {
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria }, e.token); let i = r.dados;
  r = await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token); i = r.dados;
  return { i, r: await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token) };
};
const comNascimento = (nascimento, n = 4) => ({
  patrao: { nome: 'Patrão fictício' }, instrutor: { nome: 'Instrutor fictício' }, musicos: [{ nome: 'Gaiteiro fictício', instrumento: 'gaita' }],
  dancarinos: Array.from({ length: n }, (_, k) => ({ nome: 'Dançarino fictício N' + k, par: k % 2 ? 'peao' : 'prenda', nascimento: k === 1 ? nascimento : '1998-03-12', documento: 'NASC' + String(k).padStart(4, '0') })),
});

test('P2-E19-02: nascimento depois da data de referência da idade bloqueia o envio (não vira menor com idade negativa)', async t => {
  const env = await iniciar(t); await env.abrir(); // referência 2026-01-01
  const e = await env.novaEntidade('CTG fictício Nascimento', 'nasc1x');
  const { i, r } = await enviar(env, e, comNascimento('2026-06-15'));
  assert.notEqual(r.status, 200, 'envio recusado');
  const c = (await env.req('/api/fase3/inscricoes/' + i.id, 'GET', undefined, e.token)).dados.conferencia;
  const dados = c.itens.find(x => x.id === 'dados_dancarinos');
  assert.equal(dados.estado, 'bloqueio'); assert.deepEqual(dados.linhas, [2]);
  assert.match(dados.detalhe, /Nascimento depois da data de referência da idade \(2026-01-01\): 2/);
  assert.equal(c.podeEnviar, false); assert.equal(c.podeAprovar, false);
  // Nascido NA data de referência tem 0 ano completo: é menor válido, não bloqueio de dados.
  const e2 = await env.novaEntidade('CTG fictício Nascimento no dia', 'nasc2x');
  const { i: i2 } = await enviar(env, e2, comNascimento('2026-01-01'));
  const c2 = (await env.req('/api/fase3/inscricoes/' + i2.id, 'GET', undefined, e2.token)).dados.conferencia;
  assert.equal(c2.itens.find(x => x.id === 'dados_dancarinos').estado, 'ok');
  assert.equal(c2.itens.find(x => x.id === 'autorizacao_menor').estado, 'pendencia');
});

test('P2-E19-02: data de referência alterada depois do envio impede a aprovação, mesmo com a autorização de menor anexada', async t => {
  const env = await iniciar(t);
  const cfg = await env.abrir(configExemplo({ dataReferenciaIdade: '2027-01-01' }));
  const e = await env.novaEntidade('CTG fictício Referência', 'nasc3x'), dados = comNascimento('2026-09-01');
  let r = await env.req('/api/fase3/inscricoes', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta' }, e.token); let i = r.dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id, 'PUT', { dados, versao: i.versao }, e.token)).dados;
  // Com referência 2027-01-01 o dançarino tem 0 ano: é menor e a entidade anexa a autorização do responsável.
  r = await env.req('/api/fase3/inscricoes/' + i.id + '/anexos', 'POST', { tipo: 'autorizacao_menor', referencia: dados.dancarinos[1].documento, nome: 'aut.pdf', mime: 'application/pdf', conteudo: PDF, versao: i.versao }, e.token);
  assert.equal(r.status, 201); i = r.dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/enviar', 'POST', { versao: i.versao }, e.token)).dados;
  i = (await env.req('/api/fase3/inscricoes/' + i.id + '/pagamento', 'POST', { situacao: 'confirmado', valor: i.taxa.total, versao: i.versao }, env.coord)).dados;
  assert.equal(i.conferencia.podeAprovar, true, 'premissa: antes da troca da referência a inscrição pode ser aprovada');
  // A organização corrige a data de referência para 2026-01-01: o nascimento de 2026-09-01 fica depois dela (idade −1).
  assert.equal((await env.req('/api/fase3/config', 'PUT', { versao: cfg.versao, config: configExemplo({ dataReferenciaIdade: '2026-01-01' }) }, env.coord)).status, 200);
  const ap = await env.req('/api/fase3/inscricoes/' + i.id + '/aprovar', 'POST', { versao: i.versao }, env.coord);
  assert.notEqual(ap.status, 200, 'aprovação recusada (em e1923f7 a idade −1 conta como menor autorizado e aprova)');
  const atual = (await env.req('/api/fase3/inscricoes/' + i.id, 'GET', undefined, env.coord)).dados;
  assert.notEqual(atual.situacao, 'aprovada');
  assert.equal(atual.conferencia.itens.find(x => x.id === 'dados_dancarinos').estado, 'bloqueio'); assert.equal(atual.conferencia.podeAprovar, false);
});

test('P2-E19-02: substituição com quem entra nascido depois da data de referência é recusada', async t => {
  const env = await iniciar(t); await env.abrir(); // referência 2026-01-01
  const a = await env.aprovada('CTG fictício Substituição Nascimento'), url = '/api/fase3/inscricoes/' + a.inscricao.id + '/substituicoes';
  const sai = a.inscricao.dados.dancarinos[0].documento;
  const pedido = nascimento => ({ sai, entra: { nome: 'Substituta fictícia', par: 'prenda', nascimento, documento: 'SUBNASC1' }, motivo: 'Lesão no joelho (fictício)', anexos: [] });
  const r = await env.req(url, 'POST', pedido('2026-03-10'), a.token);
  assert.equal(r.status, 400); assert.match(r.dados.erro ?? JSON.stringify(r.dados), /nascimento depois da data de referência/);
  assert.equal((await env.req(url, 'GET', undefined, a.token)).dados.pedidos.length, 0, 'nada registrado');
});

// ------------------------------------------------------------------ P3-E19-05

test('P3-E19-05: falha da segunda instância PostgreSQL traz comando, status, stderr e o log do servidor; porta vem do sistema', async t => {
  const { falhaInstancia, portaLivre } = await import('./instancia-pg.js');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path'); const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'w9-p3e1905-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'log');
  writeFileSync(log, Array.from({ length: 60 }, (_, i) => 'linha ' + (i + 1)).join('\n') + '\nFATAL:  could not bind IPv4 address "127.0.0.1": Address already in use\n');
  // Falha real de processo filho (node sai com status 3 e escreve no stderr), no mesmo formato do execFileSync do teste.
  let e; try { execFileSync(process.execPath, ['-e', 'process.stderr.write("pg_ctl: could not start server"); process.exit(3)'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (x) { e = x; }
  const erro = falhaInstancia('pg_ctl', ['-D', '/tmp/x', 'start'], e, log);
  assert.match(erro.message, /pg_ctl -D \/tmp\/x start falhou \(status 3, sinal nenhum\)/);
  assert.match(erro.message, /stderr: pg_ctl: could not start server/);
  assert.match(erro.message, /Address already in use/); assert.match(erro.message, /linha 60/); assert.doesNotMatch(erro.message, /linha 20\n/);
  assert.equal(erro.cause, e);
  assert.match(falhaInstancia('initdb', [], { status: 1 }, join(dir, 'nao-existe')).message, /log do servidor ainda não existe/);
  const porta = Number(await portaLivre());
  assert.ok(Number.isInteger(porta) && porta > 0 && porta < 65536);
});

// ------------------------------------------------------------------ P3-E19-05, rodada 2 (reauditoria de 9e14e2b)

test('P3-E19-05 (rodada 2): colisão de porta reconhecida no log; só o CREATE ROLE do superusuário de bootstrap sai da carga', async () => {
  const { COLISAO_PORTA, papeisParaNovaInstancia } = await import('./instancia-pg.js');
  assert.match('LOG:  could not bind IPv4 address "127.0.0.1": Address already in use', COLISAO_PORTA);
  assert.match('WARNING:  could not create any TCP/IP sockets', COLISAO_PORTA);
  assert.doesNotMatch('FATAL:  data directory "/x" has invalid permissions', COLISAO_PORTA, 'outra falha não é colisão');
  const dump = 'SET x = 1;\nCREATE ROLE postgres;\nALTER ROLE postgres WITH SUPERUSER;\nCREATE ROLE w9_runtime;\nCREATE ROLE postgres_extra;\n';
  assert.equal(papeisParaNovaInstancia(dump, 'postgres'), 'SET x = 1;\nALTER ROLE postgres WITH SUPERUSER;\nCREATE ROLE w9_runtime;\nCREATE ROLE postgres_extra;\n');
});

const SEM_INSTANCIA = !EM_PG ? 'só com PostgreSQL 16 (W9_FASE3_PG=1)' : false;
const ocupar = async () => {
  const { createServer } = await import('node:net'); const srv = createServer();
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  return { porta: String(srv.address().port), fechar: () => new Promise(ok => srv.close(ok)) };
};
const responde = (porta, su = process.env.PGUSER || 'postgres') => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', porta, '-U', su, '-d', 'postgres', '-c', 'SELECT 1'], { encoding: 'utf8' }).trim();

test('P3-E19-05 (rodada 2): porta tomada entre a consulta e o pg_ctl start: nova tentativa com outra porta sobe a instância', { skip: SEM_INSTANCIA, timeout: 180000 }, async t => {
  const { iniciarSegundaInstancia, portaLivre } = await import('./instancia-pg.js');
  const ocupada = await ocupar(); t.after(ocupada.fechar);
  const dadas = [], diag = [];
  const inst = await iniciarSegundaInstancia(t, { porta: async () => { const p = dadas.length ? await portaLivre() : ocupada.porta; dadas.push(p); return p; }, papeis: '', diagnostico: m => diag.push(m) });
  assert.equal(inst.tentativas, 2); assert.notEqual(inst.porta, ocupada.porta); assert.equal(inst.porta, dadas[1]);
  assert.equal(responde(inst.porta), '1');
  assert.equal(diag.length, 1); assert.match(diag[0], /pg_ctl .*start falhou/); assert.match(diag[0], /Address already in use|could not create any TCP\/IP sockets/);
});

test('P3-E19-05 (rodada 2): colisão em todas as tentativas para no limite, com o diagnóstico de cada uma', { skip: SEM_INSTANCIA, timeout: 180000 }, async t => {
  const { iniciarSegundaInstancia } = await import('./instancia-pg.js');
  const ocupada = await ocupar(); t.after(ocupada.fechar);
  const diag = []; let pedidas = 0;
  await assert.rejects(iniciarSegundaInstancia(t, { tentativas: 2, porta: async () => { pedidas++; return ocupada.porta; }, papeis: '', diagnostico: m => diag.push(m) }),
    e => e.tentativas === 2 && e.colisao === true && /Address already in use|could not create any TCP\/IP sockets/.test(e.message) && /tentativa 1 falhou por colisão/.test(e.message));
  assert.equal(pedidas, 2); assert.equal(diag.length, 2);
});

test('P3-E19-05 (rodada 2): erro de SQL na carga dos papéis é detectado (ON_ERROR_STOP) e nada da carga fica aplicado', { skip: SEM_INSTANCIA, timeout: 180000 }, async t => {
  const { iniciarSegundaInstancia, portaLivre } = await import('./instancia-pg.js');
  const porta = await portaLivre(), diag = [];
  await assert.rejects(iniciarSegundaInstancia(t, { porta: async () => porta, papeis: 'CREATE ROLE w9_p3e1905_parcial;\nSELECT * FROM tabela_que_nao_existe_p3e1905;\n', diagnostico: m => diag.push(m) }),
    e => /psql .*\(papéis\) falhou \(status 3/.test(e.message) && /tabela_que_nao_existe_p3e1905/.test(e.message));
  // A instância continua de pé até o t.after: a carga foi numa transação, então o papel criado antes do erro não existe.
  assert.equal(execFileSync('psql', ['-X', '-qAt', '-h', '127.0.0.1', '-p', porta, '-U', process.env.PGUSER || 'postgres', '-d', 'postgres', '-c', "SELECT count(*) FROM pg_roles WHERE rolname='w9_p3e1905_parcial'"], { encoding: 'utf8' }).trim(), '0');
});

// ------------------------------------------------------------------ P3-E19-05 (rodada 3, auditoria final de 08dbcdd)
// A causa de cada falha do pg_ctl start é decidida só pelo que a tentativa atual escreveu no log; a colisão de uma tentativa
// anterior continua no diagnóstico, mas não faz repetir uma falha de outra natureza.

test('P3-E19-05 (rodada 3): a colisão é procurada só no trecho do log da tentativa atual', async () => {
  const { colisaoNaTentativa, trechoDaTentativa } = await import('./instancia-pg.js');
  assert.equal(typeof colisaoNaTentativa, 'function', 'classificação por tentativa');
  const { mkdtempSync, writeFileSync, appendFileSync, statSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'w9-p3e1905r3-')), log = join(dir, 'log');
  try {
    writeFileSync(log, 'LOG:  could not bind IPv4 address "127.0.0.1": Address already in use\nWARNING:  could not create any TCP/IP sockets\n');
    appendFileSync(log, '\n--- tentativa 1 falhou por colisão na porta 5999; nova tentativa com outra porta ---\n');
    const desde = statSync(log).size;
    appendFileSync(log, 'FATAL:  data directory "/x/data" has invalid permissions\nDETAIL:  Permissions should be u=rwx (0700) or u=rwx,g=rx (0750).\n');
    assert.equal(colisaoNaTentativa(log, 0), true, 'o log inteiro tem a colisão da 1ª tentativa');
    assert.equal(colisaoNaTentativa(log, desde), false, '2ª tentativa: permissões, não colisão');
    assert.match(trechoDaTentativa(log, desde), /^FATAL:  data directory/);
    assert.equal(colisaoNaTentativa(join(dir, 'nao-existe'), 0), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P3-E19-05 (rodada 3): colisão seguida de falha não relacionada para na 2ª tentativa, sem repetir', { skip: SEM_INSTANCIA, timeout: 180000 }, async t => {
  const { iniciarSegundaInstancia } = await import('./instancia-pg.js');
  const ocupada = await ocupar(); t.after(ocupada.fechar);
  const diag = []; let pedidas = 0;
  // 1ª: porta tomada (colisão, repete). 2ª: valor de porta inválido, recusado pelo servidor (outra causa: não pode repetir).
  await assert.rejects(iniciarSegundaInstancia(t, { tentativas: 3, porta: async () => (++pedidas === 1 ? ocupada.porta : 'porta-invalida'), papeis: '', diagnostico: m => diag.push(m) }),
    e => e.tentativas === 2 && e.colisao === false && /porta-invalida/.test(e.message)
      && /tentativa 1 falhou por colisão/.test(e.message), 'o histórico completo continua no diagnóstico');
  assert.equal(pedidas, 2, 'não houve 3ª tentativa'); assert.equal(diag.length, 2);
});

// ------------------------------------------------------------------ P3-E19-06

test('P3-E19-06: o workflow de validação roda no push da main (o commit mesclado tem CI próprio), além de PR e disparo manual', async () => {
  const { readFileSync } = await import('node:fs');
  const yml = readFileSync(new URL('../../../.github/workflows/w9-fase1-validacao.yml', import.meta.url), 'utf8');
  const on = /^on:\n((?:[ #].*\n)+)/m.exec(yml)?.[1] ?? '';
  assert.match(on, /^  workflow_dispatch:/m); assert.match(on, /^  pull_request:/m);
  const ramos = /^  push:\n(?:\s*#.*\n)*    branches: \[(.*)\]/m.exec(on)?.[1];
  assert.ok(ramos, 'gatilho push com lista de ramos');
  assert.ok(ramos.split(',').map(x => x.trim().replace(/^"|"$/g, '')).includes('main'), 'push na main dispara o workflow: ' + ramos);
  // Sem filtro de caminhos: qualquer mudança mesclada na main é validada.
  assert.doesNotMatch(on, /paths(-ignore)?:/);
});

// ------------------------------------------------------------------ P3-E19-07 (reauditoria do PR #23)
// O horário da ordem é uma previsão em minutos (decisão do Will, 19/12): o início com segundos diferentes de :00 é
// recusado ao abrir e ao ajustar, e o horário publicado da 1ª posição é igual ao início configurado.

test('P3-E19-07: regra de precisão do início da ordem (minutos; segundos só :00)', async () => {
  const { inicioEmMinutos } = await import('../src/ordem.js');
  assert.equal(typeof inicioEmMinutos, 'function', 'regra de precisão em minutos');
  for (const v of ['2027-01-08T19:00-03:00', '2027-01-08T19:00:00-03:00', '2027-01-08T19:00Z']) assert.equal(inicioEmMinutos(v), true, v);
  for (const v of ['2027-01-08T19:00:59-03:00', '2027-01-08T19:00:01Z']) assert.equal(inicioEmMinutos(v), false, v);
});

test('P3-E19-07: início com segundos é recusado ao abrir e ao ajustar; o horário da 1ª posição é o próprio início configurado', async t => {
  const env = await iniciar(t); await env.abrir();
  await env.aprovada('CTG fictício Minuto A'); await env.aprovada('CTG fictício Minuto B');
  const abrir = inicio => env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio, tempoMin: 25, trocaMin: 5 }, env.coord);
  for (const inicio of ['2027-01-08T19:00:59-03:00', '2027-01-08T19:00:01-03:00']) {
    const r = await abrir(inicio);
    assert.equal(r.status, 400, inicio); assert.match(r.dados.erro ?? JSON.stringify(r.dados), /previsão em minutos/);
  }
  let r = await abrir('2027-01-08T19:00:00-03:00');
  assert.equal(r.status, 201, 'segundos :00 são a mesma precisão em minutos'); let o = r.dados;
  assert.equal(o.proximaHora.hhmm, '19:00'); assert.equal(o.proximaHora.iso, '2027-01-08T19:00-03:00');

  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-01-08T20:00:30-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: o.presentes }, env.coord);
  assert.equal(r.status, 400, 'ajuste com segundos recusado');
  o = (await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord)).dados;
  assert.equal(o.inicio, '2027-01-08T19:00:00-03:00', 'configuração não mudou');

  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-01-08T20:00-03:00', tempoMin: 20, trocaMin: 10, regras: o.regras, presentes: o.presentes }, env.coord);
  assert.equal(r.status, 200); o = r.dados;
  for (let k = 0; k < 2; k++) { r = await env.req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, env.coord); assert.equal(r.status, 200); o = r.dados; }
  assert.deepEqual(o.posicoes.map(p => p.horario.hhmm), ['20:00', '20:30'], 'configuração e programação mostram o mesmo horário');
  assert.equal(o.posicoes[0].horario.iso, '2027-01-08T20:00-03:00');
});

// ------------------------------------------------------------------ P3-E19-08 (auditoria final de 08dbcdd)
// Ordem gravada antes da precisão em minutos (início com segundos) e com o sorteio já começado: registrar presentes
// repetindo início, tempos e regras continua possível; qualquer mudança de horário, tempos ou regras segue bloqueada.

test('P3-E19-08: ordem legada com segundos e sorteio iniciado ainda registra presentes; horário, tempos e regras seguem travados', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Legado A'), b = await env.aprovada('CTG fictício Legado B');
  let r = await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord);
  assert.equal(r.status, 201); let o = r.dados;
  // Simula o registro gravado por uma versão anterior, que aceitava segundos no início.
  const LEGADO = '2027-01-08T19:00:59-03:00';
  env.db.prepare('UPDATE f3_ordem SET inicio=?, versao=versao+1 WHERE id=?').run(LEGADO, o.id);
  o = (await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord)).dados; assert.equal(o.inicio, LEGADO);
  r = await env.req('/api/fase3/ordens/' + o.id + '/sortear', 'POST', { versao: o.versao }, env.coord); assert.equal(r.status, 200); o = r.dados;

  const ajuste = (campos = {}) => env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: o.inicio, tempoMin: o.tempoMin, trocaMin: o.trocaMin, regras: o.regras, presentes: o.presentes, ...campos }, env.coord);
  r = await ajuste({ presentes: [a.id, b.id] });
  assert.equal(r.status, 200, 'presentes registrados com o início legado inalterado (era 400 em 08dbcdd)');
  o = r.dados; assert.deepEqual(o.presentes, [a.id, b.id].sort()); assert.equal(o.inicio, LEGADO);
  r = await ajuste({ presentes: [a.id] }); assert.equal(r.status, 200); o = r.dados; assert.deepEqual(o.presentes, [a.id]);

  for (const [campos, nome] of [[{ inicio: '2027-01-08T19:00-03:00' }, 'início corrigido para minutos'], [{ inicio: '2027-01-08T19:01:30-03:00' }, 'outro início com segundos'],
    [{ tempoMin: 20 }, 'tempo'], [{ trocaMin: 10 }, 'troca'], [{ regras: { ...o.regras, mesmaRegiaoEmSequencia: !o.regras.mesmaRegiaoEmSequencia } }, 'regra']]) {
    r = await ajuste(campos);
    assert.equal(r.status, 409, nome + ': bloqueado depois do início do sorteio'); assert.equal(r.dados.codigo, 'W9_FASE3_SORTEIO_INICIADO', nome);
  }
  const atual = (await env.req('/api/fase3/ordens/' + o.id, 'GET', undefined, env.coord)).dados;
  assert.equal(atual.inicio, LEGADO); assert.equal(atual.tempoMin, 25); assert.equal(atual.trocaMin, 5); assert.deepEqual(atual.presentes, [a.id]);
});

test('P3-E19-08: em ordem nova, início com segundos continua recusado mesmo quando só os presentes parecem mudar', async t => {
  const env = await iniciar(t); await env.abrir();
  const a = await env.aprovada('CTG fictício Novo A'); await env.aprovada('CTG fictício Novo B');
  let r = await env.req('/api/fase3/ordens', 'POST', { modalidade: 'dancas_tradicionais', categoria: 'adulta', modo: 'sorteio', inicio: '2027-01-08T19:00-03:00', tempoMin: 25, trocaMin: 5 }, env.coord);
  const o = r.dados;
  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: '2027-01-08T19:00:59-03:00', tempoMin: 25, trocaMin: 5, regras: o.regras, presentes: [a.id] }, env.coord);
  assert.equal(r.status, 400, 'início alterado (mesmo que só nos segundos) segue a precisão em minutos');
  r = await env.req('/api/fase3/ordens/' + o.id, 'PUT', { versao: o.versao, inicio: o.inicio, tempoMin: 25, trocaMin: 5, regras: o.regras, presentes: [a.id] }, env.coord);
  assert.equal(r.status, 200);
});
