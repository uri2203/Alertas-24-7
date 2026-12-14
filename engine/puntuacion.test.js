// Lo que estaba mal en el reparto de puntos de structureScore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { structureScore } from './confluence.js';

const multiTF = (extra = {}) => ({
  score: 60,
  macroDirection: 'bullish',
  pullbackSetup: null,
  entryConfirmation: null,
  analysis: {},
  ...extra,
});

// complementaryIndicators devuelve rsi como OBJETO { value, rising }.
const indicadores = (rsi) => ({
  rsi,
  volRatio: 1.3, volumeConfirm: true, momentum: 5, atrPct: 1.2,
  priceAboveEMA20: true, priceAboveEMA50: true, ema20Above50: true,
});

const velas = Array.from({ length: 60 }, (_, i) => ({
  time: 1700000000 + i * 14400, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, vol: 1000,
}));

test('el RSI puntua aunque llegue como objeto (asi lo devuelve calcRSI)', () => {
  const r = structureScore(multiTF(), indicadores({ value: 50, rising: true }), 'BTCUSDT', velas);
  assert.equal(r.detalle.rsi.pts, 8, 'RSI neutral con macro definida son 8 puntos');
});

test('tambien si alguien lo pasa ya como numero', () => {
  const r = structureScore(multiTF(), indicadores(50), 'BTCUSDT', velas);
  assert.equal(r.detalle.rsi.pts, 8);
});

test('un RSI extremo da 4, no 8', () => {
  const r = structureScore(multiTF(), indicadores({ value: 82 }), 'BTCUSDT', velas);
  assert.equal(r.detalle.rsi.pts, 4);
  assert.ok(r.reasons.includes('rsi_extremo_pullback'));
});

test('un RSI invalido no rompe ni regala puntos', () => {
  for (const malo of [null, undefined, {}, { value: NaN }, 'ochenta']) {
    const r = structureScore(multiTF(), indicadores(malo), 'BTCUSDT', velas);
    assert.equal(r.detalle.rsi.pts, 0, `con ${JSON.stringify(malo)} no debe sumar`);
  }
});

test('la falta de pullback ya no se castiga dos veces', () => {
  const conPullback = structureScore(
    multiTF({ pullbackSetup: { zone: 'ob', reaction: true } }), indicadores({ value: 50 }), 'BTCUSDT', velas);
  const sinPullback = structureScore(multiTF(), indicadores({ value: 50 }), 'BTCUSDT', velas);
  // Sin pullback se pierden sus 12 puntos, y SOLO esos 12.
  assert.equal(conPullback.detalle.pullback.pts, 12);
  assert.equal(sinPullback.detalle.pullback.pts, 0);
  assert.equal(conPullback.score - sinPullback.score, 12,
    'la diferencia debe ser exactamente los 12 puntos del componente, no 12 + 8 de castigo');
  assert.ok(!sinPullback.reasons.includes('penalizacion_sin_pullback'));
});

test('la macro neutral ya no hunde la escala (esas barras se descartan igual)', () => {
  const neutral = structureScore(multiTF({ macroDirection: 'neutral' }), indicadores({ value: 50 }), 'BTCUSDT', velas);
  assert.ok(!neutral.reasons.includes('penalizacion_sin_tendencia'));
  assert.equal(neutral.direction, 'WAIT', 'y sigue sin operarse');
});

test('siguen castigandose los marcos que se contradicen', () => {
  const r = structureScore(
    multiTF({ analysis: { '1d': { structure: { trend: 'uptrend' } }, '4h': { structure: { trend: 'downtrend' } } } }),
    indicadores({ value: 50 }), 'BTCUSDT', velas);
  assert.ok(r.reasons.includes('penalizacion_tfs_contradictorios'));
});

test('el detalle por componente cuadra con el score', () => {
  const r = structureScore(multiTF({ pullbackSetup: { zone: 'ob', reaction: true } }), indicadores({ value: 50 }), 'BTCUSDT', velas);
  const suma = Object.values(r.detalle).reduce((a, d) => a + d.pts, 0);
  assert.equal(suma, r.score, `el detalle suma ${suma} y el score es ${r.score}`);
});
