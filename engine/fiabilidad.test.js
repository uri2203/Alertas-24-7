// ═══════════════════════════════════════════════════════════════
//  engine/fiabilidad.test.js — pruebas de los fallos 24/7 corregidos
//  Cada prueba falla con el codigo de antes del arreglo.
// ═══════════════════════════════════════════════════════════════
import { test } from 'node:test';
import assert from 'node:assert';
import { umbralAdaptativo, scannerHealth, STATE, CICLO_MS } from './scanner.js';
import { sendTelegram, buildAlertMessage } from './telegram.js';

test('umbral adaptativo: ganando exige MENOS calidad que perdiendo', () => {
  const ganando  = umbralAdaptativo(75, 20);
  const base     = umbralAdaptativo(60, 20);
  const perdiendo = umbralAdaptativo(40, 20);
  // Esto es lo que estaba invertido: daba 80 ganando y 75 perdiendo.
  assert.ok(ganando < perdiendo, `ganando ${ganando} deberia ser < perdiendo ${perdiendo}`);
  assert.ok(ganando <= base,     `ganando ${ganando} deberia ser <= base ${base}`);
  assert.ok(perdiendo >= base,   `perdiendo ${perdiendo} deberia ser >= base ${base}`);
});

test('umbral adaptativo: con menos de 10 operaciones no se adapta', () => {
  assert.strictEqual(umbralAdaptativo(90, 9), umbralAdaptativo(10, 9));
  assert.strictEqual(umbralAdaptativo(90, 0), umbralAdaptativo(60, 20));
});

test('scannerHealth: sin ningun escaneo, no esta sano', () => {
  STATE.daemonActive = true; STATE.paused = false; STATE.lastScan = null;
  assert.strictEqual(scannerHealth().ok, false);
});

test('scannerHealth: escaneo reciente = sano', () => {
  STATE.daemonActive = true; STATE.paused = false;
  STATE.lastScan = new Date().toISOString();
  const s = scannerHealth();
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.minutosDesdeUltimoEscaneo, 0);
});

test('scannerHealth: escaneo viejo = 503 (el fallo silencioso que /ping no veia)', () => {
  STATE.daemonActive = true; STATE.paused = false;
  STATE.lastScan = new Date(Date.now() - CICLO_MS * 3).toISOString();
  assert.strictEqual(scannerHealth().ok, false);
});

test('scannerHealth: pausado a proposito no es una falla', () => {
  STATE.daemonActive = true; STATE.paused = true;
  STATE.lastScan = new Date(Date.now() - CICLO_MS * 10).toISOString();
  assert.strictEqual(scannerHealth().ok, true);
  STATE.paused = false;
});

test('sendTelegram: sin token no finge exito ni toca la red', async () => {
  const r = await sendTelegram('', '', 'hola');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.intentos, 0);
  assert.match(r.error, /sin configurar/);
});

test('buildAlertMessage: escapa HTML en texto libre (si no, Telegram devuelve 400)', () => {
  const msg = buildAlertMessage('BTCUSDT', '4h', {
    signal: 'LONG', quality: 'elite', score: 90,
    entry: 100, sl: 95, t1: 110, t2: 120, atr: 2, rr: '2.5',
    reasons: ['<b>fake</b> & raro', 'normal'],
    regime: 'trend<script>',
  });
  assert.ok(!msg.includes('<b>fake</b>'), 'no debe colar HTML del dato');
  assert.ok(msg.includes('&lt;b&gt;fake&lt;/b&gt;'));
  assert.ok(msg.includes('&amp;'));
  assert.ok(msg.includes('trend&lt;script&gt;'));
  assert.ok(msg.includes('<b>SEÑAL LONG'), 'las etiquetas de la plantilla si quedan');
});
