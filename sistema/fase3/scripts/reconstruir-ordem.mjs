#!/usr/bin/env node
// Refaz a cerimônia do sorteio a partir do retrato publicado (P3-GERAL-18), sem banco.
// Uso: node scripts/reconstruir-ordem.mjs <retrato.json>   (o JSON é o campo `publicado` da ordem, coberto pelo SHA-256)
// Saída 0: "RECONSTRUÇÃO CONFERE"; saída 1: lista de divergências.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { reconstruirCerimonia } from '../src/sorteio.js';

const arq = process.argv[2];
if (!arq) { console.error('Uso: node scripts/reconstruir-ordem.mjs <retrato.json>'); process.exit(2); }
const texto = readFileSync(arq, 'utf8'), retrato = JSON.parse(texto);
console.log('SHA-256 do retrato: ' + createHash('sha256').update(texto).digest('hex'));
const r = reconstruirCerimonia(retrato);
console.log('Eventos: ' + (retrato.cerimonia ?? []).length + ' · sorteios: ' + (retrato.cerimonia ?? []).filter(x => x.acao === 'sortear').length + ' · posições: ' + r.posicoes.length);
if (r.ok) { console.log('RECONSTRUÇÃO CONFERE: candidatos, índices, sorteados e ordem final refeitos a partir das sementes reveladas'); process.exit(0); }
console.error('DIVERGÊNCIAS:\n- ' + r.divergencias.join('\n- ')); process.exit(1);
