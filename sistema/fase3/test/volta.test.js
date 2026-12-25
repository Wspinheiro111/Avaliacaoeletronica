// P3-DA23-03 (reauditoria do ae9fc7e): o comando de "Voltar atrás" escolhia o script pela data do arquivo, entre as versões do servidor.
// Aqui roda o TEXTO DO README (deploy/README.md), como o operador vai colar, com um `docker` de mentira que executa na própria máquina
// o que iria para o container, e um "servidor" com duas versões baixadas. Não precisa de Docker nem de PostgreSQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const caminho = p => fileURLToPath(new URL(p, import.meta.url)), DEPLOY = caminho('../deploy/'), SISTEMA = caminho('../../');
const sha = arq => createHash('sha256').update(readFileSync(arq)).digest('hex');
const README = readFileSync(join(DEPLOY, 'README.md'), 'utf8'), VOLTA = readFileSync(join(DEPLOY, 'volta.sh'), 'utf8');
// Os scripts que o README manda rodar e, à parte, os arquivos da mesma versão que eles usam.
const lista = nome => [...VOLTA.match(new RegExp(`^${nome}='\\n([\\s\\S]*?)'$`, 'm'))[1].matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)].map(m => ({ hash: m[1], arq: m[2] }));
const SCRIPTS = lista('SCRIPTS'), LISTA = [...SCRIPTS, ...lista('USADOS')], nomes = l => l.map(x => basename(x.arq));
const BLOCO = [...README.matchAll(/```\n([\s\S]*?)```/g)].map(m => m[1]).filter(b => b.includes('w9() {'));
const A = 'a1'.repeat(20), B = 'b2'.repeat(20);

// Alguém escutando numa porta desta máquina: é o que app-no-ar.sh enxerga. Devolve a porta e como fechar.
const escutar = (t, porta = 0) => new Promise((ok, falha) => {
  const s = createServer(), fechar = () => new Promise(f => s.close(f)); t.after(fechar); s.on('error', falha);
  s.listen(porta, '127.0.0.1', () => ok({ porta: s.address().port, fechar }));
});
// Um servidor com a versão A (a conferida, com os arquivos de verdade) e a B, baixada DEPOIS, com um trocar-banco.sh diferente.
// O PostgreSQL está de pé (uma porta escutando) e o app, parado (a porta dele em runtime.env, sem ninguém).
async function servidor(t) {
  const dir = mkdtempSync(join(tmpdir(), 'w9-volta-')), src = join(dir, 'src'), bin = join(dir, 'bin'), dados = join(dir, 'dados'), registro = join(dir, 'registro');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const d of [bin, dados]) mkdirSync(d); writeFileSync(join(dados, 'admin.pw'), 'senha-do-volume\n');
  const banco = await escutar(t), app = await escutar(t), runtime = join(dados, 'runtime.env'); await app.fechar(); writeFileSync(runtime, `W9_HOST=127.0.0.1\nPORT=${app.porta}\n`);
  for (const v of [A, B]) for (const p of ['fase1/sql', 'fase2/deploy', 'fase2/sql', 'fase3/deploy', 'fase3/sql']) cpSync(join(SISTEMA, p), join(src, v, 'sistema', p), { recursive: true });
  const arq = (v, p = 'trocar-banco.sh') => join(src, v, 'sistema/fase3/deploy', p);
  writeFileSync(arq(B), `#!/bin/sh\necho "OUTRO SCRIPT" >> '${registro}'\n`);
  const passado = new Date(Date.now() - 3600e3); utimesSync(arq(A), passado, passado);
  const programa = (nome, corpo) => writeFileSync(join(bin, nome), `#!/bin/sh\n${corpo}\n`, { mode: 0o755 });
  programa('docker', `[ "$1 $2 $3 $4 $5 $6 $7" = 'compose run --rm --no-deps importar-fase3 sh -c' ] || { echo "docker chamado de outro jeito: $*" >&2; exit 99; }\nshift 7; exec sh -c "$@"`);
  programa('psql', `echo "$PWD|$PGPASSWORD|$*" >> '${registro}'; exit "\${CODIGO:-0}"`);
  // Cola o bloco do README com o SHA no lugar e, no lugar do `w9` sozinho da última linha, o comando pedido.
  const colar = (rev, comando = 'w9', { shell = 'sh', env = {} } = {}) => {
    const texto = BLOCO[0].replaceAll('/w9/src', src).replace(/^REV=.*$/m, `REV=${rev}`).replace(/^ANTERIOR=.*$/m, `ANTERIOR=${B}`).replace(/^w9\n$/m, comando + '\n');
    const r = spawnSync(shell, ['-c', texto], { encoding: 'utf8', env: { ...process.env, PATH: bin + ':' + process.env.PATH, W9_DADOS: dados, PGPORT: String(banco.porta), PGDATABASE: 'w9_demo_x', ...env } });
    return { status: r.status, saida: r.stdout + r.stderr, ran: existsSync(registro) ? readFileSync(registro, 'utf8') : '' };
  };
  return { src, bin, arq, colar, app, runtime };
}

test('P3-DA23-03: o README fixa o sha256 de volta.sh, volta.sh fixa o dos outros, e nada escolhe versão pela data', () => {
  assert.equal(BLOCO.length, 1, 'um bloco só define o comando'); assert.match(BLOCO[0], /^REV=<SHA/m); assert.match(BLOCO[0], /\nw9\n$/);
  // Se um destes falhar porque o arquivo mudou de propósito, a mensagem traz o valor novo: primeiro os de volta.sh, depois o do README.
  assert.equal(SCRIPTS.length, 5); assert.equal(LISTA.length, 12); for (const { hash, arq } of LISTA) assert.equal(hash, sha(join(DEPLOY, arq)), `volta.sh: ${sha(join(DEPLOY, arq))}  ${arq}`);
  assert.equal(BLOCO[0].match(/([0-9a-f]{64}) {2}volta\.sh/)?.[1], sha(join(DEPLOY, 'volta.sh')), `README: ${sha(join(DEPLOY, 'volta.sh'))}  volta.sh`);
  // Tudo o que o README manda rodar com `w9` está entre os scripts, e tudo o que eles usam da própria versão está na conferência.
  const pedidos = [...README.matchAll(/\bw9 ([\w./-]+\.(?:sh|sql))/g)].map(m => m[1]);
  assert.deepEqual([...new Set(pedidos)].sort(), nomes(SCRIPTS).sort());
  const usados = new Set(); for (const { arq } of LISTA) for (const [, u] of readFileSync(join(DEPLOY, arq), 'utf8').matchAll(/(?:\$(?:AQUI|SIS)\/(?:\.\.\/)*|\bfase\d\/)[\w./-]*?([\w-]+\.(?:sh|sql|mjs))/g)) { usados.add(u); assert.ok(nomes(LISTA).includes(u), `${arq} usa ${u}`); }
  assert.deepEqual(nomes(lista('USADOS')).filter(u => !usados.has(u)), [], 'a lista não guarda o que ninguém usa');
  // Nem o README nem os scripts procuram "o mais recente", e não há mais caminho à mão, que pulava todas as conferências.
  for (const f of readdirSync(DEPLOY).filter(f => /\.(sh|md|yml)$/.test(f))) assert.doesNotMatch(readFileSync(join(DEPLOY, f), 'utf8'), /\bls -[a-z]*t|sort -V|head -1\b.*trocar|-newer/, f);
  assert.doesNotMatch(README, /RENAME TO/);
});

test('P3-DA23-03: roda o script da versão pedida, mesmo com outra mais recente no servidor; o comando antigo pegaria a outra', async t => {
  const { src, arq, colar } = await servidor(t);
  const antigo = spawnSync('sh', ['-c', `ls -t ${src}/*/sistema/fase3/deploy/trocar-banco.sh | head -1`], { encoding: 'utf8' }).stdout.trim();
  assert.equal(antigo, arq(B), 'controle: por data, a escolhida seria a B'); assert.ok(statSync(arq(B)).mtimeMs > statSync(arq(A)).mtimeMs);
  for (const shell of ['sh', 'bash']) { const r = colar(A, 'w9', { shell }); assert.equal(r.status, 0, r.saida); assert.equal(r.saida, `Scripts conferidos, da versão ${A}:\n${nomes(SCRIPTS).map(n => `  ${n}\n`).join('')}`); }
  const r = colar(A, 'w9 trocar-banco.sh'); assert.equal(r.status, 1); assert.match(r.saida, /^Uso: .*trocar-banco\.sh --situacao/); assert.equal(r.ran, '');
});

test('P3-DA23-03: SHA errado ou vazio, versão com scripts diferentes, arquivo mexido ou faltando: recusa antes de rodar qualquer coisa', async t => {
  const { src, arq, colar } = await servidor(t), nada = (rev, motivo) => { for (const c of ['w9', 'w9 fase2-postgres-v3-reverter.sql', 'w9 trocar-banco.sh --situacao w9_demo_y']) { const r = colar(rev, c); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /RECUSADO/); assert.match(r.saida, motivo); assert.match(r.saida, /Nada foi executado/); assert.equal(r.ran, ''); } };
  const outra = /não está no servidor, ou não é a deste texto/, mexida = /falta arquivo ou há arquivo diferente do publicado/;
  for (const rev of ['', A.slice(0, 7), 'c3'.repeat(20), "'../src'", '"<SHA da versão publicada agora>"']) nada(rev, outra);
  nada(B, mexida); // volta.sh é igual, mas o trocar-banco.sh é outro
  for (const { arq: p } of LISTA) {
    const alvo = arq(A, p), certo = readFileSync(alvo); appendFileSync(alvo, '\n'); nada(A, mexida);
    rmSync(alvo); nada(A, mexida); writeFileSync(alvo, certo);
  }
  const volta = arq(A, 'volta.sh'), certo = readFileSync(volta); appendFileSync(volta, 'echo x\n'); nada(A, outra);
  rmSync(volta); nada(A, outra); writeFileSync(volta, certo); // a versão anterior, publicada ao fim da volta, não tem volta.sh
  assert.equal(colar(A).status, 0, 'com tudo no lugar, aceita'); assert.ok(existsSync(src));
});

test('P3-DA23-03: só roda o que está na lista, com a senha do volume, na pasta da versão, e devolve o código do script', async t => {
  const { src, bin, arq, colar } = await servidor(t);
  for (const pedido of ['importar-fase3.sh', 'app-no-ar.sh', 'permissoes-runtime.sql', 'verificar-restauracao.mjs', '../deploy/trocar-banco.sh', arq(B), 'volta.sh', '-c']) { const r = colar(A, `w9 '${pedido}'`); assert.equal(r.status, 1, r.saida); assert.match(r.saida, /não é um dos scripts da volta/); assert.equal(r.ran, ''); }
  let r = colar(A, 'w9 fase2-postgres-v3-reverter.sql', { env: { CODIGO: '3' } });
  assert.equal(r.status, 3, 'o código do psql chega ao operador'); assert.equal(r.ran, `${join(src, A, 'sistema/fase3/deploy')}|senha-do-volume|-X -v ON_ERROR_STOP=1 -f ../../fase2/sql/fase2-postgres-v3-reverter.sql\n`);
  assert.doesNotMatch(r.saida, /senha-do-volume/);
  // O Node copiado para a pasta das versões (passo B.4) é achado pela restauração; o da máquina, se houver, tem preferência.
  mkdirSync(join(src, 'node')); writeFileSync(join(src, 'node', 'w9-prova-node'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'psql'), '#!/bin/sh\ncommand -v w9-prova-node\n', { mode: 0o755 }); r = colar(A, 'w9 fase2-postgres-v3-reverter.sql'); assert.equal(r.saida.trim(), join(src, 'node', 'w9-prova-node'));
  // O que o README supõe do serviço do compose.
  const servico = readFileSync(join(DEPLOY, 'compose.vps.yml'), 'utf8').split('\n  importar-fase3:\n')[1].split(/\n {2}\w/)[0];
  for (const trecho of ['image: postgres:16', 'network_mode: host', 'PGDATABASE: w9_demo_sistema', 'W9_DADOS: /w9/dados', '- codigo:/w9/src:ro', '- dados:/w9/dados']) assert.ok(servico.includes(trecho), trecho);
});

test('P3-DA23-03: a reversão do schema recusa com o sistema no ar, ou sem saber se parou, e só roda com ele parado', async t => {
  // Achado no ensaio com o Docker: colada com o app no ar, a reversão tirava a tabela que ele consulta e a tela 09 passava a dar erro.
  const { colar, app, runtime } = await servidor(t), SQL = 'w9 fase2-postgres-v3-reverter.sql', certo = readFileSync(runtime);
  const recusa = motivo => { const r = colar(A, SQL); assert.equal(r.status, 1, r.saida); assert.match(r.saida, motivo); assert.match(r.saida, /Nada foi executado/); assert.equal(r.ran, ''); };
  const { fechar } = await escutar(t, app.porta); recusa(new RegExp(`o sistema está no ar \\(porta ${app.porta}\\)\\. Pare o app \\(docker compose stop app\\)`));
  // Os outros continuam: ou só leem, ou conferem sozinhos (trocar-banco.sh --situacao serve justamente para olhar com ele no ar).
  assert.match(colar(A, 'w9 trocar-banco.sh').saida, /^Uso: /); await fechar();
  for (const semPorta of ['W9_HOST=127.0.0.1\n', null]) { if (semPorta === null) rmSync(runtime); else writeFileSync(runtime, semPorta); recusa(/não deu para confirmar que o sistema está parado/); }
  writeFileSync(runtime, certo); assert.equal(colar(A, SQL, { env: { PGPORT: String(app.porta) } }).status, 1, 'sem ver nem a porta do PostgreSQL, não vê a rede da máquina');
  const r = colar(A, SQL); assert.equal(r.status, 0, r.saida); assert.match(r.ran, /-f \S+fase2-postgres-v3-reverter\.sql\n$/);
});

test('P3-DA23-07: para a versão que usa o mesmo banco, o README não reverte nem restaura; o cuidado com a pilcha vem antes de parar o app', () => {
  // O arquivo que o operador procura na pasta da versão anterior é o que ESTA versão exige do banco: mudando o schema, o README tem de mudar.
  const manifesto = readFileSync(join(SISTEMA, 'fase2/src/esquema-pg.js'), 'utf8').match(/schema-fase2-postgres-v\d+\.json/)[0]; assert.ok(existsSync(join(SISTEMA, 'fase2/sql', manifesto)));
  const secoes = README.split('\n## Voltar atrás\n')[1].split('\n## ')[0].split('\n### ').slice(1), titulos = secoes.map(s => s.split('\n')[0]);
  assert.deepEqual(titulos, ['Antes de parar o app: descontos de pilcha', 'Preparar os comandos', 'Escolher o caminho', 'Trocar os nomes dos bancos']);
  const mesmoBanco = secoes[2].split('\n**A. ')[0]; assert.ok(mesmoBanco.includes('`' + manifesto + '`'), manifesto);
  assert.deepEqual([...mesmoBanco.matchAll(/\bw9 ([\w.-]+)/g)].map(m => m[1]), ['fazer-backup.sh'], 'só o backup, que apenas lê o banco');
});

test('P3-DA23-08: se o comando que lista os descontos falha, ele mesmo manda parar, e o passo 2 diz que a volta não segue sem a lista', t => {
  const passo = README.split('\n### Antes de parar o app')[1].split('\n2. ')[1].split('\n3. ')[0].replace(/\s+/g, ' ');
  for (const trecho of ['**Se o comando falhar, não faça a volta.**', 'sem a contagem no fim, a lista não saiu: tela vazia não é o mesmo que `(0 rows)`', '`docker compose start app`']) assert.ok(passo.includes(trecho), trecho);
  const dir = mkdtempSync(join(tmpdir(), 'w9-lista-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const comando = [...README.matchAll(/```\n([\s\S]*?)```/g)].map(b => b[1]).find(b => b.includes('pesosFiscalizacao'));
  const colar = corpo => {
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\ncat > /dev/null; ${corpo}\n`, { mode: 0o755 });
    const r = spawnSync('bash', ['-c', comando], { encoding: 'utf8', env: { ...process.env, PATH: dir + ':' + process.env.PATH } }); return [r.status, r.stdout, r.stderr];
  };
  assert.deepEqual(colar("echo '(0 rows)'"), [0, '(0 rows)\n', ''], 'com a lista, nenhum aviso');
  // O Docker não roda (1), o PostgreSQL está fora do ar (2) ou a consulta dá erro (3). Os dois últimos, de verdade, estão em postgres.e2e.mjs.
  for (const codigo of [1, 2, 3]) assert.deepEqual(colar(`echo erro >&2; exit ${codigo}`), [1, '', 'erro\nPARE AQUI: a lista falhou. Não faça a volta sem ela.\n']);
});

test('Sem o backup novo, a volta não continua: colado inteiro, o caminho A não reverte, e o texto manda parar nos três caminhos', async t => {
  // Visto ao corrigir a P3-DA23-08: os dois comandos do caminho A eram soltos, e colados juntos a reversão rodava mesmo com o backup falhando.
  const { bin, colar, runtime } = await servidor(t), dados = dirname(runtime), registro = join(dados, 'ordem');
  const secao = README.split('\n### Escolher o caminho\n')[1].split('\n### ')[0], [mesmoBanco, resto] = secao.split('\n**A. '), [a, b] = resto.split('\n**B. ');
  // O PostgreSQL de mentira faz o que o de verdade faria com o backup: grava o dump, o inventário e o resultado do pg_dump.
  writeFileSync(join(bin, 'psql'), `#!/bin/sh
case "$*" in *reverter.sql*) echo reversão >> '${registro}'; exit 0;; esac
echo backup >> '${registro}'; [ "$FALHA" != postgres ] || { echo 'psql: error: connection to server failed' >&2; exit 2; }
for v; do case "$v" in dump=*) echo x > "\${v#dump=}";; inv=*) echo 'formato|w9-inventario-v1' > "\${v#inv=}";; est=*) [ "$FALHA" = pg_dump ] && echo 1 > "\${v#est=}" || echo 0 > "\${v#est=}";; esac; done
`, { mode: 0o755 });
  writeFileSync(join(bin, 'pg_restore'), '#!/bin/sh\n', { mode: 0o755 });
  const bloco = a.match(/```\n([\s\S]*?)\n```/)[1].replaceAll('/w9/dados', dados), linha = secao.match(/`(Backup: \S+\.dump)`/)[1];
  const pronta = new RegExp('^' + linha.replace('/w9/dados', dados).replace('.dump', '\\.dump').replace('<UTC>', '\\d{8}T\\d{6}Z') + ' \\(\\d+ bytes\\)', 'm');
  const rodar = (shell, FALHA) => { rmSync(registro, { force: true }); rmSync(join(dados, 'backups'), { recursive: true, force: true }); const r = colar(A, bloco, { shell, env: { FALHA } }); return { ...r, ordem: readFileSync(registro, 'utf8').trim().split('\n') }; };
  for (const shell of ['sh', 'bash']) {
    for (const [falha, codigo, motivo] of [['postgres', 2, /connection to server failed/], ['pg_dump', 1, /pg_dump falhou \(status 1\)/]]) {
      const r = rodar(shell, falha); assert.deepEqual(r.ordem, ['backup'], 'a reversão não roda'); assert.equal(r.status, codigo); assert.match(r.saida, motivo); assert.doesNotMatch(r.saida, pronta);
    }
    const r = rodar(shell, ''); assert.deepEqual(r.ordem, ['backup', 'reversão']); assert.equal(r.status, 0, r.saida); assert.match(r.saida, pronta, 'a linha que o texto manda procurar é a que o comando escreve');
  }
  const corrido = x => x.replace(/\s+/g, ' ');
  for (const trecho of ['**Em qualquer caminho, a volta só continua com o backup novo feito.**', 'se essa linha não aparecer, pare ali: não reverta, não restaure, não troque o banco e não publique', '`docker compose start app`', '(`w9 fazer-backup.sh /w9/dados/backups`) e, com ele feito, publicar']) assert.ok(corrido(mesmoBanco).includes(trecho), trecho);
  assert.match(corrido(b), /3\. fazer um backup do estado atual \(v3\), com `w9 fazer-backup\.sh \/w9\/dados\/backups`, e guardar fora da VPS\. Sem ele, parar aqui;/);
});
