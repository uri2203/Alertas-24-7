// Simula operaciones de verdad con LA MISMA maquinaria que el backtester
// (stop antes que objetivo, comision ida y vuelta, division dentro/fuera de
// muestra). No reimplementa nada: importa runBacktest.
import { writeFileSync } from 'node:fs';
import { runBacktest } from '../engine/backtester.js';

const PARES   = (process.env.PARES || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT').split(',');
const TF      = process.env.TF    || '4h';
const VELAS   = Number(process.env.VELAS || 1200);
const UMBRAL  = Number(process.env.UMBRAL || 50);

const resumen = (arr) => {
  if (!arr.length) return { ops: 0 };
  const g = arr.filter(t => t.result === 'WIN').length;
  const neto = arr.reduce((a, t) => a + (t.pnl || 0), 0);
  return {
    ops: arr.length,
    aciertos: +(g / arr.length * 100).toFixed(1),
    netoPct: +(neto * 100).toFixed(2),
    medioPct: +(neto / arr.length * 100).toFixed(3),
  };
};

const salida = { tf: TF, velas: VELAS, umbral: UMBRAL, generado: new Date().toISOString(), pares: {} };
const todas = [];

for (const sym of PARES) {
  process.env.UMBRAL = String(UMBRAL);
  let trades = [];
  try {
    trades = await runBacktest(sym, TF, VELAS) || [];
  } catch (e) {
    console.log(`${sym}: ERROR ${e.message}`);
    continue;
  }
  todas.push(...trades);
  const dentro = trades.filter(t => t.muestra === 'dentro');
  const fuera  = trades.filter(t => t.muestra === 'fuera');
  salida.pares[sym] = { total: resumen(trades), dentro: resumen(dentro), fuera: resumen(fuera) };
  const f = salida.pares[sym].fuera;
  console.log(`>>> ${sym.padEnd(9)} total ${trades.length} ops | FUERA de muestra: ${f.ops} ops, ${f.aciertos ?? '-'}% aciertos, neto ${f.netoPct ?? '-'}%`);
}

const dentroT = todas.filter(t => t.muestra === 'dentro');
const fueraT  = todas.filter(t => t.muestra === 'fuera');
salida.agregado = { total: resumen(todas), dentro: resumen(dentroT), fuera: resumen(fueraT) };

console.log(`\n═══ AGREGADO, umbral ${UMBRAL}, ${PARES.length} pares, ${VELAS} velas de ${TF} ═══`);
console.log('   dentro de muestra:', JSON.stringify(salida.agregado.dentro));
console.log('   FUERA de muestra :', JSON.stringify(salida.agregado.fuera));
console.log('   (costos ya descontados: 0,2% ida y vuelta)');

writeFileSync(new URL(`./medicion-ops-u${UMBRAL}.json`, import.meta.url), JSON.stringify(salida, null, 2));
