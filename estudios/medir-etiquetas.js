// ¿Que aprende el agente? Compara la etiqueta con la que se entrena hoy
// (stop y objetivo simetricos a 2xATR, R:R 1:1) con la que corresponde al
// sistema REAL (calcDynamicSL / calcDynamicTP, R:R ~2,5).
import { fetchCandles } from '../engine/scanner.js';
import { scoreSignal, TF_CONFIG } from '../engine/signals.js';
import { calcDynamicSL, calcDynamicTP } from '../engine/risk.js';
import { detectRegime } from '../engine/regime.js';
import { recorrerCamino } from '../engine/tracker.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const TFS = ['1h', '4h'];
const COSTO = 0.002;

let total = 0, ganaHoy = 0, ganaReal = 0, cambian = 0, sinResolverHoy = 0, sinResolverReal = 0;
let rrReal = [];

for (const sym of PARES) {
  for (const tf of TFS) {
    const candles = await fetchCandles(sym, tf, 1500);
    if (!candles || candles.length < 250) continue;

    for (let i = 200; i < candles.length - 50; i += 5) {
      const window = candles.slice(0, i + 1);
      const sig = await scoreSignal(window, tf, TF_CONFIG);
      if (!sig || sig.signal === 'WAIT') continue;

      const entry = candles[i].close;
      const atr = sig.atr || 1;
      const future = candles.slice(i + 1, i + 51);
      if (future.length < 10) continue;
      total++;

      // --- ETIQUETA DE HOY: +-2 ATR, simetrica. Si no se resuelve: PERDIDA.
      const slHoy = sig.signal === 'LONG' ? entry - atr * 2 : entry + atr * 2;
      const tpHoy = sig.signal === 'LONG' ? entry + atr * 2 : entry - atr * 2;
      const hoy = recorrerCamino({ signal: sig.signal, sl: slHoy, t1: tpHoy }, future);
      const gHoy = hoy ? hoy.motivo === 'TP1' : false;
      if (!hoy) sinResolverHoy++;
      if (gHoy) ganaHoy++;

      // --- ETIQUETA REAL: la del sistema que de verdad opera.
      const regimen = detectRegime(window)?.regime ?? null;
      const slReal = calcDynamicSL(entry, sig.signal, atr, null, regimen);
      const { t1: tpReal } = calcDynamicTP(entry, slReal, sig.signal, null, regimen);
      const riesgo = Math.abs(entry - slReal);
      if (riesgo > 0) rrReal.push(Math.abs(tpReal - entry) / riesgo);
      const real = recorrerCamino({ signal: sig.signal, sl: slReal, t1: tpReal }, future);
      // Con costos: ganar es ganar NETO.
      let gReal = false;
      if (real) {
        const bruto = Math.abs(real.precio - entry) / entry * (real.motivo === 'TP1' ? 1 : -1);
        gReal = bruto - COSTO > 0;
      } else {
        sinResolverReal++;
      }
      if (gReal) ganaReal++;
      if (gHoy !== gReal) cambian++;
    }
  }
}

const media = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
console.log(`\nEjemplos de entrenamiento generados: ${total}`);
console.log(`\n  R:R con que se entrena hoy .... 1.00 (simetrico, +-2 ATR)`);
console.log(`  R:R que usa el sistema real ... ${media(rrReal).toFixed(2)}`);
console.log(`\n  Etiquetados GANADORES hoy ..... ${ganaHoy} (${(ganaHoy / total * 100).toFixed(1)}%)`);
console.log(`  Etiquetados GANADORES de verdad ${ganaReal} (${(ganaReal / total * 100).toFixed(1)}%)`);
console.log(`\n  ETIQUETAS QUE CAMBIAN ......... ${cambian} de ${total} (${(cambian / total * 100).toFixed(1)}%)`);
console.log(`\n  Sin resolver en 50 velas: hoy ${sinResolverHoy} (se marcan PERDIDA), real ${sinResolverReal}`);
