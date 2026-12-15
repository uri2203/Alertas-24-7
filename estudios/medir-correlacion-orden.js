#!/usr/bin/env node
// YA ARREGLADO: este guion documenta el fallo que TENIA el filtro del bucle,
// que se elimino. Se conserva como evidencia de por que se quito.
//
// El filtro de correlacion del bucle descartaba por ORDEN DE LLEGADA: el primer par
// del grupo que se procesa se queda, y los siguientes caen salvo que superen por
// 10 puntos. Pero las alertas se eligen DESPUES, ordenando por puntuacion. Asi
// que puede estar tirando al mejor candidato antes de que llegue a la lista.
//
// El grupo grande es [SOL, BNB, ADA, DOGE, XRP] y se procesan en el orden de
// config.symbols: SOL, BNB, XRP, ADA, DOGE. SOL tiene prioridad por posicion.
import { fetchCandles } from '../engine/scanner.js';
import { decidirSenal } from '../engine/decision.js';

const GRUPO  = ['SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT'];  // orden real
const UMBRAL = Number(process.env.UMBRAL || 60);
const VENTANA = 200;

const velas = {};
for (const sym of GRUPO) {
  velas[sym] = { '4h': await fetchCandles(sym, '4h', 900), '1d': await fetchCandles(sym, '1d', 400) };
}

let momentos = 0, conDos = 0, elMejorCae = 0;
const ejemplos = [];
const base = velas[GRUPO[0]]['4h'];

for (let i = VENTANA; i < base.length; i += 3) {
  const t = base[i].time;
  const vivos = [];
  for (const sym of GRUPO) {
    const c4 = velas[sym]['4h'], cd = velas[sym]['1d'];
    if (!c4?.length || !cd?.length) continue;
    const j = c4.findIndex(v => v.time === t);
    if (j < VENTANA) continue;
    const v4 = c4.slice(j - VENTANA, j + 1);
    const vd = cd.filter(v => v.time <= t).slice(-VENTANA);
    if (v4.length < 50 || vd.length < 50) continue;
    const d = decidirSenal({ velasPorTF: { '4h': v4, '1d': vd }, marcoEntrada: '4h', sym, umbralMin: UMBRAL, scoreMinimo: UMBRAL });
    if (d.ok) vivos.push({ sym, score: d.score, dir: d.direccion });
  }
  momentos++;
  // Agrupar por direccion: el filtro solo actua con la MISMA direccion
  for (const dir of ['LONG', 'SHORT']) {
    const mismos = vivos.filter(v => v.dir === dir);
    if (mismos.length < 2) continue;
    conDos++;
    // Lo que hace el filtro: se queda el PRIMERO en orden de proceso...
    const primero = mismos[0];
    const sobreviven = [primero, ...mismos.slice(1).filter(m => m.score - primero.score >= 10)];
    // ...y despues se ordena por puntuacion y se manda el mejor.
    const mandado = sobreviven.sort((a, b) => b.score - a.score)[0];
    const mejorDeVerdad = [...mismos].sort((a, b) => b.score - a.score)[0];
    if (mandado.sym !== mejorDeVerdad.sym) {
      elMejorCae++;
      if (ejemplos.length < 6) ejemplos.push(
        `${new Date(t * 1000).toISOString().slice(0, 10)} ${dir}: manda ${mandado.sym} (${mandado.score}) y tira ${mejorDeVerdad.sym} (${mejorDeVerdad.score})`);
    }
  }
}

console.log('\n═══ ¿El orden de llegada tira al mejor candidato? ═══\n');
console.log('   momentos evaluados:', momentos);
console.log('   momentos con 2+ señales del grupo en la MISMA direccion:', conDos);
console.log('   veces que se manda uno PEOR que el descartado:', elMejorCae,
            conDos ? `(${(elMejorCae / conDos * 100).toFixed(1)}% de esos momentos)` : '');
if (ejemplos.length) { console.log('\n   ejemplos:'); for (const e of ejemplos) console.log('     ', e); }
console.log('');
