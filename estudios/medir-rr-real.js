#!/usr/bin/env node
// sim-trading.js dice en un comentario "el stop esta mas cerca que el objetivo
// (R:R 2,5)". Un caso real dio 1,5. Esto mide la distribucion de verdad.
import { fetchCandles, MARCO_ENTRADA } from '../engine/scanner.js';
import { decidirSenal, UMBRAL_PRODUCCION } from '../engine/decision.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const TFS = ['1h','4h','1d'];
const rrs = [];

for (const sym of PARES) {
  const porTF = {}; for (const tf of TFS) porTF[tf] = await fetchCandles(sym, tf, 400);
  if (TFS.some(tf => !porTF[tf]?.length)) continue;
  for (let i = 250; i < porTF['4h'].length; i++) {
    const corte = porTF['4h'][i].time; const v = {};
    for (const tf of TFS) v[tf] = porTF[tf].filter(c => c.time <= corte);
    if (v['4h'].length < 60) continue;
    let d; try { d = decidirSenal({ sym, velasPorTF: v, umbralMin: UMBRAL_PRODUCCION, marcoEntrada: MARCO_ENTRADA }); } catch { continue; }
    if (d?.ok && typeof d.rr === 'number') rrs.push(d.rr);
  }
}

if (!rrs.length) { console.log('\n   sin señales: nada que medir.\n'); process.exit(0); }
rrs.sort((a,b) => a-b);
const unicos = [...new Set(rrs)];
console.log('\n═══ R:R real de las señales ═══\n');
console.log('   señales:', rrs.length);
console.log('   minimo :', rrs[0], '| mediana:', rrs[Math.floor(rrs.length/2)], '| maximo:', rrs[rrs.length-1]);
console.log('   valores distintos:', unicos.length <= 6 ? unicos.join(', ') : unicos.length + ' valores');
console.log('   el comentario dice 2,5');
console.log('');
