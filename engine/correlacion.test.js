// Habia DOS filtros de correlacion. El del bucle se quedaba con el PRIMER par del
// grupo que se procesaba y tiraba los siguientes salvo que superaran por 10
// puntos; como las alertas se eligen despues ordenando por puntuacion, descartaba
// por ORDEN DE LLEGADA antes de que el mejor llegara a la lista. Medido: el
// 2026-11-13 mandaba SOL (70) y tiraba ADA (74). Ya no existe: filtra
// detectRedundantSignals, que mide la correlacion y se queda con el mejor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectRedundantSignals } from './correlation.js';

const dir = dirname(fileURLToPath(import.meta.url));

const matriz = (corr) => ({
  SOLUSDT: { ADAUSDT: corr, SOLUSDT: 1 },
  ADAUSDT: { SOLUSDT: corr, ADAUSDT: 1 },
});

test('entre dos correlacionadas en la misma direccion, se queda la de mas puntuacion', () => {
  // El caso real del 13 de noviembre, con SOL llegando primero.
  const señales = [
    { sym: 'SOLUSDT', direction: 'SHORT', score: 70 },
    { sym: 'ADAUSDT', direction: 'SHORT', score: 74 },
  ];
  const r = detectRedundantSignals(señales, matriz(0.9));
  assert.equal(r.length, 1, 'solo sobrevive una');
  assert.equal(r[0].sym, 'ADAUSDT', 'la de 74, no la que llego antes');
});

test('y tambien si la mejor llega primero', () => {
  const señales = [
    { sym: 'ADAUSDT', direction: 'SHORT', score: 74 },
    { sym: 'SOLUSDT', direction: 'SHORT', score: 70 },
  ];
  const r = detectRedundantSignals(señales, matriz(0.9));
  assert.equal(r.length, 1);
  assert.equal(r[0].sym, 'ADAUSDT', 'el orden no decide: decide la puntuacion');
});

test('direcciones opuestas no son redundantes', () => {
  const señales = [
    { sym: 'SOLUSDT', direction: 'LONG',  score: 70 },
    { sym: 'ADAUSDT', direction: 'SHORT', score: 74 },
  ];
  assert.equal(detectRedundantSignals(señales, matriz(0.9)).length, 2);
});

test('poca correlacion medida: pasan las dos', () => {
  const señales = [
    { sym: 'SOLUSDT', direction: 'SHORT', score: 70 },
    { sym: 'ADAUSDT', direction: 'SHORT', score: 74 },
  ];
  assert.equal(detectRedundantSignals(señales, matriz(0.4)).length, 2,
    'con 0.4 no son redundantes: el filtro viejo las habria agrupado igual por ser del mismo grupo fijo');
});

test('el escaner ya no filtra correlacion por orden de llegada', () => {
  const fuente = readFileSync(join(dir, 'scanner.js'), 'utf8');
  const sinComentarios = fuente.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  assert.ok(!/sentThisCycle/.test(sinComentarios), 'sentThisCycle era el mapa de ese filtro');
  assert.ok(!/CORR_GROUPS\s*=/.test(sinComentarios), 'los grupos escritos a mano tambien se fueron');
});
