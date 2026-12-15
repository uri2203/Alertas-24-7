// ¿Puede este sistema emitir una señal? Mide el score de estructura bar a bar
// sobre historial largo, en todos los pares, usando LA MISMA decision que opera.
// No simula operaciones: responde a "cuantas veces se cruza el umbral".
import { writeFileSync } from 'node:fs';
import { fetchCandles } from '../engine/scanner.js';
import { decidirSenal } from '../engine/decision.js';

const PARES  = (process.env.PARES || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT').split(',');
const TF     = process.env.TF     || '4h';
const PADRE  = process.env.PADRE  || '1d';
const VELAS  = Number(process.env.VELAS || 3000);
const PASO   = Number(process.env.PASO  || 3);     // 1 de cada 3 barras: el score se mueve despacio
const UMBRALES = [75, 70, 65, 60, 55, 50, 45, 40];

const pct = (arr, q) => arr.length ? arr[Math.floor(arr.length * q)] : 0;
const salida = { tf: TF, padre: PADRE, velas: VELAS, paso: PASO, generado: new Date().toISOString(), pares: {} };

for (const sym of PARES) {
  const hijas = await fetchCandles(sym, TF, VELAS);
  const padres = await fetchCandles(sym, PADRE, Math.ceil(VELAS / 6));
  const scores = [], motivos = {}, razones = {};
  let direcciones = { LONG: 0, SHORT: 0, WAIT: 0 };

  for (let i = 200; i < hijas.length; i += PASO) {
    const t = hijas[i].time;
    const padre = padres.filter(v => v.time <= t);
    if (padre.length < 50) continue;
    const r = decidirSenal({
      velasPorTF: { [PADRE]: padre, [TF]: hijas.slice(0, i + 1) },
      sym, umbralMin: 0, scoreMinimo: 0,
    });
    motivos[r.motivo] = (motivos[r.motivo] || 0) + 1;
    direcciones[r.direccion || 'WAIT'] = (direcciones[r.direccion || 'WAIT'] || 0) + 1;
    if (typeof r.score === 'number') scores.push(r.score);
    for (const z of (r.reasons || [])) razones[z] = (razones[z] || 0) + 1;
  }

  scores.sort((a, b) => a - b);
  const cruces = {};
  for (const u of UMBRALES) cruces[u] = scores.filter(s => s >= u).length;

  salida.pares[sym] = {
    barras: scores.length,
    desde: hijas.length ? new Date(hijas[0].time * 1000).toISOString().slice(0, 10) : null,
    hasta: hijas.length ? new Date(hijas[hijas.length - 1].time * 1000).toISOString().slice(0, 10) : null,
    mediana: pct(scores, 0.5), p90: pct(scores, 0.9), p99: pct(scores, 0.99),
    maximo: scores[scores.length - 1] ?? 0,
    cruces, motivos, direcciones,
    razonesTop: Object.entries(razones).sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
  const p = salida.pares[sym];
  console.log(`${sym.padEnd(9)} ${p.barras} barras (${p.desde}..${p.hasta}) | mediana ${p.mediana} p90 ${p.p90} p99 ${p.p99} MAX ${p.maximo} | >=70: ${p.cruces[70]} >=60: ${p.cruces[60]} >=50: ${p.cruces[50]} >=40: ${p.cruces[40]}`);
}

writeFileSync(new URL('./medicion-score.json', import.meta.url), JSON.stringify(salida, null, 2));
console.log('\nTotal de barras que cruzan cada umbral, sumando los 7 pares:');
for (const u of UMBRALES) {
  const n = Object.values(salida.pares).reduce((a, p) => a + p.cruces[u], 0);
  const tot = Object.values(salida.pares).reduce((a, p) => a + p.barras, 0);
  console.log(`   >=${u}: ${n} de ${tot} barras (${(n / tot * 100).toFixed(2)}%)`);
}
