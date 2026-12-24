// Contrato de compatibilidade do central: as regras (CHECK) de w9_sync.evento que este servidor conhece, como o PostgreSQL 16/17
// as escreve. Achar o nome do tipo no texto não prova que a regra o aceita (pode estar negado, junto de outra condição ou barrado
// por uma regra a mais), então a conferência é do conjunto inteiro: cada regra igual à esperada, nenhuma a mais e nenhuma a menos.
// A única que varia entre versões é a lista de tipos, e o formato dela também é fixo.
// Mudou sql/sync-central.sql? Mude aqui: fase2/test/sync-central.e2e.mjs e validar-cli-sync-tls.mjs provam que os dois são iguais.
import {TIPOS} from './sync-outbox.js';
const REGRAS=[
 "CHECK ((epoca > 0))",
 "CHECK ((seq > 0))",
 "CHECK ((audit_id > 0))",
 "CHECK ((hash ~ '^[0-9a-f]{64}$'::text))",
 "CHECK ((anterior ~ '^[0-9a-f]{64}$'::text))",
 "CHECK ((octet_length(corpo) <= 8388608))",
 "CHECK ((hash = encode(sha256(convert_to(corpo, 'UTF8'::name)), 'hex'::text)))",
 "CHECK ((((tipo = ANY (ARRAY['salvar'::text, 'enviar'::text])) AND (versao IS NOT NULL) AND (versao > 0)) OR ((tipo <> ALL (ARRAY['salvar'::text, 'enviar'::text])) AND (versao IS NULL))))",
 "CHECK ((((((corpo)::jsonb ->> 'org'::text) = org) AND (((corpo)::jsonb ->> 'evento'::text) = evento) AND ((((corpo)::jsonb ->> 'epoca'::text))::bigint = epoca) AND ((((corpo)::jsonb ->> 'seq'::text))::bigint = seq) AND ((((corpo)::jsonb ->> 'auditId'::text))::bigint = audit_id) AND (((corpo)::jsonb ->> 'anterior'::text) = anterior) AND (((corpo)::jsonb ->> 'tipo'::text) = tipo) AND (((corpo)::jsonb ->> 'alvo'::text) = alvo) AND (NOT ((((corpo)::jsonb ->> 'versao'::text))::bigint IS DISTINCT FROM versao))) IS TRUE))"
];
// Do começo ao fim do texto: lista positiva de tipos e mais nada (sem negação, AND/OR, NOT VALID ou NO INHERIT).
const LISTA_DE_TIPOS=/^CHECK \(\(tipo = ANY \(ARRAY\[('[a-z0-9_]+'::text(?:, '[a-z0-9_]+'::text)*)\]\)\)\)$/;
const erro=(m,code,extra)=>Object.assign(Error(m),{code,...extra});

// restricoes: nomes das regras que não são do contrato e o texto das que faltam. tipos: os que a lista do central não aceita.
// Com o central fora do contrato nenhum tipo é dado como aceito.
export async function conferirCentral(client,tipos=TIPOS){
 const {rows}=await client.query("SELECT k.conname AS nome,pg_get_constraintdef(k.oid) AS def FROM pg_constraint k WHERE k.conrelid='w9_sync.evento'::regclass AND k.contype='c' ORDER BY k.conname");
 const faltam=[...REGRAS],listas=[],restricoes=[];
 for(const r of rows){
  const lista=r.def.match(LISTA_DE_TIPOS),i=faltam.indexOf(r.def);
  if(lista)listas.push({nome:r.nome,tipos:[...lista[1].matchAll(/'([a-z0-9_]+)'/g)].map(m=>m[1])});
  else if(i>=0)faltam.splice(i,1);
  else restricoes.push(r.nome);
 }
 if(listas.length>1)restricoes.push(...listas.map(l=>l.nome)); // duas listas valem ao mesmo tempo: só passaria o que está nas duas
 restricoes.push(...faltam.map(d=>'falta '+d));
 if(!listas.length)restricoes.push('falta a lista de tipos aceitos');
 const aceitos=new Set(restricoes.length?[]:listas[0].tipos);
 return {restricoes,tipos:tipos.filter(t=>!aceitos.has(t))};
}
// Fora do contrato e sem a migração são avisos diferentes: o primeiro exige olhar o central; o segundo se resolve com a migração.
export async function exigirCentral(client,tipos=TIPOS){
 const c=await conferirCentral(client,tipos);
 if(c.restricoes.length)throw erro('Central fora do contrato','W9_SYNC_CENTRAL_FORA_DO_CONTRATO',{restricoes:c.restricoes});
 if(c.tipos.length)throw erro('Central sem a migração de tipos','W9_SYNC_CENTRAL_DESATUALIZADA',{tipos:c.tipos});
}
