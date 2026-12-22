// El backtest NO aplica cuatro filtros que si aplica produccion. Esto mide
// cuantas de las señales operables mueren en esos filtros, es decir cuanto se
// aleja el sistema real del que se midio.
import { fetchCandles } from '../engine/scanner.js';
import { decidirSenal, UMBRAL_PRODUCCION } from '../engine/decision.js';
import { checkSpread } from '../engine/structure.js';
import { etiquetar } from '../engine/etiquetas.js';

const PARES = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT'];
const HORAS_MUERTAS = [2, 3, 4, 5];   // lo que bloquea checkTimeFilter

// checkTimeFilter usa el reloj: en historia hay que usar la hora DE LA VELA.
function horaMexicana(tsSegundos) {
  const s = new Date(tsSegundos * 1000).toLocaleString('en-US', { timeZone: 'America/Mexico_City' });
  return new Date(s).getHours();
}

let operables = 0, muerenSpread = 0, muerenHora = 0, muerenAmbos = 0, sobreviven = 0;
const porPar = {};
const bloqueadas = [], enviadas = [];

for (const sym of PARES) {
  const c1h = await fetchCandles(sym, '1h', 1000);
  const c4h = await fetchCandles(sym, '4h', 1000);
  if (!c1h?.length || !c4h?.length) continue;
  porPar[sym] = { ops: 0, spread: 0, hora: 0 };

  for (let i = 300; i < c1h.length; i += 4) {
    const t = c1h[i].time;
    const v1 = c1h.slice(0, i + 1);
    const v4 = c4h.filter(v => v.time <= t);
    if (v4.length < 100) continue;

    const d = decidirSenal({
      velasPorTF: { '1h': v1, '4h': v4 },
      sym,
      umbralMin: UMBRAL_PRODUCCION,
      scoreMinimo: UMBRAL_PRODUCCION,
      precioEntrada: c1h[i].close,
    });
    if (!d.ok) continue;

    operables++; porPar[sym].ops++;
    const spreadMal = !checkSpread(v1).ok;
    const horaMala  = HORAS_MUERTAS.includes(horaMexicana(t));
    if (spreadMal) { muerenSpread++; porPar[sym].spread++; }
    if (horaMala)  { muerenHora++;   porPar[sym].hora++; }
    if (spreadMal && horaMala) muerenAmbos++;
    if (!spreadMal && !horaMala) sobreviven++;

    // ¿Las que bloquea produccion eran buenas o malas? Se etiquetan con los
    // niveles y los costos reales, igual que el agente.
    const futuro = c1h.slice(i + 1, i + 51);
    if (futuro.length >= 10) {
      const e = etiquetar({ signal: d.direccion, atr: (d.atrPct / 100) * d.entry }, v1, d.entry, futuro);
      if (e) (spreadMal || horaMala ? bloqueadas : enviadas).push(e.neto);
    }
  }
}

const pct = n => operables ? (n / operables * 100).toFixed(1) + '%' : '-';
console.log(`\nSeñales operables a umbral ${UMBRAL_PRODUCCION} (lo que mide el backtest): ${operables}`);
console.log(`\n  Mueren en el filtro de spread ... ${muerenSpread} (${pct(muerenSpread)})`);
console.log(`  Mueren por la hora (2-5am MX) .. ${muerenHora} (${pct(muerenHora)})`);
console.log(`  Mueren en los dos .............. ${muerenAmbos}`);
console.log(`\n  LLEGAN A ENVIARSE .............. ${sobreviven} (${pct(sobreviven)})`);
console.log(`  Se pierden por el camino ....... ${operables - sobreviven} (${pct(operables - sobreviven)})`);
const suma = a => a.reduce((x, y) => x + y, 0);
const media = a => (a.length ? suma(a) / a.length : 0);
console.log(`
  Y las que produccion bloquea, ¿eran buenas?`);
console.log(`     ENVIADAS   ${String(enviadas.length).padStart(3)} ops, neto ${(suma(enviadas) * 100).toFixed(2)}%, media ${(media(enviadas) * 100).toFixed(3)}%`);
console.log(`     BLOQUEADAS ${String(bloqueadas.length).padStart(3)} ops, neto ${(suma(bloqueadas) * 100).toFixed(2)}%, media ${(media(bloqueadas) * 100).toFixed(3)}%`);
console.log(`     -> el filtro ${media(bloqueadas) < media(enviadas) ? 'AYUDA: se lleva las peores' : 'ESTORBA: se lleva operaciones mejores que la media'}`);
console.log('\n  Por par:');
for (const [s, v] of Object.entries(porPar)) {
  if (!v.ops) continue;
  console.log(`     ${s.padEnd(9)} ${String(v.ops).padStart(3)} operables, ${v.spread} por spread, ${v.hora} por hora`);
}
