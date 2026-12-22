// La cuenta de papel: lo que estaba mal y ahora no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Carpeta propia: estas pruebas NO deben tocar data/sim-trades.json de verdad.
const dir = mkdtempSync(join(tmpdir(), 'papel-'));
process.env.SIM_DATA_DIR = dir;
const { openSimTrade, closeSimTrade, evaluateSimTrades, getAllSimTrades, getSimStatus } = await import('./sim-trading.js');

const vela = (low, high, t) => ({ time: t, low, high, open: low, close: high, vol: 1 });

test('BTC ya no abre con tamaño CERO', () => {
  // Antes: Math.floor(200 / 1043) = 0 -> pnl siempre 0 y BREAKEVEN en todo BTC.
  const t = openSimTrade({
    sym: 'BTCUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 46443, stopLoss: 45400, takeProfit: 49000, riskReward: 2.5,
    score: 65, quality: 'moderate', reasons: [],
  });
  assert.ok(t, 'la operacion debe abrirse');
  assert.ok(t.positionSize > 0, `tamaño ${t.positionSize} debe ser mayor que cero`);
  // 2% de 10.000 = 200 de riesgo, y la distancia al stop es 1043.
  const riesgoReal = t.positionSize * Math.abs(t.entryPrice - t.stopLoss);
  assert.ok(Math.abs(riesgoReal - 200) < 1, `deberia arriesgar ~200 y arriesga ${riesgoReal.toFixed(2)}`);
});

test('se cobran comisiones en los dos extremos', () => {
  const t = openSimTrade({
    sym: 'ETHUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 2400, stopLoss: 2330, takeProfit: 2600, riskReward: 2.5,
    score: 65, quality: 'moderate', reasons: [],
  });
  const cerrada = closeSimTrade(t.id, { exitPrice: 2400, exitReason: 'prueba' });
  assert.ok(cerrada.costos > 0, 'tiene que haber costos');
  assert.equal(cerrada.pnlBruto, 0, 'salir al precio de entrada es cero bruto');
  assert.ok(cerrada.pnl < 0, 'pero en neto se pierde la comision');
  assert.ok(Math.abs(cerrada.pnl + cerrada.costos) < 0.02, 'el neto es el bruto menos los costos');
});

test('una operacion puede pegar su objetivo y aun asi PERDER por comisiones', () => {
  // Objetivo muy cerca de la entrada: la ganancia no paga el ida y vuelta.
  const t = openSimTrade({
    sym: 'BTCUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 47949, stopLoss: 44351, takeProfit: 47990, riskReward: 2.5,
    score: 65, quality: 'moderate', reasons: [],
  });
  const cerrada = closeSimTrade(t.id, { exitPrice: 47990, exitReason: 'take_profit' });
  assert.ok(cerrada.pnlBruto > 0, 'en bruto gana');
  assert.ok(cerrada.pnl < 0, 'en neto pierde');
  assert.equal(cerrada.result, 'LOSS', 'y debe quedar registrada como PERDIDA, no como acierto');
});

test('el empate se mide en proporcion al tamaño, no en medio dolar', () => {
  const t = openSimTrade({
    sym: 'DOGEUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 0.21, stopLoss: 0.203, takeProfit: 0.23, riskReward: 2.5,
    score: 65, quality: 'moderate', reasons: [],
  });
  const cerrada = closeSimTrade(t.id, { exitPrice: 0.21, exitReason: 'prueba' });
  assert.ok(['LOSS', 'BREAKEVEN'].includes(cerrada.result));
  assert.ok(cerrada.notional > 1, 'el nocional debe ser real');
});

test('la evaluacion recorre el camino y asume el stop si coinciden', async () => {
  const t = openSimTrade({
    sym: 'TESTUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 100, stopLoss: 90, takeProfit: 120, riskReward: 2,
    score: 65, quality: 'moderate', reasons: [],
  });
  // Una sola vela que toca AMBOS: debe cerrarse en el stop.
  // +60 s: el filtro exige que la vela sea POSTERIOR a la entrada, y truncar al
  // segundo la dejaria milisegundos antes.
  const falso = async () => [vela(85, 125, Math.floor(Date.now() / 1000) + 60)];
  const n = await evaluateSimTrades(falso);
  assert.ok(n >= 1, 'debe cerrar al menos una');
  const cerrada = getAllSimTrades().find(x => x.id === t.id);
  assert.equal(cerrada.status, 'CLOSED');
  assert.equal(cerrada.exitReason, 'stop_loss', 'criterio conservador: el stop primero');
});

test('no se abre una operacion sin distancia al stop', () => {
  const t = openSimTrade({
    sym: 'XUSDT', tf: '4h', direction: 'LONG',
    entryPrice: 100, stopLoss: 100, takeProfit: 120, riskReward: 2,
    score: 65, quality: 'moderate', reasons: [],
  });
  assert.equal(t, null, 'sin riesgo definido no hay operacion');
});

test('el profit factor mide DINERO, no numero de operaciones', () => {
  // El caso que lo delataba: muchas ganancias pequeñas y pocas perdidas enormes.
  // Contando operaciones daba 1,5 (rentable) con la cuenta en numeros rojos.
  const abrir = (sym) => openSimTrade({
    sym, tf: '4h', direction: 'LONG', entryPrice: 1000, stopLoss: 900,
    takeProfit: 1100, riskReward: 2.5, score: 65, quality: 'moderate', reasons: [],
  });

  const mias = [];
  for (let i = 0; i < 3; i++) {
    // +0,5%: pequeña, pero por encima del 0,2% de comisiones.
    mias.push(closeSimTrade(abrir('AAAUSDT').id, { exitPrice: 1005, exitReason: 'prueba' }));
  }
  for (let i = 0; i < 2; i++) {
    mias.push(closeSimTrade(abrir('BBBUSDT').id, { exitPrice: 700, exitReason: 'prueba' }));
  }

  // La cuenta la comparten todas las pruebas del archivo: se miran SOLO estas.
  const ganadoras = mias.filter(t => t.pnl > 0);
  const perdedoras = mias.filter(t => t.pnl < 0);
  assert.equal(ganadoras.length, 3, 'tres ganadoras pequeñas');
  assert.equal(perdedoras.length, 2, 'dos perdedoras grandes');

  const ganado  = ganadoras.reduce((s, t) => s + t.pnl, 0);
  const perdido = Math.abs(perdedoras.reduce((s, t) => s + t.pnl, 0));
  assert.ok(ganado - perdido < 0, 'en dinero, estas cinco pierden');

  // Por numero de operaciones saldria 3/2 = 1,5. Por dinero, muy por debajo de 1.
  assert.ok(ganado / perdido < 1,
    `profit factor en dinero = ${(ganado / perdido).toFixed(3)}, no 1.5`);
});

test.after(() => rmSync(dir, { recursive: true, force: true }));
