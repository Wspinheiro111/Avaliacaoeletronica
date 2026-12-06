// Converts the positional placeholders of the existing repository, never values.
// Runtime SQL is developer-authored DML only. Refuse multi-statements and
// unsupported PostgreSQL-specific syntax rather than guessing at parameters.
export function sqlPostgres(sql, count){
 if(typeof sql!=='string'||!Number.isSafeInteger(count)||count<0)throw Error('SQL inválido');
 let result='', quote=null, n=0;
 for(let i=0;i<sql.length;i++){
  const c=sql[i], next=sql[i+1];
  if(quote){result+=c;if(c===quote){if(next===quote){result+=next;i++;}else quote=null;}continue;}
  if(c==="'"||c==='"'){quote=c;result+=c;continue;}
  if(c===';'||c==='$'||c==='\\'||c==='-'&&next==='-'||c==='/'&&next==='*')throw Error('Sintaxe SQL não suportada pelo adaptador');
  result+=c==='?'?'$'+(++n):c;
 }
 if(quote||n!==count)throw Error('Quantidade de parâmetros SQL incompatível');
 if(!/^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.test(result))throw Error('Somente DML explícita é suportada');
 return result;
}
export function inteiroSeguro(s){const n=Number(s);if(!Number.isSafeInteger(n)||BigInt(s)!==BigInt(n))throw Error('BIGINT fora da faixa segura de JavaScript');return n;}
