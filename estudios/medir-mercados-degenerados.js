#!/usr/bin/env node
// Un mercado plano, uno sin volumen o uno con una vela de rango cero son casos
// REALES en pares poco liquidos o en una parada de mercado. Si alguna division sin
// proteger produce NaN o Infinity, acabaria impreso en la alerta como un nivel.
import { decidirSenal, UMBRAL_PRODUCCION } from '../engine/decision.js';

const base = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const vela = (t, o, h, l, c, v) => ({ time: 1700000000 + t * 3600, open: o, high: h, low: l, close: c, vol: v });

const CASOS = {
  'todo plano (precio identico)':      base(300, i => vela(i, 100, 100, 100, 100, 1000)),
  'rango cero, precio subiendo':       base(300, i => vela(i, 100 + i, 100 + i, 100 + i, 100 + i, 1000)),
  'sin volumen':                       base(300, i => vela(i, 100, 101, 99, 100 + (i % 3), 0)),
  'una vela de rango cero al final':   [...base(299, i => vela(i, 100, 102, 98, 100 + (i % 5), 1000)), vela(299, 100, 100, 100, 100, 1000)],
  'precios minusculos (satoshis)':     base(300, i => vela(i, 1e-8, 1.1e-8, 0.9e-8, 1e-8 * (1 + (i % 4) / 100), 1000)),
};

const malos = [];
const revisa = (ruta, v) => {
  if (typeof v === 'number' && !Number.isFinite(v)) malos.push(`${ruta} = ${v}`);
  else if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, x] of Object.entries(v)) { if (k !== 'multiTF' && k !== 'indicators') revisa(`${ruta}.${k}`, x); }
};

for (const [nombre, velas] of Object.entries(CASOS)) {
  const antes = malos.length;
  let d, err = null;
  try {
    d = decidirSenal({ sym: 'TESTUSDT', velasPorTF: { '1h': velas, '4h': velas, '1d': velas }, umbralMin: UMBRAL_PRODUCCION, marcoEntrada: '4h' });
  } catch (e) { err = e.message; }
  if (err) { console.log(`   ${nombre.padEnd(34)} REVIENTA: ${err}`); continue; }
  revisa('d', d);
  const nuevos = malos.length - antes;
  console.log(`   ${nombre.padEnd(34)} motivo=${String(d?.motivo || 'ok').padEnd(18)} ${nuevos ? 'NaN/Infinity: ' + nuevos : 'limpio'}`);
}

console.log('');
if (malos.length) { console.log('   VALORES NO FINITOS QUE SALEN DE LA DECISION:'); for (const m of malos.slice(0, 10)) console.log('     ', m); }
else console.log('   ningun NaN ni Infinity sale de decidirSenal en estos casos.');
console.log('');
