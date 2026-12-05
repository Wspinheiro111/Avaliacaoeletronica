import test from 'node:test';
import assert from 'node:assert/strict';
import {comprovante,lerCodigo} from '../src/comprovante.js';
const id='12345678-abcd-1234-abcd-123456789abc',hash='0123456789abcdef'.repeat(4);
test('QR tem conteúdo ASCII sem nomes e matriz quadrada válida; somente ficha verificada',()=>{const p=comprovante({estado:'verificado',hash,snapshot:{nota:3,cabecalho:{avaliador:'Nome de teste'}}},id);assert.deepEqual(lerCodigo(p.codigo),{id,hash});assert.ok(!p.codigo.includes('Nome'));assert.ok(p.matriz.length>=21&&p.matriz.every(row=>row.length===p.matriz.length&&row.every(x=>typeof x==='boolean')));assert.throws(()=>comprovante({estado:'nao_enviada'},id),/não enviada/);assert.throws(()=>lerCodigo('http://example.com'),/inválido/);assert.throws(()=>lerCodigo('W9-FICHA-V1:../x:'+hash),/inválido/);});
