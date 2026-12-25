// Verificação de fumaça do sistema com a fase 3 (loopback, só leitura): primeiro a verificação da fase 2, sem mudanças,
// depois as rotas da fase 3 sobre o PostgreSQL. Imprime só estados HTTP; PINs e tokens nunca são impressos.
// Com o endereço público, confere também pelo Traefik se o limite de logins conta por quem acessa (conferir-proxy.mjs).
// Uso: node verificar-no-ar.mjs DIRETORIO_DE_DADOS PORTA_APP [https://endereco-publico]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [dir, porta, publico] = process.argv.slice(2);
let falhou = false;
try { process.stdout.write(execFileSync(process.execPath, [fileURLToPath(new URL('../../fase2/deploy/verificar-no-ar.mjs', import.meta.url)), dir, porta], { encoding: 'utf8' })); }
catch (e) { process.stdout.write(String(e.stdout ?? '')); falhou = true; }
const base = 'http://127.0.0.1:' + porta;
const req = async (caminho, { metodo = 'GET', corpo, token } = {}) => {
  const r = await fetch(base + caminho, { method: metodo, headers: { ...(corpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await r.text(); let json = null; try { json = JSON.parse(texto); } catch { /* página */ }
  return { status: r.status, json, texto };
};
let ok = 0, total = 0;
const checa = (nome, cond, detalhe = '') => { total++; if (cond) ok++; console.log((cond ? 'OK   ' : 'FALHA') + ' ' + nome + (detalhe ? ' ' + detalhe : '')); };
const { evento, contas } = JSON.parse(readFileSync(join(dir, 'credenciais-sinteticas.json'), 'utf8'));
const coord = contas.find(c => c.login === 'coord');
for (const p of ['/fase3/inscricoes', '/fase3/ordem', '/fase3/documentos', '/fase3/substituicoes', '/fase3/portaria', '/fase3/crachas'])
  checa('GET ' + p, (await req(p)).status === 200);
checa('/api/fase3/gestao sem login recusado', (await req('/api/fase3/gestao')).status === 401);
const login = await req('/api/login', { metodo: 'POST', corpo: { evento, login: coord.login, pin: coord.pin } });
const token = login.json?.token;
checa('login do coordenador sintético', login.status === 200 && /^[a-f0-9]{64}$/.test(token ?? ''), 'status ' + login.status);
if (token) {
  for (const c of ['/api/fase3/config', '/api/fase3/entidades', '/api/fase3/gestao', '/api/fase3/ordens', '/api/fase3/documentos', '/api/fase3/substituicoes', '/api/fase3/portaria']) {
    const r = await req(c, { token });
    // Evento sem inscrições abertas ainda: documentos e substituições respondem 409 W9_FASE3_SEM_CONFIGURACAO (esperado).
    const semConfig = r.status === 409 && r.json?.codigo === 'W9_FASE3_SEM_CONFIGURACAO';
    checa('GET ' + c + ' (fase 3 sobre PostgreSQL)', (r.status === 200 || semConfig) && r.json !== null && typeof r.json === 'object', 'status ' + r.status + (semConfig ? ' (inscrições ainda não abertas)' : ''));
  }
  await req('/api/logout', { metodo: 'POST', token });
}
if (publico) {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./conferir-proxy.mjs', import.meta.url)), dir, publico], { encoding: 'utf8' });
  checa('endereço público:', r.status === 0, (r.stdout ?? '').trim().replace(/^(OK|FALHA) +/, ''));
}
console.log('VERIFICACAO FASE 3 ' + ok + '/' + total);
process.exit(ok === total && !falhou ? 0 : 1);
