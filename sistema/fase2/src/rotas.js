// Rotas HTTP da fase 2, montadas sobre o servidor da fase 1 sem editar server.js.
// Mesma origem, mesmas sessões (/api/login da fase 1), mesmos cabeçalhos de segurança.
// Tempo real por streaming HTTP (text/event-stream) a partir do servidor local:
// sem Supabase Realtime no caminho crítico (ADR 001).
import { readFileSync } from 'node:fs';
import { transaction } from '../../fase1/src/fase1-db.js';
import { registrarGuardaManifesto } from '../../fase1/src/apuracao.js';
import { guardaManifesto } from './guarda-manifesto.js';
import { fail } from './erros.js';
import { instalarFase2, adaptarBanco } from './esquema.js';
import { usuarioDaSessao, criarVerificador } from './contexto.js';
import { lerConfiguracao, salvarConfiguracao, duplicarConfiguracao, eventosDaOrganizacao } from './rodeio.js';
import { listarParaRevisao, painelRevisao, registrarAcao, liberarQuesito } from './revisao.js';
import { painelCoordenacao, acaoTablado } from './coordenacao.js';

const ESTATICOS = {
  '/fase2/revisor': ['revisor.html', 'text/html; charset=utf-8'],
  '/fase2/coordenacao': ['coordenacao.html', 'text/html; charset=utf-8'],
  '/fase2/rodeio': ['rodeio.html', 'text/html; charset=utf-8'],
  '/fase2/comum.js': ['comum.js', 'text/javascript; charset=utf-8'],
  '/fase2/revisor.js': ['revisor.js', 'text/javascript; charset=utf-8'],
  '/fase2/coordenacao.js': ['coordenacao.js', 'text/javascript; charset=utf-8'],
  '/fase2/rodeio.js': ['rodeio.js', 'text/javascript; charset=utf-8'],
  '/fase2/movimento.js': ['movimento.js', 'text/javascript; charset=utf-8'],
  '/fase2/ligacao.js': ['ligacao.js', 'text/javascript; charset=utf-8'],
  '/fase2/fase2.css': ['fase2.css', 'text/css; charset=utf-8'],
};
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

// Escrita no fluxo ao vivo com controle de backpressure (P3-F2-13):
// - write() devolvendo false marca o fluxo como "aguardando drain" e os ciclos seguintes não escrevem;
// - se o buffer pendente passar de limiteBuffer, ou o cliente ficar sem drenar por esperaMaxMs, o fluxo é encerrado;
// - erros de socket encerram o fluxo e liberam o timer.
export function escritorDeFluxo(res, { limiteBuffer = 1 << 20, esperaMaxMs = 30000 } = {}, encerrar) {
  let aguardando = false, desde = 0;
  res.on('drain', () => { aguardando = false; });
  return {
    get aguardando() { return aguardando; },
    escrever(texto, agora = Date.now()) {
      if (res.writableEnded || res.destroyed) { encerrar('fechado'); return false; }
      if (aguardando) {
        if (agora - desde > esperaMaxMs) encerrar('cliente lento');
        return false;
      }
      if (res.writableLength + Buffer.byteLength(texto) > limiteBuffer) { encerrar('buffer excedido'); return false; }
      if (!res.write(texto)) { aguardando = true; desde = agora; }
      return true;
    },
  };
}

export function criarManipuladorFase2({ db: bancoOriginal, secret, tls = false, intervaloMs = 2000, maxFluxos = 50, limiteBuffer, esperaMaxMs, batidaMs = 15000 }) {
  const db = adaptarBanco(bancoOriginal);
  const verificar = criarVerificador(db, secret);
  const arquivos = Object.fromEntries(Object.entries(ESTATICOS).map(([k, [f, t]]) => [k, [readFileSync(new URL('../public/' + f, import.meta.url)), t]]));
  const fluxos = new Set();
  // Um cálculo do painel por evento e intervalo, compartilhado por todas as conexões ao vivo,
  // para não bloquear o servidor local (que também recebe os envios dos tablets).
  const cache = new Map();
  const painelCompartilhado = u => {
    const c = cache.get(u.evento_id);
    if (c && performance.now() - c.em < intervaloMs * 0.9) return c.painel;
    const painel = painelCoordenacao(db, u, verificar);
    cache.set(u.evento_id, { em: performance.now(), painel });
    return painel;
  };
  const leitura = fn => transaction(db, fn, { leitura: true });
  const cabecalhos = tipo => ({ 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', ...(tls ? { 'Strict-Transport-Security': 'max-age=86400' } : {}) });
  const enviar = (res, status, dados, tipo = 'application/json; charset=utf-8') => { res.writeHead(status, cabecalhos(tipo)); res.end(tipo.startsWith('application/json') ? JSON.stringify(dados) : dados); };

  async function corpo(req) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Use JSON');
    let n = 0; const partes = [];
    for await (const x of req) { n += x.length; if (n > 64000) fail(413, 'Dados excessivos'); partes.push(x); }
    try { return JSON.parse(Buffer.concat(partes)); } catch { fail(400, 'JSON inválido'); }
  }
  // Escrita: a sessão é relida dentro da transação, como na fase 1 (sessão revogada não grava).
  function escrever(req, inicial, fn) {
    cache.clear();
    return transaction(db, () => {
      const u = usuarioDaSessao(db, req);
      if (u.id !== inicial.id || u.evento_id !== inicial.evento_id || u.perfil !== inicial.perfil || u.quesito !== inicial.quesito) fail(401, 'Sessão alterada');
      return fn(u);
    });
  }

  function aoVivo(req, res, u) {
    if (u.perfil !== 'coordenador') fail(403, 'Somente coordenação');
    if (fluxos.size >= maxFluxos || [...fluxos].filter(f => f.usuario === u.id).length >= 4) fail(429, 'Muitas conexões ao vivo abertas');
    res.writeHead(200, { ...cabecalhos('text/event-stream; charset=utf-8'), Connection: 'keep-alive' });
    const fluxo = { usuario: u.id, versao: null, batida: 0, timer: null, motivo: null, fim: motivo => { fluxo.motivo ??= motivo ?? 'fim'; clearInterval(fluxo.timer); fluxos.delete(fluxo); if (!res.writableEnded && !res.destroyed) res.end(); } };
    const saida = escritorDeFluxo(res, { limiteBuffer, esperaMaxMs }, motivo => { fluxo.fim(motivo); if (!res.destroyed) res.destroy(); });
    fluxos.add(fluxo);
    const tique = () => {
      if (!fluxos.has(fluxo)) return;
      if (saida.aguardando) { saida.escrever(''); return; } // cliente ainda não drenou: não acumula painéis
      try {
        const painel = leitura(() => { const atual = usuarioDaSessao(db, req); if (atual.id !== u.id || atual.perfil !== 'coordenador') fail(401, 'Sessão alterada'); return painelCompartilhado(atual); });
        if (painel.versao !== fluxo.versao) { if (saida.escrever('event: painel\ndata: ' + JSON.stringify(painel) + '\n\n')) { fluxo.versao = painel.versao; fluxo.batida = 0; } }
        else if (++fluxo.batida * intervaloMs >= batidaMs) { saida.escrever(': ativo\n\n'); fluxo.batida = 0; }
      } catch (e) {
        saida.escrever('event: erro\ndata: ' + JSON.stringify({ status: e.status ?? 503, erro: e.status ? e.message : 'Servidor local indisponível' }) + '\n\n');
        fluxo.fim('erro');
      }
    };
    res.on('error', () => fluxo.fim('erro de socket'));
    req.on('error', () => fluxo.fim('erro de socket'));
    req.on('close', () => fluxo.fim('cliente desconectou'));
    res.on('close', () => fluxo.fim('cliente desconectou'));
    tique();
    if (fluxos.has(fluxo)) fluxo.timer = setInterval(tique, intervaloMs);
  }

  async function tratar(req, res) {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname, m = req.method;
    if (m === 'GET' && arquivos[path]) { const [dados, tipo] = arquivos[path]; enviar(res, 200, dados, tipo); return true; }
    if (!path.startsWith('/api/fase2/')) return false;
    try {
      const u = leitura(() => usuarioDaSessao(db, req));
      const q = url.searchParams.get('quesito');
      const rv = path.match(/^\/api\/fase2\/revisao\/([^/]+)(\/acoes|\/liberar)?$/);
      const tb = path.match(/^\/api\/fase2\/tablado\/([^/]+)$/);
      if (m === 'GET' && path === '/api/fase2/configuracao') return enviar(res, 200, leitura(() => lerConfiguracao(db, u))), true;
      if (m === 'PUT' && path === '/api/fase2/configuracao') { const b = await corpo(req); return enviar(res, 200, escrever(req, u, x => salvarConfiguracao(db, x, b?.config, { versaoEsperada: b?.versao }))), true; }
      if (m === 'POST' && path === '/api/fase2/configuracao/duplicar') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => duplicarConfiguracao(db, x, b?.origem_evento_id, b?.versao))), true; }
      if (m === 'GET' && path === '/api/fase2/configuracao/eventos') return enviar(res, 200, leitura(() => eventosDaOrganizacao(db, u))), true;
      if (m === 'GET' && path === '/api/fase2/revisao') return enviar(res, 200, leitura(() => listarParaRevisao(db, u, verificar, q))), true;
      if (m === 'GET' && rv && !rv[2]) return enviar(res, 200, leitura(() => painelRevisao(db, u, verificar, rv[1], q))), true;
      if (m === 'POST' && rv?.[2] === '/acoes') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => registrarAcao(db, x, verificar, rv[1], b))), true; }
      if (m === 'POST' && rv?.[2] === '/liberar') { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => liberarQuesito(db, x, verificar, rv[1], b))), true; }
      if (m === 'GET' && path === '/api/fase2/coordenacao') return enviar(res, 200, leitura(() => painelCoordenacao(db, u, verificar))), true;
      if (m === 'GET' && path === '/api/fase2/coordenacao/ao-vivo') { aoVivo(req, res, u); return true; }
      if (m === 'POST' && tb) { const b = await corpo(req); return enviar(res, 201, escrever(req, u, x => acaoTablado(db, x, tb[1], b))), true; }
      fail(404, 'Não encontrado');
    } catch (e) {
      if (res.headersSent) { res.end(); return true; }
      const status = Number.isInteger(e.status) ? e.status : 500;
      if (status === 500) console.error('fase2:', e);
      enviar(res, status, { erro: status === 500 ? 'Erro interno' : e.message, ...(e.code ? { codigo: e.code } : {}) });
      return true;
    }
  }
  return { tratar, encerrarFluxos: () => { for (const f of [...fluxos]) f.fim('servidor encerrando'); }, fluxos };
}

// Acopla a fase 2 a um servidor criado por createApp() da fase 1: as rotas da fase 2 são
// tratadas primeiro e o restante segue intacto para o manipulador original.
export function montarFase2(app, opcoes) {
  const db = instalarFase2(opcoes.db);
  const f2 = criarManipuladorFase2({ ...opcoes, db });
  // D4: o manifesto da fase 1 só fecha com configuração vigente e escala igual à configurada.
  // O banco da fase 1 é o original (opcoes.db): é nele que fecharManifesto procura as guardas.
  const removerGuarda = registrarGuardaManifesto(opcoes.db, guardaManifesto);
  f2.desativarGuardaManifesto = removerGuarda; // somente código/teste: reproduz bancos legados, sem rota HTTP
  const originais = app.listeners('request');
  app.removeAllListeners('request');
  app.on('request', (req, res) => {
    f2.tratar(req, res).then(tratado => { if (!tratado) for (const l of originais) l.call(app, req, res); })
      .catch(e => { console.error('fase2:', e); if (!res.headersSent) { res.writeHead(500); res.end(); } });
  });
  const fechar = app.close.bind(app);
  app.close = cb => { f2.encerrarFluxos(); return fechar(cb); };
  return f2;
}
