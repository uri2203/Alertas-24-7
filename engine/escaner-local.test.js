// El escaner local no puede volver a tener cerebro propio.
// Hasta la v6 decidia por su cuenta y decidia peor: un motor distinto con un
// umbral de 3 sobre una escala de 0-11, un solo marco temporal, 5m incluido,
// su propio fetch sin descartar la vela en curso y sin stop ni objetivo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const bruto = readFileSync(join(raiz, 'local-scanner.js'), 'utf8');

// Solo el CODIGO: los comentarios de cabecera nombran a proposito lo que ya no
// se usa, para explicar por que se quito.
const fuente = bruto
  .split(/\r?\n/)
  .filter(l => !l.trim().startsWith('//'))
  .join('\n');

test('decide con decidirSenal, no con un motor propio', () => {
  assert.ok(fuente.includes('decidirSenal'), 'debe llamar a la decision compartida');
  assert.ok(!fuente.includes('scoreSignal'), 'no debe usar el motor viejo');
});

test('usa el umbral del sistema, no uno inventado', () => {
  assert.ok(fuente.includes('UMBRAL_PRODUCCION'), 'el umbral viene de decision.js');
  assert.ok(!/minScore\s*:\s*\d/.test(fuente), 'no debe fijar un umbral propio');
});

test('pide las velas al modulo compartido, no a su propio fetch', () => {
  assert.ok(fuente.includes("from './engine/scanner.js'"), 'usa el fetchCandles comun');
  assert.ok(!fuente.includes('api.binance.com/api/v3/klines'),
    'un fetch propio se saltaria el descarte de la vela en curso y los servidores de reserva');
});

test('descarta los marcos ruidosos y exige al menos dos', () => {
  assert.ok(fuente.includes("tf === '5m'"), 'debe saltarse 5m como hace el servidor');
  assert.ok(/length < 2/.test(fuente), 'debe exigir dos marcos');
});

test('no arrastra dependencias que no estan instaladas', () => {
  assert.ok(!fuente.includes("from 'dotenv'"),
    'dotenv no esta en una copia recien clonada y el script no arrancaba');
});
