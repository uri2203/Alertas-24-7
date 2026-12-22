#!/usr/bin/env node
// structureScore puede devolver quality='none' (score < 40). STATE.structure solo
// tiene elite/strong/moderate/weak/filtered, y el contador usa `in`, asi que esas
// se pierden sin dejar rastro. Esto mide cuantas.
import { fetchCandles, MARCO_ENTRADA } from '../engine/scanner.js';
import { decidirSenal, UMBRAL_PRODUCCION } from '../engine/decision.js';

const CLAVES = ['elite','strong','moderate','weak','filtered'];  // como en STATE.structure
const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const TFS = ['1h','4h','1d'];

const tally = {}; let total = 0, perdidas = 0;

for (const sym of PARES) {
  const porTF = {};
  for (const tf of TFS) porTF[tf] = await fetchCandles(sym, tf, 400);
  if (TFS.some(tf => !porTF[tf]?.length)) continue;

  // recorre el historico recortando las velas, como hace el backtest
  for (let i = 250; i < porTF['4h'].length; i += 2) {
    const corte = porTF['4h'][i].time;
    const v = {};
    for (const tf of TFS) v[tf] = porTF[tf].filter(c => c.time <= corte);
    if (v['4h'].length < 60 || v['1d'].length < 60) continue;

    let d; try { d = decidirSenal({ sym, velasPorTF: v, umbralMin: UMBRAL_PRODUCCION, marcoEntrada: MARCO_ENTRADA }); } catch { continue; }
    const q = d?.quality;
    if (!q) continue;
    total++;
    tally[q] = (tally[q] || 0) + 1;
    if (!CLAVES.includes(q)) perdidas++;
  }
}

console.log('\n═══ Etiquetas de calidad que produce el sistema ═══\n');
for (const [k, n] of Object.entries(tally).sort((a,b) => b[1]-a[1])) {
  const cuenta = CLAVES.includes(k);
  console.log(`   ${k.padEnd(10)} ${String(n).padStart(5)}  ${cuenta ? 'se cuenta' : '<- NO existe en STATE.structure: se pierde'}`);
}
console.log('\n   decisiones con etiqueta:', total);
console.log(`   perdidas por el contador: ${perdidas}  (${total ? (perdidas/total*100).toFixed(2) : 0}%)`);
console.log('');
