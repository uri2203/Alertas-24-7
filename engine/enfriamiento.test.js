// El enfriamiento: la puerta que se escribia, se guardaba en disco y se
// restauraba al reiniciar... sin que nadie la leyera nunca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enEnfriamiento, ENFRIAMIENTO_POR_DEFECTO_MS } from './scanner.js';

const HORA = 60 * 60 * 1000;

test('sin registro previo, no bloquea', () => {
  assert.equal(enEnfriamiento({}, 'BTCUSDT', 'LONG', Date.now()).bloqueado, false);
  assert.equal(enEnfriamiento(null, 'BTCUSDT', 'LONG', Date.now()).bloqueado, false);
});

test('bloquea dentro de la ventana y dice cuanto falta', () => {
  const ahora = 1_000_000_000_000;
  const reg = { 'BTCUSDT-LONG': ahora - HORA };       // hace 1 h
  const r = enEnfriamiento(reg, 'BTCUSDT', 'LONG', ahora, 4 * HORA);
  assert.equal(r.bloqueado, true);
  assert.equal(r.restanMs, 3 * HORA, 'faltan 3 de las 4 horas');
});

test('deja pasar cuando se cumple la ventana', () => {
  const ahora = 1_000_000_000_000;
  const reg = { 'BTCUSDT-LONG': ahora - 4 * HORA };
  assert.equal(enEnfriamiento(reg, 'BTCUSDT', 'LONG', ahora, 4 * HORA).bloqueado, false);
});

test('distingue par y direccion', () => {
  const ahora = 1_000_000_000_000;
  const reg = { 'BTCUSDT-LONG': ahora - HORA };
  assert.equal(enEnfriamiento(reg, 'BTCUSDT', 'SHORT', ahora).bloqueado, false, 'otra direccion pasa');
  assert.equal(enEnfriamiento(reg, 'ETHUSDT', 'LONG',  ahora).bloqueado, false, 'otro par pasa');
  assert.equal(enEnfriamiento(reg, 'BTCUSDT', 'LONG',  ahora).bloqueado, true);
});

test('el escaner LEE el registro, no solo lo escribe', () => {
  // Esto es lo que fallaba: alertCooldown solo aparecia en escrituras.
  const fuente = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'scanner.js'), 'utf8');
  assert.ok(/enEnfriamiento\(\s*\n?\s*alertCooldown/.test(fuente),
    'el escaner debe consultar alertCooldown antes de enviar');
});

test('el valor por defecto son 4 horas', () => {
  assert.equal(ENFRIAMIENTO_POR_DEFECTO_MS, 4 * HORA);
});
