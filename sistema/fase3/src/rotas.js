// Rotas HTTP da fase 3 (etapas 3A a 3D), montadas sobre o servidor da fase 1 (e da fase 2) sem editar nenhum deles.
// Mesma origem, mesmas sessões (/api/login da fase 1), mesmos cabeçalhos de segurança.
// Só trata /fase3/* (páginas) e /api/fase3/*; todo o resto segue para os manipuladores anteriores, intactos.
import { readFileSync } from 'node:fs';
import { transaction } from '../../fase1/src/fase1-db.js';
import { usuarioDaSessao } from '../../fase2/src/contexto.js';
import { instalarFase3 } from './esquema.js';
import { fail } from './erros.js';
import {
  lerConfig, salvarConfig, listarEntidades, criarEntidade, reemitirPinEntidade, portal, criarInscricao, salvarDados, enviarInscricao,
  anexar, removerAnexo, baixarAnexo, detalhe, devolver, aprovar, definirPagamento, gestao, historicoInscricao, inscricoesAprovadas, TAMANHO_MAX_ANEXO,
} from './inscricao.js';
import { documentosDaInscricao, enviarDocumento, devolverDocumento, aprovarDocumento, painelDocumentos, baixarDocumento } from './documento.js';
import { configSubstituicao, salvarConfigSubstituicao, substituicoesDaInscricao, painelSubstituicoes, pedirSubstituicao, cancelarSubstituicao,
  pedirAjuste, aprovarSubstituicao, baixarAnexoSubstituicao } from './substituicao.js';
import { emitirCrachas, portariaDoGrupo, painelPortaria, crachasParaImprimir, lerCracha, confirmarCracha, registrarDivergencia, decidirDivergencia, liberarGrupo, chaveCrachas,
  listarContasPortaria, criarContaDaPortaria, reemitirPinPortaria } from './portaria.js';
import { listarOrdens, detalheOrdem, abrirOrdem, ajustarOrdem, sortearProximo, desfazerUltimo, trocarPosicoes, reiniciarOrdem, importarOrdem, publicarOrdem, minhaOrdem, telaoOrdens, ACOES_DUPLA, conferirSegundo, recusaSegundo } from './ordem.js';

const ESTATICOS = {
  '/fase3/inscricao': ['inscricao.html', 'text/html; charset=utf-8'],
  '/fase3/inscricao.js': ['inscricao.js', 'text/javascript; charset=utf-8'],
  '/fase3/inscricoes': ['gestao.html', 'text/html; charset=utf-8'],
  '/fase3/gestao.js': ['gestao.js', 'text/javascript; charset=utf-8'],
  '/fase3/ordem': ['ordem.html', 'text/html; charset=utf-8'],
  '/fase3/ordem.js': ['ordem.js', 'text/javascript; charset=utf-8'],
  '/fase3/ata': ['ata.html', 'text/html; charset=utf-8'],
  '/fase3/ata.js': ['ata.js', 'text/javascript; charset=utf-8'],
  '/fase3/telao-ordem': ['telao-ordem.html', 'text/html; charset=utf-8'],
  '/fase3/telao-ordem.js': ['telao-ordem.js', 'text/javascript; charset=utf-8'],
  '/fase3/documentos': ['documentos.html', 'text/html; charset=utf-8'],
  '/fase3/documentos.js': ['documentos.js', 'text/javascript; charset=utf-8'],
  '/fase3/substituicoes': ['substituicoes.html', 'text/html; charset=utf-8'],
  '/fase3/substituicoes.js': ['substituicoes.js', 'text/javascript; charset=utf-8'],
  '/fase3/portaria': ['portaria.html', 'text/html; charset=utf-8'],
  '/fase3/portaria.js': ['portaria.js', 'text/javascript; charset=utf-8'],
  '/fase3/crachas': ['crachas.html', 'text/html; charset=utf-8'],
  '/fase3/crachas.js': ['crachas.js', 'text/javascript; charset=utf-8'],
  '/fase3/fase3.js': ['fase3.js', 'text/javascript; charset=utf-8'],
  '/fase3/fase3.css': ['fase3.css', 'text/css; charset=utf-8'],
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
// Mesmos códigos que as fases 1 e 2 tratam como banco PostgreSQL indisponível (fase1/src/server.js, fase2/src/rotas.js).
const indisponivelPg = e => e instanceof AggregateError ? e.errors.some(indisponivelPg)
  : /^(W9_PG_INDISPONIVEL|W9_PG_ESCRITOR_OCUPADO|W9_CONEXAO_ENCERRADA|W9_SCHEMA_SESSAO|W9_PG_DURABILIDADE|08[A-Z0-9]{3}|57P0[123]|53300|55P03|57014|ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT)$/.test(e?.code ?? '');
const ESPERA_ESCRITOR_MS = 1500;
const LIMITE_JSON = 64000, LIMITE_ANEXO = Math.ceil(TAMANHO_MAX_ANEXO / 3) * 4 + 4000;

// Reauditoria do PR #20, P2-020-01: a conta 'portaria' só alcança a tela 21. Lista FECHADA, conferida antes de qualquer
// rota da fase 3; o que não está aqui recebe 403 sem executar nada. As verificações internas de cada função continuam
// valendo (evento da sessão, perfil, situação do grupo). Emitir e imprimir crachás e as contas da portaria ficam de fora.
const RESERVADOS_PORTARIA = new Set(['contas', 'crachas', 'divergencias']);
const ROTAS_PORTARIA = [
  ['GET', /^\/api\/fase3\/portaria$/],
  ['GET', /^\/api\/fase3\/portaria\/([^/]+)$/],
  ['POST', /^\/api\/fase3\/portaria\/([^/]+)\/(?:ler|confirmar|divergencia|liberar)$/],
  ['POST', /^\/api\/fase3\/portaria\/([^/]+)\/divergencias\/[^/]+\/decidir$/],
];
export function rotaDaPortaria(metodo, caminho) {
  return ROTAS_PORTARIA.some(([m, re]) => { const x = m === metodo && caminho.match(re); return !!x && !RESERVADOS_PORTARIA.has(x[1] ?? ''); });
}

// relogio: só para teste (prazos). Em operação é Date.now.
export function criarManipuladorFase3({ db, tls = false, relogio = Date.now, segredo }) {
  const chaveCracha = chaveCrachas(segredo);  // P3-GERAL-11: sem segredo, a fase 3 não sobe (fail-closed)
  const arquivos = Object.fromEntries(Object.entries(ESTATICOS).map(([k, [f, t]]) => [k, [readFileSync(new URL('../public/' + f, import.meta.url)), t]]));
  const cabecalhos = tipo => ({ 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP,
    'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', ...(tls ? { 'Strict-Transport-Security': 'max-age=63072000' } : {}) });
  const enviar = (res, status, dados, tipo = 'application/json; charset=utf-8') => { res.writeHead(status, cabecalhos(tipo)); res.end(tipo.startsWith('application/json') ? JSON.stringify(dados) : dados); };
  const leitura = fn => transaction(db, fn, { leitura: true });

  async function corpo(req, limite = LIMITE_JSON) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Use JSON');
    let n = 0; const partes = [];
    for await (const x of req) { n += x.length; if (n > limite) fail(413, 'Dados excessivos'); partes.push(x); }
    try { return JSON.parse(Buffer.concat(partes)); } catch { fail(400, 'JSON inválido'); }
  }
  // Escrita: a sessão é relida dentro da transação (sessão revogada ou alterada não grava), como nas fases 1 e 2.
  // Auditoria geral P2-GERAL-05: no PostgreSQL, escritor único ocupado (W9_PG_ESCRITOR_OCUPADO, recusado ANTES de executar
  // a função) é aguardado por até 1,5 s, como nas fases 1 e 2; persistindo, a resposta é 503 controlado (abaixo).
  async function escrever(req, inicial, fn) {
    const prazo = performance.now() + ESPERA_ESCRITOR_MS;
    for (;;) {
      try {
        return transaction(db, () => {
          const u = usuarioDaSessao(db, req);
          if (u.id !== inicial.id || u.evento_id !== inicial.evento_id || u.perfil !== inicial.perfil) fail(401, 'Sessão alterada');
          return fn(u);
        });
      } catch (e) {
        if (e.code !== 'W9_PG_ESCRITOR_OCUPADO' || performance.now() >= prazo) throw e;
        await new Promise(r => setTimeout(r, 25));
      }
    }
  }

  async function tratar(req, res) {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname, m = req.method;
    if (m === 'GET' && arquivos[path]) { const [dados, tipo] = arquivos[path]; enviar(res, 200, dados, tipo); return true; }
    if (!path.startsWith('/api/fase3/')) return false;
    try {
      const u = leitura(() => usuarioDaSessao(db, req));
      if (u.perfil === 'portaria' && !rotaDaPortaria(m, path)) fail(403, 'A conta da portaria só opera a tela 21', { code: 'W9_FASE3_PORTARIA_FORA_DA_TELA' });
      const ins = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)(\/enviar|\/devolver|\/aprovar|\/pagamento|\/historico|\/anexos)?$/);
      const anx = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)\/anexos\/([^/]+)$/);
      const dl = path.match(/^\/api\/fase3\/anexos\/([^/]+)$/);
      const pin = path.match(/^\/api\/fase3\/entidades\/([^/]+)\/pin$/);
      const ord = path.match(/^\/api\/fase3\/ordens\/([^/]+)(\/sortear|\/desfazer|\/trocar|\/reiniciar|\/importar|\/publicar)?$/);
      const docs = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)\/documentos(?:\/([a-z_]+)(\/devolver|\/aprovar)?)?$/);
      const dldoc = path.match(/^\/api\/fase3\/documentos\/([^/]+)$/);
      const agora = relogio();
      const subs = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)\/substituicoes$/);
      const sub1 = path.match(/^\/api\/fase3\/substituicoes\/([^/]+)\/(ajuste|aprovar|cancelar)$/);
      const dlsub = path.match(/^\/api\/fase3\/substituicoes\/anexos\/([^/]+)$/);
      const port = path.match(/^\/api\/fase3\/portaria\/([^/]+)(\/ler|\/confirmar|\/divergencia|\/liberar|\/crachas)?$/);
      const div = path.match(/^\/api\/fase3\/portaria\/([^/]+)\/divergencias\/([^/]+)\/decidir$/);
      const pinPort = path.match(/^\/api\/fase3\/portaria\/contas\/([^/]+)\/pin$/);
      const arquivo = a => { res.writeHead(200, { ...cabecalhos(a.mime), 'Content-Disposition': 'attachment; filename="anexo"; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'Content-Length': a.conteudo.length }); res.end(a.conteudo); return true; };
      // Etapa 3D: substituição de dançarino (tela 22)
      if (m === 'GET' && path === '/api/fase3/substituicoes') return enviar(res, 200, leitura(() => painelSubstituicoes(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/substituicoes/config') return enviar(res, 200, leitura(() => configSubstituicao(db, u.evento_id))), true;
      if (m === 'PUT' && path === '/api/fase3/substituicoes/config') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => salvarConfigSubstituicao(db, x, b))), true; }
      if (m === 'GET' && dlsub) return arquivo(leitura(() => baixarAnexoSubstituicao(db, u, dlsub[1])));
      if (subs && m === 'GET') return enviar(res, 200, leitura(() => substituicoesDaInscricao(db, u, subs[1], agora))), true;
      if (subs && m === 'POST') { const b = await corpo(req, LIMITE_ANEXO * 2); return enviar(res, 201, await escrever(req, u, x => pedirSubstituicao(db, x, subs[1], b, agora))), true; }
      if (sub1 && m === 'POST') {
        const b = await corpo(req), acao = { ajuste: pedirAjuste, aprovar: aprovarSubstituicao, cancelar: cancelarSubstituicao }[sub1[2]];
        return enviar(res, 200, await escrever(req, u, x => acao(db, x, sub1[1], b))), true;
      }
      // Etapa 3D: portaria (tela 21)
      if (m === 'GET' && path === '/api/fase3/portaria') return enviar(res, 200, leitura(() => painelPortaria(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/portaria/crachas') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => emitirCrachas(db, x, b))), true; }
      // Contas de perfil 'portaria' (fase 1 v9): só a organização cria e reemite PIN. Antes da rota genérica do grupo.
      if (m === 'GET' && path === '/api/fase3/portaria/contas') return enviar(res, 200, leitura(() => listarContasPortaria(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/portaria/contas') { const b = await corpo(req); return enviar(res, 201, await escrever(req, u, x => criarContaDaPortaria(db, x, b))), true; }
      if (m === 'POST' && pinPort) { await corpo(req); return enviar(res, 200, await escrever(req, u, x => reemitirPinPortaria(db, x, pinPort[1]))), true; }
      if (div && m === 'POST') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => decidirDivergencia(db, x, div[1], div[2], b))), true; }
      if (port) {
        const [, idIns, acao] = port;
        if (m === 'GET' && !acao) return enviar(res, 200, leitura(() => portariaDoGrupo(db, u, idIns))), true;
        if (m === 'GET' && acao === '/crachas') return enviar(res, 200, leitura(() => crachasParaImprimir(db, u, idIns, chaveCracha))), true;
        if (m === 'POST' && acao === '/ler') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => lerCracha(db, x, idIns, b, chaveCracha))), true; }
        if (m === 'POST' && acao === '/confirmar') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => confirmarCracha(db, x, idIns, b, chaveCracha))), true; }
        if (m === 'POST' && acao === '/divergencia') { const b = await corpo(req); return enviar(res, 201, await escrever(req, u, x => registrarDivergencia(db, x, idIns, b))), true; }
        if (m === 'POST' && acao === '/liberar') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => liberarGrupo(db, x, idIns, b))), true; }
      }
      if (m === 'GET' && path === '/api/fase3/documentos') return enviar(res, 200, leitura(() => painelDocumentos(db, u))), true;
      if (m === 'GET' && dldoc) {
        const a = leitura(() => baixarDocumento(db, u, dldoc[1]));
        res.writeHead(200, { ...cabecalhos(a.mime), 'Content-Disposition': 'attachment; filename="documento"; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'Content-Length': a.conteudo.length });
        res.end(a.conteudo); return true;
      }
      if (docs) {
        const [, idIns, tipo, sub] = docs;
        if (m === 'GET' && !tipo) return enviar(res, 200, leitura(() => documentosDaInscricao(db, u, idIns))), true;
        if (m === 'POST' && tipo && !sub) { const b = await corpo(req, LIMITE_ANEXO); return enviar(res, 201, await escrever(req, u, x => enviarDocumento(db, x, idIns, tipo, b))), true; }
        if (m === 'POST' && sub === '/devolver') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => devolverDocumento(db, x, idIns, tipo, b))), true; }
        if (m === 'POST' && sub === '/aprovar') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => aprovarDocumento(db, x, idIns, tipo, b))), true; }
      }
      if (m === 'GET' && path === '/api/fase3/ordens') return enviar(res, 200, leitura(() => listarOrdens(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/ordens') { const b = await corpo(req); return enviar(res, 201, await escrever(req, u, x => abrirOrdem(db, x, b))), true; }
      if (m === 'GET' && path === '/api/fase3/minha-ordem') return enviar(res, 200, leitura(() => minhaOrdem(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/telao/ordens') return enviar(res, 200, leitura(() => telaoOrdens(db, u))), true;
      if (ord) {
        const [, idOrd, sub] = ord, acoes = { '/sortear': sortearProximo, '/desfazer': desfazerUltimo, '/trocar': trocarPosicoes, '/reiniciar': reiniciarOrdem, '/importar': importarOrdem, '/publicar': publicarOrdem };
        if (m === 'GET' && !sub) return enviar(res, 200, leitura(() => detalheOrdem(db, u, idOrd))), true;
        if (m === 'PUT' && !sub) { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => ajustarOrdem(db, x, idOrd, b))), true; }
        if (m === 'POST' && sub) {
          const b = (await corpo(req)) ?? {};
          // P2-GERAL-09: desfazer, trocar e reiniciar conferem o segundo responsável numa transação própria (a tentativa
          // fica contada mesmo se o PIN errar) e só então executam a ação, que reconfere a conta dentro da sua transação.
          let segundo = null;
          if (ACOES_DUPLA.has(sub.slice(1))) { segundo = await escrever(req, u, x => conferirSegundo(db, x, b.segundo, agora)); if (!segundo.ok) recusaSegundo(segundo); }
          return enviar(res, 200, await escrever(req, u, x => acoes[sub](db, x, idOrd, b, segundo))), true;
        }
      }
      if (m === 'GET' && path === '/api/fase3/config') return enviar(res, 200, leitura(() => lerConfig(db, u))), true;
      if (m === 'PUT' && path === '/api/fase3/config') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => salvarConfig(db, x, b?.config, b?.versao))), true; }
      if (m === 'GET' && path === '/api/fase3/entidades') return enviar(res, 200, leitura(() => listarEntidades(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/entidades') { const b = await corpo(req); return enviar(res, 201, await escrever(req, u, x => criarEntidade(db, x, b))), true; }
      if (m === 'POST' && pin) { await corpo(req); return enviar(res, 200, await escrever(req, u, x => reemitirPinEntidade(db, x, pin[1]))), true; }
      if (m === 'GET' && path === '/api/fase3/gestao') return enviar(res, 200, leitura(() => gestao(db, u, agora))), true;
      if (m === 'GET' && path === '/api/fase3/aprovadas') return enviar(res, 200, leitura(() => inscricoesAprovadas(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/portal') return enviar(res, 200, leitura(() => portal(db, u, agora))), true;
      if (m === 'POST' && path === '/api/fase3/inscricoes') { const b = await corpo(req); return enviar(res, 201, await escrever(req, u, x => criarInscricao(db, x, b, agora))), true; }
      if (m === 'GET' && dl) {
        const a = leitura(() => baixarAnexo(db, u, dl[1]));
        res.writeHead(200, { ...cabecalhos(a.mime), 'Content-Disposition': 'attachment; filename="anexo"; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'Content-Length': a.conteudo.length });
        res.end(a.conteudo); return true;
      }
      if (m === 'DELETE' && anx) { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => removerAnexo(db, x, anx[1], anx[2], b, agora))), true; }
      if (ins) {
        const [, idIns, sub] = ins;
        if (m === 'GET' && !sub) return enviar(res, 200, leitura(() => detalhe(db, u, idIns))), true;
        if (m === 'GET' && sub === '/historico') return enviar(res, 200, leitura(() => historicoInscricao(db, u, idIns))), true;
        if (m === 'PUT' && !sub) { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => salvarDados(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/enviar') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => enviarInscricao(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/anexos') { const b = await corpo(req, LIMITE_ANEXO); return enviar(res, 201, await escrever(req, u, x => anexar(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/devolver') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => devolver(db, x, idIns, b))), true; }
        if (m === 'POST' && sub === '/aprovar') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => aprovar(db, x, idIns, b))), true; }
        if (m === 'POST' && sub === '/pagamento') { const b = await corpo(req); return enviar(res, 200, await escrever(req, u, x => definirPagamento(db, x, idIns, b))), true; }
      }
      fail(404, 'Não encontrado');
    } catch (e) {
      if (res.headersSent) { res.end(); return true; }
      if (db.backend === 'postgresql' && indisponivelPg(e)) {
        const ocupado = e.code === 'W9_PG_ESCRITOR_OCUPADO';
        res.setHeader('Retry-After', '2');
        return enviar(res, 503, ocupado
          ? { erro: 'Banco ocupado por outra gravação: nada foi gravado, tente de novo em instantes.', codigo: 'W9_FASE3_BANCO_OCUPADO' }
          : { erro: 'Banco local indisponível. Preserve a cópia local e confirme o estado antes de reenviar.', codigo: 'W9_FASE3_BANCO_INDISPONIVEL' }), true;
      }
      const status = Number.isInteger(e.status) ? e.status : 500;
      if (status === 500) console.error('fase3:', e);
      enviar(res, status, { erro: status === 500 ? 'Erro interno' : e.message, ...(e.code ? { codigo: e.code } : {}), ...(e.conferencia ? { conferencia: e.conferencia } : {}), ...(Array.isArray(e.detalhes) ? { detalhes: e.detalhes } : {}), ...(Number.isInteger(e.versao) ? { versao: e.versao } : {}) });
      return true;
    }
  }
  return { tratar };
}

// Acopla a fase 3 a um servidor criado por createApp() da fase 1 (com ou sem a fase 2 montada antes).
export function montarFase3(app, opcoes) {
  // Em PostgreSQL, instalarFase3 mede o schema w9_fase3 e devolve o banco adaptado (tabelas qualificadas, arquivos em base64).
  const db = instalarFase3(opcoes.db);
  const f3 = criarManipuladorFase3({ ...opcoes, db });
  const originais = app.listeners('request');
  app.removeAllListeners('request');
  app.on('request', (req, res) => {
    f3.tratar(req, res).then(tratado => { if (!tratado) for (const l of originais) l.call(app, req, res); })
      .catch(e => { console.error('fase3:', e); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  });
  return f3;
}
