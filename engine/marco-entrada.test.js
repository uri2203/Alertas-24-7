// El marco de entrada. Produccion entraba en DIARIO y el backtest en 4h, porque
// los dos lo elegian como "la ultima clave del objeto": con los marcos en orden
// 1h, 4h, 1d, .pop() daba '1d'. Se median como si fueran el mismo sistema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirSenal } from './decision.js';
import { MARCO_ENTRADA } from './scanner.js';

// Velas sinteticas: suficientes y con algo de movimiento.
const velas = (n, base) => Array.from({ length: n }, (_, i) => {
  const c = base + Math.sin(i / 7) * base * 0.02;
  return { time: 1_700_000_000 + i * 3600, open: c, high: c * 1.004, low: c * 0.996, close: c, volume: 1000 };
});

const tresMarcos = () => ({ '1h': velas(120, 100), '4h': velas(120, 100), '1d': velas(120, 100) });

test('el escaner entra en 4h, que es lo medido', () => {
  assert.equal(MARCO_ENTRADA, '4h');
});

test('cuando se pide el marco, se respeta', () => {
  const d = decidirSenal({ velasPorTF: tresMarcos(), marcoEntrada: '4h', sym: 'BTCUSDT', umbralMin: 0, scoreMinimo: 0 });
  assert.equal(d.entryTF, '4h', 'debe entrar en el marco pedido, no en el ultimo del objeto');
});

test('sin pedirlo, sigue el comportamiento viejo (el ultimo del objeto)', () => {
  const d = decidirSenal({ velasPorTF: tresMarcos(), sym: 'BTCUSDT', umbralMin: 0, scoreMinimo: 0 });
  assert.equal(d.entryTF, '1d', 'asi se comportaba antes; no se rompe a quien llame sin el parametro');
});

test('un marco que no esta no se inventa', () => {
  const d = decidirSenal({ velasPorTF: { '4h': velas(120, 100), '1d': velas(120, 100) },
                           marcoEntrada: '15m', sym: 'BTCUSDT', umbralMin: 0, scoreMinimo: 0 });
  assert.equal(d.entryTF, '1d', 'cae al comportamiento viejo en vez de romper');
});

test('el marco de entrada decide de verdad, no es decorativo', () => {
  // Mismos marcos, entradas distintas: los niveles no pueden salir iguales.
  const m = tresMarcos();
  const a = decidirSenal({ velasPorTF: m, marcoEntrada: '4h', sym: 'BTCUSDT', umbralMin: 0, scoreMinimo: 0 });
  const b = decidirSenal({ velasPorTF: m, marcoEntrada: '1d', sym: 'BTCUSDT', umbralMin: 0, scoreMinimo: 0 });
  assert.notEqual(a.entryTF, b.entryTF);
});
