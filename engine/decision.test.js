// La decision es UNA sola y es pura: con las mismas velas, siempre lo mismo.
// Esto es lo que permite que el backtest y el vivo sean comparables.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirSenal } from './decision.js';
import { buildAlertMessage } from './telegram.js';

// Una rampa lineal NO sirve: no tiene swings, asi que analyzeStructure no ve
// tendencia y la decision sale 'sin_direccion'. Hace falta zigzag alcista
// (tramos de subida con retrocesos) para que haya higher highs y higher lows.
const zig = (n, base = 100, subida = 6, retro = 2.5) => {
  const out = []; let p = base;
  for (let i = 0; i < n; i++) {
    p += (i % 10) < 7 ? subida : -retro;
    out.push({
      time: 1700000000 + i * 14400,
      open: p - 1, high: p + 2, low: p - 2, close: p,
      vol: 1000 + (i % 10) * 200,
    });
  }
  return out;
};

const serie = (n, paso, base = 100) => zig(n, base, paso * 10, paso * 4);
const dosMarcos = () => ({ '1d': zig(120), '4h': zig(260) });

test('exige al menos dos marcos temporales', () => {
  const r = decidirSenal({ velasPorTF: { '4h': serie(200, 0.4) }, sym: 'X', umbralMin: 70 });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'menos_de_dos_marcos');
});

test('es determinista: dos llamadas iguales dan el mismo resultado', () => {
  const v = dosMarcos();
  const a = decidirSenal({ velasPorTF: v, sym: 'X', umbralMin: 70 });
  const b = decidirSenal({ velasPorTF: v, sym: 'X', umbralMin: 70 });
  assert.deepEqual({ ...a, multiTF: null, indicators: null }, { ...b, multiTF: null, indicators: null });
});

test('con el umbral de produccion (70) el motivo del rechazo es explicito', () => {
  const r = decidirSenal({ velasPorTF: dosMarcos(), sym: 'X', umbralMin: 70 });
  assert.ok(['confluencia_baja', 'calidad_insuficiente', 'sin_direccion', 'operable'].includes(r.motivo), r.motivo);
});

test('cuando opera, entrega niveles finitos y bien ordenados', () => {
  const r = decidirSenal({ velasPorTF: dosMarcos(), sym: 'X', umbralMin: 0, scoreMinimo: 0 });
  assert.equal(r.ok, true, `con una tendencia clara debe operar, no "${r.motivo}"`);
  for (const k of ['entry', 'sl', 't1', 't2']) {
    assert.ok(Number.isFinite(r[k]), `${k} debe ser un numero, no undefined: ${r[k]}`);
  }
  if (r.direccion === 'LONG') {
    assert.ok(r.sl < r.entry, 'el stop va por debajo de la entrada en un largo');
    assert.ok(r.t1 > r.entry && r.t2 > r.t1, 'los objetivos van por encima y en orden');
  } else {
    assert.ok(r.sl > r.entry, 'el stop va por encima de la entrada en un corto');
    assert.ok(r.t1 < r.entry && r.t2 < r.t1, 'los objetivos van por debajo y en orden');
  }
  assert.ok(r.rr > 0, 'el R:R debe ser positivo');
});

test('el precio de entrada se puede imponer (el vivo usa el del momento)', () => {
  const r = decidirSenal({ velasPorTF: dosMarcos(), sym: 'X', umbralMin: 0, scoreMinimo: 0, precioEntrada: 12345 });
  if (r.ok) assert.equal(r.entry, 12345);
});

test('la alerta ya no imprime guiones donde van los niveles', () => {
  const sig = {
    signal: 'LONG', quality: 'strong', score: 72,
    entry: 50000, sl: 49000, t1: 52000, t2: 54000, rr: 2,
  };
  const msg = buildAlertMessage('BTCUSDT', '4h', sig);
  assert.ok(!/Stop:\s*<code>—<\/code>/.test(msg), 'el stop debe salir con numero');
  assert.ok(msg.includes('49,000') || msg.includes('49000'), 'debe aparecer el stop');
  assert.ok(msg.includes('52,000') || msg.includes('52000'), 'debe aparecer el objetivo');
});
