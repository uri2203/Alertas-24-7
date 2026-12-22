#!/usr/bin/env node
// checkSpread no mide el spread comprador-vendedor (no se ve en velas): calcula
// min(variacion entre cierres, rango de la vela) y rechaza si pasa del 3%. Al ser
// el MINIMO, hacen falta las DOS cosas altas a la vez. Esto mide cuanto filtra de
// verdad, en el marco viejo (1d) y en el nuevo (4h).
import { fetchCandles } from '../engine/scanner.js';
import { checkSpread } from '../engine/structure.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];

for (const tf of ['4h', '1d']) {
  let total = 0, rechazadas = 0, suma = 0, max = 0;
  for (const sym of PARES) {
    const c = await fetchCandles(sym, tf, 400);
    if (!c?.length) continue;
    for (let i = 2; i < c.length; i++) {
      const r = checkSpread(c.slice(0, i + 1));
      total++; suma += r.spread; if (r.spread > max) max = r.spread;
      if (!r.ok) rechazadas++;
    }
  }
  const etiqueta = tf === '4h' ? '(el marco NUEVO de produccion)' : '(el marco VIEJO)';
  console.log(`\n   ${tf} ${etiqueta}`);
  console.log(`     velas: ${total} | rechazadas por la puerta: ${rechazadas} (${(rechazadas/total*100).toFixed(2)}%)`);
  console.log(`     medida media: ${(suma/total).toFixed(2)}% | maxima vista: ${max.toFixed(2)}% | umbral: 3%`);
}
console.log('');
