// El stop movil. Existia SOLO dentro del backtester: el sistema real nunca lo
// ejecutaba, asi que el backtest cobraba las ganancias de un gesto que nadie
// hacia. Estas pruebas fijan las reglas de la version de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nivelTrailing, TRAILING_ACTIVACION, TRAILING_DISTANCIA_ATR } from './risk.js';
import { recorrerCamino } from './tracker.js';

const vela = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c });

test('no se activa antes de la ganancia minima', () => {
  // +0,5% con activacion al 1%: todavia no
  const r = nivelTrailing({ entrada: 100, precioActual: 100.5, signal: 'LONG', atr: 1, stopActual: 97 });
  assert.equal(r, 97, 'el stop sigue donde estaba');
});

test('se activa pasada la ganancia minima, a 1,5 ATR del precio', () => {
  const r = nivelTrailing({ entrada: 100, precioActual: 105, signal: 'LONG', atr: 2, stopActual: 97 });
  assert.equal(r, 105 - 2 * TRAILING_DISTANCIA_ATR, '105 menos 1,5 x ATR');
  assert.ok(r > 97, 'y mejora el stop original');
});

test('NUNCA retrocede', () => {
  // el precio sube a 110 (stop a 107) y luego baja a 106
  let sl = nivelTrailing({ entrada: 100, precioActual: 110, signal: 'LONG', atr: 2, stopActual: 97 });
  assert.equal(sl, 107);
  sl = nivelTrailing({ entrada: 100, precioActual: 106, signal: 'LONG', atr: 2, stopActual: sl });
  assert.equal(sl, 107, 'el stop se queda en 107, no baja a 103');
});

test('en SHORT trabaja al reves y tampoco retrocede', () => {
  let sl = nivelTrailing({ entrada: 100, precioActual: 90, signal: 'SHORT', atr: 2, stopActual: 103 });
  assert.equal(sl, 93, '90 mas 1,5 x ATR');
  sl = nivelTrailing({ entrada: 100, precioActual: 94, signal: 'SHORT', atr: 2, stopActual: sl });
  assert.equal(sl, 93, 'no sube a 97');
});

test('sin ATR no inventa nada', () => {
  assert.equal(nivelTrailing({ entrada: 100, precioActual: 110, signal: 'LONG', atr: 0,    stopActual: 97 }), 97);
  assert.equal(nivelTrailing({ entrada: 100, precioActual: 110, signal: 'LONG', atr: null, stopActual: 97 }), 97);
  assert.equal(nivelTrailing({ entrada: 0,   precioActual: 110, signal: 'LONG', atr: 2,    stopActual: 97 }), 97);
});

test('la activacion es del 1%', () => {
  assert.equal(TRAILING_ACTIVACION, 0.01);
});

// ── el recorrido del camino ──────────────────────────────────────
const rec = { signal: 'LONG', entry: 100, sl: 97, t1: 110, atr: 2 };

test('sin trailing se comporta igual que antes', () => {
  const velas = [vela(1, 100, 105, 99, 104), vela(2, 104, 106, 100, 101)];
  assert.equal(recorrerCamino(rec, velas), null, 'sigue abierta: ni stop ni objetivo');
});

test('con trailing, el stop movido SI cierra la operacion', () => {
  const velas = [
    vela(1, 100, 105, 99, 105),   // cierra en 105 -> el stop sube a 102
    vela(2, 105, 105, 101, 101),  // baja a 101: toca el stop movido
  ];
  const sin = recorrerCamino(rec, velas);
  const con = recorrerCamino(rec, velas, { trailing: true });
  assert.equal(sin, null, 'sin trailing no habria cerrado');
  assert.equal(con.motivo, 'TRAILING');
  assert.equal(con.precio, 102, 'sale en 105 - 1,5x2');
  assert.equal(con.time, 2, 'en la vela siguiente, no en la que lo movio');
});

test('el stop nuevo NO rige dentro de la vela que lo genero', () => {
  // Una sola vela que sube a 105 y en la misma se hunde a 101. Nadie habria
  // movido la orden a mitad de vela, asi que no puede salir en 102.
  const velas = [vela(1, 100, 105, 101, 105)];
  assert.equal(recorrerCamino(rec, velas, { trailing: true }), null);
});

test('el objetivo sigue mandando sobre el trailing', () => {
  const velas = [vela(1, 100, 110, 99, 110)];
  const r = recorrerCamino(rec, velas, { trailing: true });
  assert.equal(r.motivo, 'TP1');
  assert.equal(r.precio, 110);
});

test('el stop ORIGINAL se distingue del movido', () => {
  const velas = [vela(1, 100, 101, 96, 97)];   // cae al stop original
  const r = recorrerCamino(rec, velas, { trailing: true });
  assert.equal(r.motivo, 'SL', 'no es TRAILING: el stop nunca se movio');
});

// ── los avisos: sin ellos el trailing no existe fuera del backtest ──
import { avisoDeTrailing } from './tracker.js';
import { buildTrailingMessage } from './telegram.js';

const H = 3600;   // una hora en segundos
const abierta = { sym: 'BTCUSDT', tf: '1h', signal: 'LONG', entry: 100, entryPrice: 100, sl: 97, t1: 120, atr: 2 };

test('no avisa si el trailing nunca llego a activarse', () => {
  const velas = [vela(1 * H, 100, 100.4, 99.8, 100.3)];   // +0,3%
  assert.equal(avisoDeTrailing(abierta, velas), null);
});

test('avisa con el nivel y lo que deja asegurado', () => {
  const velas = [vela(1 * H, 100, 106, 99, 106)];         // +6% -> stop a 103
  const a = avisoDeTrailing(abierta, velas);
  assert.equal(a.nivel, 103);
  assert.equal(a.anterior, 97, 'venia del stop original');
  assert.equal(a.aseguradoPct, 3, 'deja asegurado un 3%');
});

test('no repite el aviso si apenas ha mejorado', () => {
  const velas = [vela(1 * H, 100, 106, 99, 106)];         // stop a 103
  const yaAvisado = { ...abierta, stopAvisado: 102.9 };   // +0,1%: no vale la pena
  assert.equal(avisoDeTrailing(yaAvisado, velas), null);
});

test('vuelve a avisar cuando la mejora es de verdad', () => {
  const velas = [vela(1 * H, 100, 110, 99, 110)];         // stop a 107
  const a = avisoDeTrailing({ ...abierta, stopAvisado: 103 }, velas);
  assert.equal(a.nivel, 107);
  assert.equal(a.anterior, 103);
});

test('respeta el ritmo del marco: no mueve el stop cada 5 minutos', () => {
  // Cinco velas de 5m subiendo, con marco 1h: solo puede ajustar una vez.
  const base = 1_700_000_000;   // epoch de verdad: el ritmo se mide sobre el reloj
  const velas = [0, 300, 600, 900, 1200].map((t, i) => vela(base + t, 100, 104 + i, 99, 104 + i));
  const a = avisoDeTrailing({ ...abierta, tf: '1h' }, velas);
  assert.equal(a.nivel, 101, 'se quedo en el ajuste de la primera vela (104 - 3)');
});

test('el mensaje dice que hay que ir a moverlo a mano', () => {
  const m = buildTrailingMessage({ sym: 'BTCUSDT', signal: 'LONG', nivel: 103, anterior: 97, entrada: 100, aseguradoPct: 3 });
  assert.ok(m.includes('103'), 'lleva el nivel nuevo');
  assert.ok(/mover|sube/i.test(m), 'pide moverlo');
  assert.ok(/no lo mueves/i.test(m), 'avisa de que si no lo mueve, no cuenta');
});

test('sin ATR no hay aviso', () => {
  assert.equal(avisoDeTrailing({ ...abierta, atr: null }, [vela(H, 100, 110, 99, 110)]), null);
});
