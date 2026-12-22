#!/usr/bin/env node
// Cuando detectNews da >= 25, la alerta imprime "News SL/TP: ATR 1.2x SL / 3.0x
// TP" justo al lado del stop... y los niveles NO llevan ese ajuste: nadie aplica
// los multiplicadores. Esto mide cada cuanto la alerta diria eso.
import { fetchCandles } from '../engine/scanner.js';
import { detectNews } from '../engine/news.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
let total = 0, con25 = 0, con50 = 0, con75 = 0;
const picos = [];

for (const sym of PARES) {
  const c = await fetchCandles(sym, '4h', 500);
  if (!c?.length) continue;
  for (let i = 60; i < c.length; i++) {
    const n = detectNews(c.slice(0, i + 1), c.slice(0, i));
    const s = n?.score || 0;
    total++;
    if (s >= 25) con25++;
    if (s >= 50) con50++;
    if (s >= 75) { con75++; if (picos.length < 4) picos.push(`${sym} ${new Date(c[i].time*1000).toISOString().slice(0,10)}: ${s}`); }
  }
}

console.log('\n═══ Cada cuanto la alerta anunciaria un ajuste que no aplica ═══\n');
console.log('   velas evaluadas:', total);
console.log(`   score >= 25 (imprime "MODERATE_NEWS"): ${con25}  (${(con25/total*100).toFixed(2)}%)`);
console.log(`   score >= 50 (imprime "EXTREME_NEWS") : ${con50}  (${(con50/total*100).toFixed(2)}%)`);
console.log(`   score >= 75                          : ${con75}  (${(con75/total*100).toFixed(2)}%)`);
if (picos.length) { console.log('\n   ejemplos de pico:'); for (const p of picos) console.log('     ', p); }
console.log('');
