// Rotas HTTP da fase 3 (etapas 3A, 3B e 3C), montadas sobre o servidor da fase 1 (e da fase 2) sem editar nenhum deles.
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
import { documentosDaInscricao, enviarDocumento, declararNaoSeAplica, devolverDocumento, aprovarDocumento, painelDocumentos, documentosParaAvaliacao, baixarDocumento } from './documento.js';
import { listarOrdens, detalheOrdem, abrirOrdem, ajustarOrdem, sortearProximo, desfazerUltimo, trocarPosicoes, reiniciarOrdem, importarOrdem, publicarOrdem, minhaOrdem, telaoOrdens } from './ordem.js';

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
  '/fase3/fase3.js': ['fase3.js', 'text/javascript; charset=utf-8'],
  '/fase3/fase3.css': ['fase3.css', 'text/css; charset=utf-8'],
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const LIMITE_JSON = 64000, LIMITE_ANEXO = Math.ceil(TAMANHO_MAX_ANEXO / 3) * 4 + 4000;

// relogio: só para teste (prazos). Em operação é Date.now.
export function criarManipuladorFase3({ db, tls = false, relogio = Date.now }) {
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
  function escrever(req, inicial, fn) {
    return transaction(db, () => {
      const u = usuarioDaSessao(db, req);
      if (u.id !== inicial.id || u.evento_id !== inicial.evento_id || u.perfil !== inicial.perfil) fail(401, 'Sessão alterada');
      return fn(u);
    });
  }

  async function tratar(req, res) {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname, m = req.method;
    if (m === 'GET' && arquivos[path]) { const [dados, tipo] = arquivos[path]; enviar(res, 200, dados, tipo); return true; }
    if (!path.startsWith('/api/fase3/')) return false;
    try {
      const u = leitura(() => usuarioDaSessao(db, req));
      const ins = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)(\/enviar|\/devolver|\/aprovar|\/pagamento|\/historico|\/anexos)?$/);
      const anx = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)\/anexos\/([^/]+)$/);
      const dl = path.match(/^\/api\/fase3\/anexos\/([^/]+)$/);
      const pin = path.match(/^\/api\/fase3\/entidades\/([^/]+)\/pin$/);
      const ord = path.match(/^\/api\/fase3\/ordens\/([^/]+)(\/sortear|\/desfazer|\/trocar|\/reiniciar|\/importar|\/publicar)?$/);
      const docs = path.match(/^\/api\/fase3\/inscricoes\/([^/]+)\/documentos(?:\/([a-z_]+)(\/nao-se-aplica|\/devolver|\/aprovar)?)?$/);
      const dldoc = path.match(/^\/api\/fase3\/documentos\/([^/]+)$/);
      const agora = relogio();
      if (m === 'GET' && path === '/api/fase3/documentos') return enviar(res, 200, leitura(() => painelDocumentos(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/documentos-para-avaliacao') return enviar(res, 200, leitura(() => documentosParaAvaliacao(db, u))), true;
      if (m === 'GET' && dldoc) {
        const a = leitura(() => baixarDocumento(db, u, dldoc[1]));
        res.writeHead(200, { ...cabecalhos(a.mime), 'Content-Disposition': 'attachment; filename="documento"; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'Content-Length': a.conteudo.length });
        res.end(a.conteudo); return true;
      }
      if (docs) {
        const [, idIns, tipo, sub] = docs;
        if (m === 'GET' && !tipo) return enviar(res, 200, leitura(() => documentosDaInscricao(db, u, idIns))), true;
        if (m === 'POST' && tipo && !sub) { const b = await corpo(req, LIMITE_ANEXO); return enviar(res, 201, escrever(req, u, x => enviarDocumento(db, x, idIns, tipo, b, agora))), true; }
        if (m === 'POST' && sub === '/nao-se-aplica') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => declararNaoSeAplica(db, x, idIns, tipo, b, agora))), true; }
        if (m === 'POST' && sub === '/devolver') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => devolverDocumento(db, x, idIns, tipo, b))), true; }
        if (m === 'POST' && sub === '/aprovar') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => aprovarDocumento(db, x, idIns, tipo, b))), true; }
      }
      if (m === 'GET' && path === '/api/fase3/ordens') return enviar(res, 200, leitura(() => listarOrdens(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/ordens') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => abrirOrdem(db, x, b))), true; }
      if (m === 'GET' && path === '/api/fase3/minha-ordem') return enviar(res, 200, leitura(() => minhaOrdem(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/telao/ordens') return enviar(res, 200, leitura(() => telaoOrdens(db, u))), true;
      if (ord) {
        const [, idOrd, sub] = ord, acoes = { '/sortear': sortearProximo, '/desfazer': desfazerUltimo, '/trocar': trocarPosicoes, '/reiniciar': reiniciarOrdem, '/importar': importarOrdem, '/publicar': publicarOrdem };
        if (m === 'GET' && !sub) return enviar(res, 200, leitura(() => detalheOrdem(db, u, idOrd))), true;
        if (m === 'PUT' && !sub) { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => ajustarOrdem(db, x, idOrd, b))), true; }
        if (m === 'POST' && sub) { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => acoes[sub](db, x, idOrd, b ?? {}))), true; }
      }
      if (m === 'GET' && path === '/api/fase3/config') return enviar(res, 200, leitura(() => lerConfig(db, u))), true;
      if (m === 'PUT' && path === '/api/fase3/config') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => salvarConfig(db, x, b?.config, b?.versao))), true; }
      if (m === 'GET' && path === '/api/fase3/entidades') return enviar(res, 200, leitura(() => listarEntidades(db, u))), true;
      if (m === 'POST' && path === '/api/fase3/entidades') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => criarEntidade(db, x, b))), true; }
      if (m === 'POST' && pin) { await corpo(req); return enviar(res, 200, escrever(req, u, x => reemitirPinEntidade(db, x, pin[1]))), true; }
      if (m === 'GET' && path === '/api/fase3/gestao') return enviar(res, 200, leitura(() => gestao(db, u, agora))), true;
      if (m === 'GET' && path === '/api/fase3/aprovadas') return enviar(res, 200, leitura(() => inscricoesAprovadas(db, u))), true;
      if (m === 'GET' && path === '/api/fase3/portal') return enviar(res, 200, leitura(() => portal(db, u, agora))), true;
      if (m === 'POST' && path === '/api/fase3/inscricoes') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => criarInscricao(db, x, b, agora))), true; }
      if (m === 'GET' && dl) {
        const a = leitura(() => baixarAnexo(db, u, dl[1]));
        res.writeHead(200, { ...cabecalhos(a.mime), 'Content-Disposition': 'attachment; filename="anexo"; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'Content-Length': a.conteudo.length });
        res.end(a.conteudo); return true;
      }
      if (m === 'DELETE' && anx) { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => removerAnexo(db, x, anx[1], anx[2], b, agora))), true; }
      if (ins) {
        const [, idIns, sub] = ins;
        if (m === 'GET' && !sub) return enviar(res, 200, leitura(() => detalhe(db, u, idIns))), true;
        if (m === 'GET' && sub === '/historico') return enviar(res, 200, leitura(() => historicoInscricao(db, u, idIns))), true;
        if (m === 'PUT' && !sub) { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => salvarDados(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/enviar') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => enviarInscricao(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/anexos') { const b = await corpo(req, LIMITE_ANEXO); return enviar(res, 201, escrever(req, u, x => anexar(db, x, idIns, b, agora))), true; }
        if (m === 'POST' && sub === '/devolver') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => devolver(db, x, idIns, b))), true; }
        if (m === 'POST' && sub === '/aprovar') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => aprovar(db, x, idIns, b))), true; }
        if (m === 'POST' && sub === '/pagamento') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => definirPagamento(db, x, idIns, b))), true; }
      }
      fail(404, 'Não encontrado');
    } catch (e) {
      if (res.headersSent) { res.end(); return true; }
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
  instalarFase3(opcoes.db);
  const f3 = criarManipuladorFase3(opcoes);
  const originais = app.listeners('request');
  app.removeAllListeners('request');
  app.on('request', (req, res) => {
    f3.tratar(req, res).then(tratado => { if (!tratado) for (const l of originais) l.call(app, req, res); })
      .catch(e => { console.error('fase3:', e); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  });
  return f3;
}
