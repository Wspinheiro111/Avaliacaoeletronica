// Inicializa SOMENTE o Compose sintético w9-avaliacao-lab já iniciado, vazio e local.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,randomInt} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,statSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {openDb} from '../src/fase1-db.js';
import {seedDemo} from '../src/fase1-db.js';
import {exportarPostgres} from '../src/exportar-postgres.js';
import {openPostgres} from '../src/postgres-db.js';
import {catalogoSintetico} from './catalogo-sintetico.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const compose=['compose','--project-name','w9-avaliacao-lab','-f',join(root,'compose.homologacao.yml')];
const run=(args,input)=>execFileSync('docker',args,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:90000,maxBuffer:32*1024*1024}).trim();
const requireOk=(value,msg)=>{if(!value)throw Error(msg);};
let tmp,db,pg,etapa='autorizacao';
try{
 requireOk(process.argv.length===3&&process.env.W9_LAB_CONFIRMO==='1','Uso: W9_LAB_CONFIRMO=1 node scripts/preparar-laboratorio.mjs DIRETORIO_NOVO');
 etapa='contexto';
 requireOk(!process.env.DOCKER_HOST&&!process.env.DOCKER_CONTEXT,'Contexto Docker remoto ou sobrescrito recusado');
 requireOk(run(['context','inspect','--format','{{.Endpoints.docker.Host}}']).startsWith('unix://'),'Somente Docker local via socket Unix');
 etapa='porta';
 const port=Number(process.env.W9_LAB_DB_PORT);
 requireOk(Number.isInteger(port)&&port>=1024&&port<=65535&&port!==32768&&port!==32769,'Porta local inválida ou anteriormente reservada');
 etapa='arquivo_admin';
 const admin=realpathSync(process.env.W9_LAB_ADMIN_FILE??'');
 const st=statSync(admin);
 requireOk(st.isFile()&&(st.mode&0o077)===0&&/^[a-f0-9]{64}\n?$/.test(readFileSync(admin,'utf8')),'Arquivo de senha de administrador privado, aleatório e válido obrigatório');
 etapa='container';
 const cid=run([...compose,'ps','-q','postgres']);
 requireOk(/^[a-f0-9]{12,64}$/.test(cid),'Inicie o projeto de laboratório isolado antes de preparar');
 etapa='labels';
 const labels=JSON.parse(run(['inspect','--format','{{json .Config.Labels}}',cid]));
 requireOk(labels['com.docker.compose.project']==='w9-avaliacao-lab'&&labels['com.docker.compose.service']==='postgres','Container não pertence ao laboratório');
 etapa='binding';
 const ports=JSON.parse(run(['inspect','--format','{{json .NetworkSettings.Ports}}',cid]));
 assert.deepEqual(ports['5432/tcp'],[{HostIp:'127.0.0.1',HostPort:String(port)}],'Porta PostgreSQL precisa estar exclusivamente em loopback');
 etapa='identidade_banco';
 const psql=(input)=>run(['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','w9_lab_admin','-d','w9_demo_lab'],input);
 requireOk(psql("SELECT current_database()||':'||current_user||':'||(current_setting('server_version_num')::int/10000)::text;")==='w9_demo_lab:w9_lab_admin:16','Identidade do laboratório divergente');
 etapa='schema_vazio';
 requireOk(psql("SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%';")==='0','Banco não vazio; não sobrescrever');
 etapa='public_vazio';
 requireOk(psql("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f');")==='0','Schema público não vazio');
 etapa='papel_ausente';
 requireOk(psql("SELECT count(*) FROM pg_roles WHERE rolname='w9_lab_runtime';")==='0','Papel runtime preexistente; não sobrescrever');
 etapa='diretorio_privado';
 const dest=resolve(process.argv[2]);
 mkdirSync(dest,{mode:0o700});
 tmp=mkdtempSync(join(tmpdir(),'w9-lab-'));
 const sqlite=join(tmp,'origem.sqlite'),snapshot=join(tmp,'origem.sql');
 const secret=randomBytes(32).toString('hex'),password=randomBytes(32).toString('hex');
 const pins=[];while(pins.length<9){const pin=String(randomInt(100000,1000000));if(!pins.includes(pin))pins.push(pin);}
 const logins=['a1','a2','coord','h1','i1','musica','entrada','saida','indumentaria'];
 const dsn='postgresql://w9_lab_runtime:'+password+'@127.0.0.1:'+port+'/w9_demo_lab';
 const write=(name,data)=>writeFileSync(join(dest,name),data,{flag:'wx',mode:0o600});
 write('runtime.env','W9_DB_BACKEND=postgresql\nW9_PG_DEMO=1\nW9_DATABASE_URL='+dsn+'\nW9_SIGNING_KEY='+secret+'\nW9_HOST=127.0.0.1\nPORT=3100\n');
 write('credenciais-sinteticas.json',JSON.stringify({evento:'demo',contas:logins.map((login,i)=>({login,pin:pins[i]}))},null,2)+'\n');
 etapa='fixture';
 db=openDb(sqlite);seedDemo(db,catalogoSintetico(),pins);db.close();db=null;
 etapa='exportacao';
 exportarPostgres(sqlite,snapshot,secret);
 // Não executar em banco de negócio. O processo só faz INSERT/DDL no laboratório vazio.
 etapa='criar_papel';
 psql("CREATE ROLE w9_lab_runtime LOGIN PASSWORD '"+password+"';");
 etapa='importacao';
 psql(readFileSync(snapshot,'utf8'));
 etapa='grants';
 psql("\\set runtime_role w9_lab_runtime\n"+readFileSync(join(root,'sql/permissoes-runtime.sql'),'utf8'));
 etapa='verificar_runtime';
 pg=openPostgres(dsn);
 requireOk(pg.prepare('SELECT count(*) AS n FROM usuario').get().n===9,'Contagem de contas divergente');
 requireOk(pg.prepare('SELECT count(*) AS n FROM danca').get().n===28,'Contagem de danças divergente');
 write('pronto.json',JSON.stringify({estado:'laboratorio_sintetico',evento:'demo',banco:'w9_demo_lab',contas:9,dancas:28},null,2)+'\n');
 console.log('Laboratório sintético preparado; consulte os arquivos privados, não os publique.');
}catch(e){
 // Erros de Docker/SQL podem conter segredos; não exibir saída, stack ou DSN.
 console.error('Etapa: '+etapa+'. Preparação recusada ou incompleta. Preserve o laboratório e arquivos privados; confira os requisitos e não sobrescreva o banco.');
 process.exitCode=1;
}finally{pg?.close();db?.close();if(tmp)rmSync(tmp,{recursive:true,force:true});}
