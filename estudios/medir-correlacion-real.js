#!/usr/bin/env node
// detectRedundantSignals exige correlacion > 0.8. Si la correlacion real entre
// estos pares casi nunca llega ahi, el filtro no dispara y las señales
// correlacionadas salen igual. Hay que saberlo, no suponerlo.
import { fetchCandles } from '../engine/scanner.js';
import { correlationMatrix } from '../engine/correlation.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const velasPorPar = {};
for (const sym of PARES) velasPorPar[sym] = await fetchCandles(sym, '4h', 300);

const m = correlationMatrix(velasPorPar);
if (!m) { console.log('   la matriz salio nula'); process.exit(0); }

const vistas = [];
for (let i = 0; i < PARES.length; i++)
  for (let j = i + 1; j < PARES.length; j++) {
    const c = m[PARES[i]]?.[PARES[j]];
    if (typeof c === 'number') vistas.push({ a: PARES[i], b: PARES[j], c });
  }
vistas.sort((x, y) => y.c - x.c);

console.log('\n═══ Correlacion REAL entre pares (4h, 300 velas) ═══\n');
for (const v of vistas.slice(0, 8))
  console.log(`   ${v.a.replace('USDT','').padEnd(5)} / ${v.b.replace('USDT','').padEnd(5)} ${v.c.toFixed(3)}${v.c > 0.8 ? '   <- pasa el umbral 0.8' : ''}`);
const pasan = vistas.filter(v => v.c > 0.8).length;
console.log('\n   parejas por encima de 0.8:', pasan, 'de', vistas.length);
console.log('   maxima:', vistas[0].c.toFixed(3), '| mediana:', vistas[Math.floor(vistas.length / 2)].c.toFixed(3));
console.log(pasan ? '\n   -> el filtro de redundancia SI puede disparar.' : '\n   -> OJO: el umbral 0.8 no lo alcanza NINGUNA pareja: el filtro no dispara nunca.');
console.log('');
