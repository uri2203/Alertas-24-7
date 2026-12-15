// Al alargar el horizonte de 24 h a 48 casi meto un fallo grave: el camino se
// recorria con 300 velas de 5m, que cubren 25 HORAS. Un stop tocado en la hora
// 40 no se habria visto nunca, y la operacion habria cerrado "por tiempo" con el
// precio de la hora 25. Esta prueba vigila justo eso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const dir = mkdtempSync(join(tmpdir(), 'trk-'));
process.env.TRACKER_DATA_DIR = dir;
const { evaluatePending } = await import('./tracker.js');

test('pide velas suficientes para ver el horizonte entero', async () => {
  const hace30h = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  writeFileSync(join(dir, 'tracker.json'), JSON.stringify([{
    id: 'X', sym: 'BTCUSDT', tf: '4h', signal: 'LONG',
    entryPrice: 100, entry: 100, sl: 97, t1: 110, atr: 2,
    sentAt: hace30h, evaluated: false,
  }]));

  let pedidas = 0;
  await evaluatePending(async (_s, tf, limit) => { pedidas = limit; return []; });

  const minimo = (48 * 60) / 5;   // 48 h en velas de 5 minutos
  assert.ok(pedidas >= minimo,
    `pide ${pedidas} velas de 5m y hacen falta al menos ${minimo} para cubrir 48 h`);
});

test('las 300 velas de antes NO habrian bastado', () => {
  const horasQueCubren = (300 * 5) / 60;
  assert.ok(horasQueCubren < 48, `300 velas cubren ${horasQueCubren} h, menos que el horizonte`);
});

process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
