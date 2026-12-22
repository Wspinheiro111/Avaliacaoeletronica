// Ponto de entrada da fase 3 (etapa 3A): o servidor integrado das fases 1 e 2, exatamente como em
// fase2/src/servidor-integrado.js, com as rotas da fase 3 montadas por cima. O servidor integrado da fase 2 NÃO muda
// (é ele que roda na VPS); este é um ponto de entrada separado.
// Fail-closed: qualquer falha antes de escutar encerra o processo sem abrir a porta. Em PostgreSQL a fase 3 exige o schema
// w9_fase3 conforme o manifesto (sql/schema-fase3-postgres-v1.json); ausente ou divergente, o servidor não sobe.
import { openConfiguredDb } from '../../fase1/src/fase1-db.js';
import { configuracaoRede } from '../../fase1/src/rede-local.js';
import { encerrarSemBanco } from '../../fase1/src/queda-banco.js';
import { criarAppIntegrado } from '../../fase2/src/servidor-integrado.js';
import { montarFase3 } from './rotas.js';

export function criarAppFase3({ db, secret, tls = null, proxyConfiavel = false, intervaloMs, relogio } = {}) {
  const { app, f2 } = criarAppIntegrado({ db, secret, tls, proxyConfiavel, ...(intervaloMs ? { intervaloMs } : {}) });
  try {
    const f3 = montarFase3(app, { db, tls: !!tls, segredo: secret, ...(relogio ? { relogio } : {}) });
    return { app, f2, f3 };
  } catch (e) {
    try { app.close(); } catch { /* ainda não escutava */ }
    throw e;
  }
}

export async function iniciarFase3(env = process.env) {
  const rede = configuracaoRede(env), db = openConfiguredDb(env);
  try {
    const { app } = criarAppFase3({ db, secret: env.W9_SIGNING_KEY, tls: rede.tls, proxyConfiavel: rede.proxyConfiavel });
    app.once('close', () => db.close());
    encerrarSemBanco(db, app); // PostgreSQL caiu: sai com erro e o Docker sobe outro processo
    await new Promise((resolve, reject) => { app.once('error', reject); app.listen(rede.port, rede.host, resolve); });
    const url = (rede.tls ? 'https' : 'http') + '://' + (rede.host.includes(':') ? '[' + rede.host + ']' : rede.host) + ':' + app.address().port;
    console.log('W9 integrado (fases 1, 2 e 3A): ' + url);
    return { app, url };
  } catch (e) { db.close(); throw e; }
}

if (process.argv[1]?.endsWith('fase3/src/servidor.js')) {
  iniciarFase3().catch(e => { console.error('Servidor da fase 3 recusado:', e.code ?? '', e.message); process.exit(1); });
}
