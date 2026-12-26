// Cache exclusivamente de arquivos estáticos; jamais intercepta API, tokens ou respostas de avaliação.
const CACHE='w9-static-ficha-r14';
const PATHS=['/','/fase1.js','/fichas-offline.js','/rascunho-local.js','/assinatura-local.js','/comprovante-layout.js','/valorizacao-harmonia.js','/ficha-rapida.js','/pacote-offline.js','/fontes/roboto.woff2','/fontes/roboto-slab.woff2'];
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(PATHS);})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('w9-static-')&&k!==CACHE)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search||!PATHS.includes(u.pathname))return;e.respondWith((async()=>{try{return await fetch(e.request);}catch(err){const c=await caches.open(CACHE);const r=await c.match(u.pathname);if(!r)throw err;return r;}})());});
