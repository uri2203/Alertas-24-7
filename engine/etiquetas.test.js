// El etiquetador: lo que el agente aprende a llamar "ganar".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etiquetar, COSTO_IDA_VUELTA } from './etiquetas.js';
import { calcDynamicSL, calcDynamicTP } from './risk.js';

// Ventana minima y plana: solo hace falta para que detectRegime no reviente.
const ventana = Array.from({ length: 120 }, (_, i) => ({
  time: 1700000000 + i * 3600, open: 100, high: 101, low: 99, close: 100, vol: 10,
}));

const vela = (low, high) => ({ time: 1700500000, open: low, high, low, close: high, vol: 1 });

// Los mismos niveles que calculara el etiquetador por dentro.
function niveles(entrada, direccion, atr) {
  const sl = calcDynamicSL(entrada, direccion, atr, null, null);
  const { t1 } = calcDynamicTP(entrada, sl, direccion, null, null);
  return { sl, t1 };
}

test('pegar el objetivo cuenta como ganar', () => {
  const { t1 } = niveles(100, 'LONG', 2);
  const r = etiquetar({ signal: 'LONG', atr: 2 }, ventana, 100, [vela(99.5, t1 + 0.5)]);
  assert.equal(r.gano, true);
  assert.equal(r.motivo, 'TP1');
  assert.ok(r.neto > 0);
});

test('pegar el stop cuenta como perder', () => {
  const { sl } = niveles(100, 'LONG', 2);
  const r = etiquetar({ signal: 'LONG', atr: 2 }, ventana, 100, [vela(sl - 0.5, 100.2)]);
  assert.equal(r.gano, false);
  assert.equal(r.motivo, 'SL');
  assert.ok(r.neto < 0);
});

test('si la misma vela toca stop y objetivo, manda el stop', () => {
  const { sl, t1 } = niveles(100, 'LONG', 2);
  const r = etiquetar({ signal: 'LONG', atr: 2 }, ventana, 100, [vela(sl - 1, t1 + 1)]);
  assert.equal(r.motivo, 'SL', 'criterio conservador');
  assert.equal(r.gano, false);
});

test('una ganancia que no paga los costos NO es una victoria', () => {
  // Sube, pero menos que el ida y vuelta: para el agente eso no es ganar.
  const subida = COSTO_IDA_VUELTA / 2;              // la mitad del coste
  const cierre = 100 * (1 + subida);
  const r = etiquetar({ signal: 'LONG', atr: 2 }, ventana, 100, [vela(99.9, cierre)]);
  assert.equal(r.resuelta, false, 'no toca ni stop ni objetivo');
  assert.equal(r.gano, false, 'en neto no gana');
  assert.ok(r.neto < 0);
});

test('sin ATR no se inventa una etiqueta', () => {
  assert.equal(etiquetar({ signal: 'LONG', atr: 0 }, ventana, 100, [vela(99, 101)]), null);
  assert.equal(etiquetar({ signal: 'LONG' }, ventana, 100, [vela(99, 101)]), null);
  assert.equal(etiquetar({ signal: 'LONG', atr: 2 }, ventana, 100, []), null);
});

test('los cortos se miden al reves', () => {
  const { t1 } = niveles(100, 'SHORT', 2);
  const r = etiquetar({ signal: 'SHORT', atr: 2 }, ventana, 100, [vela(t1 - 0.5, 100.2)]);
  assert.equal(r.gano, true);
  assert.equal(r.motivo, 'TP1');
});
