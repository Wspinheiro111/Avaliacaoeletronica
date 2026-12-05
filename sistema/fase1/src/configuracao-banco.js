// Seleção explícita do backend. Nenhuma configuração remota cai em SQLite.
export function configuracaoBanco(env=process.env){
 const backend=env.W9_DB_BACKEND??'sqlite';
 if(env.W9_MODO==='producao'||env.W9_MODO==='production')throw Error('Homologação da fase 1 pendente; produção indisponível');
 if(backend==='postgresql'){
  if(env.W9_PG_DEMO!=='1')throw Error('PostgreSQL experimental exige W9_PG_DEMO=1');
  if(env.W9_DB||env.DATABASE_URL||Object.keys(env).some(k=>/^PG[A-Z_]+$/.test(k)&&env[k]))throw Error('Use exclusivamente W9_DATABASE_URL no runtime PostgreSQL; configuração ambígua recusada');
  let u;try{u=new URL(env.W9_DATABASE_URL);}catch{throw Error('W9_DATABASE_URL inválida');}
  if(!['postgresql:','postgres:'].includes(u.protocol)||!u.hostname||!u.username||!/^\/w9_(test|demo)_[a-z0-9_]+$/.test(u.pathname)||u.hash)throw Error('Exige banco PostgreSQL dedicado de demonstração w9_demo_* ou w9_test_*');
  const local=['127.0.0.1','localhost','[::1]'].includes(u.hostname);
  const keys=[...u.searchParams.keys()];if(keys.some(k=>k!=='sslmode')||keys.length>1||(!local&&u.searchParams.get('sslmode')!=='verify-full')||(local&&keys.length&&u.searchParams.get('sslmode')!=='verify-full'))throw Error('Configuração TLS PostgreSQL inválida; acesso remoto exige sslmode=verify-full');
  return {backend,dsn:env.W9_DATABASE_URL};
 }
 if(backend!=='sqlite')throw Error('W9_DB_BACKEND não suportado');
 if(env.DATABASE_URL||env.W9_DATABASE_URL||env.W9_PG_DEMO||Object.keys(env).some(k=>/^PG[A-Z_]+$/.test(k)&&env[k]))throw Error('Configuração de banco remoto presente; runtime SQLite não pode assumir este banco');
 const path=env.W9_DB??'w9-local.sqlite';
 if(!path.trim()||/^postgres(?:ql)?:/i.test(path))throw Error('W9_DB deve ser caminho SQLite local');
 return {backend,path};
}
