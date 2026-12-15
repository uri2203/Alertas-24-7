#!/usr/bin/env node
// Produccion pasa TRES marcos (1h, 4h, 1d) y el backtest solo DOS (4h, 1d), los
// dos entrando en 4h. ¿Cambia eso las señales? Si cambia, el backtest sigue sin
// medir lo que corre, aunque ya coincida el marco de entrada.
import { fetchCandles } from '../engine/scanner.js';
import { decidirSenal } from '../engine/decision.js';

const PARES  = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const UMBRAL = Number(process.env.UMBRAL || 60);
const PASO   = 3;        // cada cuantas velas de 4h se evalua
const VENTANA = 200;

let iguales = 0, distintas = 0, soloTres = 0, soloDos = 0;
const ejemplos = [];

for (const sym of PARES) {
  const c4 = await fetchCandles(sym, '4h', 900);
  const c1 = await fetchCandles(sym, '1h', 900);
  const cd = await fetchCandles(sym, '1d', 400);
  if (!c4?.length || !c1?.length || !cd?.length) continue;

  for (let i = VENTANA; i < c4.length; i += PASO) {
    const t = c4[i].time;
    const v4 = c4.slice(Math.max(0, i - VENTANA), i + 1);
    const vd = cd.filter(v => v.time <= t).slice(-VENTANA);
    const v1 = c1.filter(v => v.time <= t).slice(-VENTANA);
    if (v4.length < 50 || vd.length < 50 || v1.length < 50) continue;

    const dos  = decidirSenal({ velasPorTF: { '4h': v4, '1d': vd },              marcoEntrada: '4h', sym, umbralMin: UMBRAL, scoreMinimo: UMBRAL });
    const tres = decidirSenal({ velasPorTF: { '1h': v1, '4h': v4, '1d': vd },    marcoEntrada: '4h', sym, umbralMin: UMBRAL, scoreMinimo: UMBRAL });

    if (dos.ok === tres.ok) { iguales++; }
    else {
      distintas++;
      if (tres.ok) soloTres++; else soloDos++;
      if (ejemplos.length < 6) ejemplos.push(`${sym} ${new Date(t * 1000).toISOString().slice(0, 10)}: dos=${dos.ok ? dos.direccion : dos.motivo} / tres=${tres.ok ? tres.direccion : tres.motivo}`);
    }
  }
}

const total = iguales + distintas;
console.log('\n═══ ¿El 1h de mas cambia la decision? ═══\n');
console.log('   puntos evaluados:', total);
console.log('   misma decision  :', iguales, `(${(iguales / total * 100).toFixed(1)}%)`);
console.log('   decision DISTINTA:', distintas, `(${(distintas / total * 100).toFixed(1)}%)`);
console.log('     solo con tres marcos emite:', soloTres);
console.log('     solo con dos marcos emite :', soloDos);
if (ejemplos.length) { console.log('\n   ejemplos:'); for (const e of ejemplos) console.log('     ', e); }
console.log('');
