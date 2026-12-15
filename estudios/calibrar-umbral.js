// Elegir el umbral MIRANDO SOLO EL TRAMO DENTRO DE MUESTRA.
// Si se escoge mirando todo el historial, el resultado "fuera de muestra" ya no
// es fuera de muestra: es el mismo dato con otro nombre.
// Un solo umbral agrupado para los 7 pares (1 parametro), no uno por par (7).
import { writeFileSync } from 'node:fs';
import { fetchCandles } from '../engine/scanner.js';
import { decidirSenal } from '../engine/decision.js';

const PARES = (process.env.PARES || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT').split(',');
const TF    = process.env.TF    || '4h';
const PADRE = process.env.PADRE || '1d';
const VELAS = Number(process.env.VELAS || 1500);
const PASO  = Number(process.env.PASO  || 3);
const CORTE = 0.70;

const dentro = [], fuera = [], porPar = {};

for (const sym of PARES) {
  const hijas  = await fetchCandles(sym, TF, VELAS);
  const padres = await fetchCandles(sym, PADRE, Math.ceil(VELAS / 6) + 60);
  if (!hijas.length) continue;
  const tCorte = hijas[Math.floor(hijas.length * CORTE)].time;
  porPar[sym] = { dentro: [], fuera: [] };

  for (let i = 200; i < hijas.length; i += PASO) {
    const t = hijas[i].time;
    const padre = padres.filter(v => v.time <= t);
    if (padre.length < 50) continue;
    const r = decidirSenal({
      velasPorTF: { [PADRE]: padre, [TF]: hijas.slice(0, i + 1) },
      sym, umbralMin: 0, scoreMinimo: 0,
    });
    if (typeof r.score !== 'number') continue;
    (t <= tCorte ? dentro : fuera).push(r.score);
    (t <= tCorte ? porPar[sym].dentro : porPar[sym].fuera).push(r.score);
  }
  console.log(`${sym.padEnd(9)} dentro ${porPar[sym].dentro.length} barras | fuera ${porPar[sym].fuera.length}`);
}

dentro.sort((a, b) => a - b);
fuera.sort((a, b) => a - b);
const pct = (arr, q) => arr.length ? arr[Math.floor(arr.length * q)] : null;

const candidatos = {};
for (const q of [0.90, 0.95, 0.98, 0.99]) {
  const u = pct(dentro, q);
  candidatos[`p${Math.round(q * 100)}`] = {
    umbral: u,
    crucesDentro: dentro.filter(s => s >= u).length,
    crucesFuera:  fuera.filter(s => s >= u).length,
  };
}

console.log(`\nDistribucion DENTRO de muestra (${dentro.length} barras): mediana ${pct(dentro, 0.5)} | p90 ${pct(dentro, 0.9)} | p95 ${pct(dentro, 0.95)} | p98 ${pct(dentro, 0.98)} | p99 ${pct(dentro, 0.99)} | max ${dentro[dentro.length - 1]}`);
console.log(`Distribucion FUERA  de muestra (${fuera.length} barras): mediana ${pct(fuera, 0.5)} | p90 ${pct(fuera, 0.9)} | max ${fuera[fuera.length - 1]}`);
console.log('\nUmbrales candidatos (elegidos SOLO con el tramo dentro de muestra):');
for (const [k, v] of Object.entries(candidatos)) {
  console.log(`   ${k}: umbral ${v.umbral} -> ${v.crucesDentro} cruces dentro, ${v.crucesFuera} fuera`);
}
console.log('\n(El umbral actual de produccion es 70.)');

writeFileSync(new URL('./calibracion.json', import.meta.url),
  JSON.stringify({ tf: TF, velas: VELAS, paso: PASO, corte: CORTE, generado: new Date().toISOString(), candidatos, barras: { dentro: dentro.length, fuera: fuera.length } }, null, 2));
