// Ponto de entrada operacional INTEGRADO (fase 1 + fase 2). A fase 1 continua podendo rodar sozinha (`node src/server.js`).
// Aqui o servidor só aceita conexões se, ANTES de escutar: o banco abriu, a fase 2 foi montada (em PostgreSQL isso mede o
// schema w9_fase2 contra o manifesto) e a guarda D4 do manifesto está registrada no banco que a fase 1 usa.
// Qualquer falha encerra o processo sem abrir a porta (fail-closed).
import { openConfiguredDb } from '../../fase1/src/fase1-db.js';
import { createApp } from '../../fase1/src/server.js';
import { configuracaoRede } from '../../fase1/src/rede-local.js';
import { encerrarSemBanco } from '../../fase1/src/queda-banco.js';
import { guardaManifestoRegistrada } from '../../fase1/src/apuracao.js';
import { montarFase2 } from './rotas.js';
import { guardaManifesto } from './guarda-manifesto.js';

export const CODIGO_INTEGRADO = 'W9_INTEGRADO_INCOMPLETO';

// Monta o app integrado e valida cada requisito. Não escuta; quem chama decide a porta.
// `montar` só existe para o teste provar a recusa quando a montagem não deixa a guarda registrada.
export function criarAppIntegrado({ db, secret, tls = null, proxyConfiavel = false, intervaloMs, montar = montarFase2 } = {}) {
  const app = createApp({ db, secret, tls, proxyConfiavel });
  try {
    const f2 = montar(app, { db, secret, ...(intervaloMs ? { intervaloMs } : {}) });
    if (typeof f2?.desativarGuardaManifesto !== 'function' || !guardaManifestoRegistrada(db, guardaManifesto)) {
      throw Object.assign(Error('Guarda D4 do manifesto não registrada; servidor integrado recusado'), { code: CODIGO_INTEGRADO });
    }
    return { app, f2 };
  } catch (e) {
    try { app.close(); } catch { /* ainda não escutava */ }
    throw e;
  }
}

// Execução como programa: mesmas variáveis de ambiente da fase 1 (W9_DB ou W9_DB_BACKEND/W9_DATABASE_URL, W9_SIGNING_KEY, W9_HOST, PORT, W9_TLS_*,
// W9_PROXY_CONFIAVEL).
export async function iniciarIntegrado(env = process.env) {
  const rede = configuracaoRede(env), db = openConfiguredDb(env);
  try {
    const { app } = criarAppIntegrado({ db, secret: env.W9_SIGNING_KEY, tls: rede.tls, proxyConfiavel: rede.proxyConfiavel });
    app.once('close', () => db.close());
    encerrarSemBanco(db, app);
    await new Promise((resolve, reject) => { app.once('error', reject); app.listen(rede.port, rede.host, resolve); });
    const url = (rede.tls ? 'https' : 'http') + '://' + (rede.host.includes(':') ? '[' + rede.host + ']' : rede.host) + ':' + app.address().port;
    console.log('W9 integrado (fase 1 + fase 2): ' + url);
    return { app, url };
  } catch (e) { db.close(); throw e; }
}

if (process.argv[1]?.endsWith('servidor-integrado.js')) {
  iniciarIntegrado().catch(e => { console.error('Servidor integrado recusado:', e.code ?? '', e.message); process.exit(1); });
}
