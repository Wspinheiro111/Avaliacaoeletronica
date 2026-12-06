import test from 'node:test';import assert from 'node:assert/strict';
import {openDb,seedDemo} from '../src/fase1-db.js';
import {provisionarEvento} from '../src/provisionar.js';import {regrasDemo} from '../src/avaliacao.js';
import {rejeitarRodapeCorrecao} from '../src/validar-catalogo.js';
import {catalogoSintetico} from '../scripts/catalogo-sintetico.mjs';
test('Rodapé conhecido é recusado sem bloquear outros critérios sem pesos',()=>{
 for(const item of ['Quantidade de itens','  QUANTIDADE   DE ITENS  '])assert.throws(()=>rejeitarRodapeCorrecao([{item,pesos:[]}],'Dança'),/rodapé/);
 assert.doesNotThrow(()=>rejeitarRodapeCorrecao([{item:'Outros',pesos:[]}],'Dança'));
});
test('Seed de catálogo com rodapé é revertido integralmente',t=>{
 const db=openDb(':memory:');t.after(()=>db.close());const c=catalogoSintetico();Object.values(c).at(-1).correcao.push({item:'Quantidade de itens',pesos:[]});
 assert.throws(()=>seedDemo(db,c,['112233','223344','334455']),/rodapé/);for(const name of ['org','regulamento','danca','evento','grupo','usuario','escala'])assert.equal(db.prepare(`SELECT count(*) n FROM ${name}`).get().n,0);
});
test('Provisionamento recusa rodapé sem gravar organização ou alterar versão anterior',t=>{
 const db=openDb(':memory:');t.after(()=>db.close());const c=catalogoSintetico();const b={organizacao:{id:'o',nome:'Organização',estado:'RS'},regulamento:{versao:'v1',config:structuredClone(regrasDemo)},evento:{id:'e1',nome:'Evento',promotora:'P',cidade:'C',regiao:'R',estado:'RS'},usuarios:[{login:'c',nome:'Coord',perfil:'coordenador'}]};provisionarEvento(db,b,c);const old=db.prepare('SELECT * FROM danca ORDER BY id').all();Object.values(c)[0].correcao.push({item:'Quantidade de itens',pesos:[]});b.evento.id='e2';b.regulamento.versao='v2';assert.throws(()=>provisionarEvento(db,b,c),/rodapé/);assert.deepEqual(db.prepare('SELECT * FROM danca ORDER BY id').all(),old);assert.equal(db.prepare('SELECT count(*) n FROM evento').get().n,1);
});
