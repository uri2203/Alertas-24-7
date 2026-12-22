#!/usr/bin/env node
// Cuanto tarda DE VERDAD la validacion hacia delante. Le dije al usuario "unos 5
// meses"; conviene comprobarlo midiendo el ritmo real de operaciones en vez de
// repetir la cifra. No reimplementa nada: importa runBacktest, igual que
// medir-operaciones.js.
import { runBacktest } from '../engine/backtester.js';

const PARES = (process.env.PARES || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT').split(',');
const TF    = process.env.TF    || '4h';
const VELAS = Number(process.env.VELAS || 1200);

const ts = [];
for (const sym of PARES) {
  let trades = [];
  try { trades = await runBacktest(sym, TF, VELAS) || []; } catch { continue; }
  for (const t of trades) {
    // OJO: en las operaciones del BACKTEST entryTime son segundos epoch
    // (entryCandle.time), no milisegundos ni ISO. En la cuenta de papel el mismo
    // campo es un texto ISO. Leerlo mal da fechas de 1970.
    const crudo = t.entryTime ?? t.time;
    const ms = typeof crudo === 'number' ? crudo * 1000 : new Date(crudo).getTime();
    if (Number.isFinite(ms)) ts.push(ms);
  }
}

if (ts.length < 2) { console.log('\n   operaciones con fecha utilizable: ' + ts.length + '. Sin base para un ritmo.\n'); process.exit(0); }
ts.sort((a, b) => a - b);
const dias  = (ts[ts.length - 1] - ts[0]) / 86400000;
const porDia = ts.length / dias;

console.log('\n═══ Ritmo real de operaciones (los 7 pares juntos) ═══\n');
console.log('   operaciones:', ts.length);
console.log('   ventana    :', dias.toFixed(0), 'dias  (' + new Date(ts[0]).toISOString().slice(0, 10), '->', new Date(ts[ts.length - 1]).toISOString().slice(0, 10) + ')');
console.log('   ritmo      :', porDia.toFixed(3), 'op/dia  =  1 cada', (1 / porDia).toFixed(1), 'dias');
console.log('\n   para las 20 operaciones CERRADAS que exige la validacion:');
console.log('     ', (20 / porDia).toFixed(0), 'dias  =  unos', (20 / porDia / 30.4).toFixed(1), 'meses');
console.log('     (y hay que sumarle hasta 48 h de cierre por operacion)');
console.log('');
