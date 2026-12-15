// Las pruebas no pueden escribir en los datos de produccion.
// Paso de verdad: signals.test.js metio 380 operaciones inventadas (JNLBTC,
// JNLWIN1, JNLSHT...) en data/trade-journal.json, el diario real. Y de ahi sale
// el umbral de entrada del escaner, via umbralAdaptativo(winRate, totalTrades).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const lee = f => readFileSync(join(dir, f), 'utf8');

const MODULOS = [
  ['journal.js',     'JOURNAL_DATA_DIR'],
  ['tracker.js',     'TRACKER_DATA_DIR'],
  ['sim-trading.js', 'SIM_DATA_DIR'],
];

for (const [archivo, variable] of MODULOS) {
  test(`${archivo} permite redirigir su carpeta de datos`, () => {
    const fuente = lee(archivo);
    assert.ok(fuente.includes(`process.env.${variable}`),
      `${archivo} debe leer ${variable}, o una prueba escribira sobre los datos reales`);
  });
}

test('signals.test.js redirige el diario ANTES de importarlo', () => {
  const fuente = lee('signals.test.js');
  const iEnv = fuente.indexOf('JOURNAL_DATA_DIR');
  const iImp = fuente.indexOf("await import('./journal.js')");
  assert.ok(iEnv > -1, 'debe apuntar el diario a una carpeta temporal');
  assert.ok(iImp > -1, 'y por eso journal.js se importa con await import, no arriba');
  assert.ok(iEnv < iImp, 'la variable tiene que estar puesta ANTES del import, o no sirve de nada');
});

test('el diario de produccion no tiene operaciones de prueba', () => {
  // Los fixtures usan pares que no existen; los reales acaban en USDT.
  let j;
  try { j = JSON.parse(readFileSync(join(dir, '..', 'data', 'trade-journal.json'), 'utf8')); }
  catch { return; }   // sin diario todavia: nada que comprobar
  const falsos = (j.trades || []).filter(t => t.sym && !t.sym.endsWith('USDT'));
  assert.equal(falsos.length, 0,
    `el diario real tiene ${falsos.length} operaciones de prueba: ${[...new Set(falsos.map(t => t.sym))].join(', ')}`);
});

// ── maquinaria que se ejecuta y nadie lee ────────────────────────
test('si el optimizador vuelve a encenderse, que sea porque alguien lee sus pesos', () => {
  const fuente = lee('scanner.js');
  const llamadas = (fuente.match(/getOptimizedWeights\(/g) || []).length;
  const esDefinicion = /function getOptimizedWeights\(/.test(fuente) ? 1 : 0;
  const encendidoPorDefecto = /OPTIMIZADOR_ACTIVO\s*=\s*process\.env\.OPTIMIZADOR\s*!==/.test(fuente);
  if (llamadas <= esDefinicion) {
    assert.ok(!encendidoPorDefecto,
      'el optimizador no puede correr por defecto mientras getOptimizedWeights no la llame nadie');
  }
});

test('el ML no puede anunciarse como ON mientras nadie consuma sus predicciones', () => {
  const scanner = lee('scanner.js');
  const signals = lee('signals.js');
  // La unica puerta que usa el clasificador es scoreSignal, y solo si se le pasa.
  const usaElClasificador = /opts\.mlClassifier/.test(signals);
  const alguienLoPasa = /mlClassifier\s*[,:]/.test(scanner.replace(/let mlClassifier[^\n]*\n/, ''));
  if (usaElClasificador && !alguienLoPasa) {
    assert.ok(!/ML: \$\{STATE\.ml\.trained \? 'ON'/.test(scanner),
      'el log no puede decir ML: ON si ninguna decision consume el clasificador');
  }
});

test('el acierto del ML no se presenta como validacion', () => {
  const scanner = lee('scanner.js');
  if (/mlClassifier\.evaluate\(X, y\)/.test(scanner)) {
    assert.ok(/no es validacion/.test(scanner),
      'evaluate(X, y) mide sobre los datos de entrenamiento: hay que decirlo');
  }
});

test('la alerta no anuncia multiplicadores de noticia que nadie aplica', () => {
  const scanner  = lee('scanner.js');
  const telegram = lee('telegram.js');
  // ¿Alguien aplica los multiplicadores a los niveles?
  const seAplican = /(slMultiplier|tpMultiplier)/.test(scanner);
  if (!seAplican) {
    assert.ok(!/newsAdj\.label/.test(telegram),
      'newsAdj.label dice "ATR 1.2x SL / 3.0x TP"; no se puede imprimir si nadie lo aplica');
  }
});
