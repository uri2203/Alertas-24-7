#!/usr/bin/env node
// La prueba anterior no servia: los mercados inventados morian en confluencia_baja
// y nunca llegaban al calculo de niveles. Esta parte de datos REALES, busca un
// momento que SI pasa las puertas, y entonces le mete la degeneracion.
import { fetchCandles, MARCO_ENTRADA } from '../engine/scanner.js';
import { decidirSenal, UMBRAL_PRODUCCION } from '../engine/decision.js';

const PARES = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT'];
const TFS = ['1h','4h','1d'];
const malos = [];
const revisa = (ruta, v) => {
  if (typeof v === 'number' && !Number.isFinite(v)) malos.push(`${ruta} = ${v}`);
  else if (v && typeof v === 'object' && !Array.isArray(v))
    for (const [k, x] of Object.entries(v)) if (k !== 'multiTF' && k !== 'indicators') revisa(`${ruta}.${k}`, x);
};

// 1) buscar un momento que de verdad produce señal
let caso = null;
for (const sym of PARES) {
  const porTF = {}; for (const tf of TFS) porTF[tf] = await fetchCandles(sym, tf, 400);
  if (TFS.some(tf => !porTF[tf]?.length)) continue;
  for (let i = 250; i < porTF['4h'].length && !caso; i++) {
    const corte = porTF['4h'][i].time; const v = {};
    for (const tf of TFS) v[tf] = porTF[tf].filter(c => c.time <= corte);
    if (v['4h'].length < 60) continue;
    const d = decidirSenal({ sym, velasPorTF: v, umbralMin: UMBRAL_PRODUCCION, marcoEntrada: MARCO_ENTRADA });
    if (d?.ok) caso = { sym, v, d };
  }
  if (caso) break;
}
if (!caso) { console.log('\n   no encontre ningun momento con señal; sin base no puedo probar nada.\n'); process.exit(0); }

console.log(`\n   base real con señal: ${caso.sym}  ${caso.d.signal}  score ${caso.d.score}`);
console.log(`     entrada ${caso.d.entry} | stop ${caso.d.sl} | t1 ${caso.d.t1} | R:R ${caso.d.rr}`);
revisa('base', caso.d);
console.log(`     la base ya trae valores no finitos: ${malos.length ? 'SI -> ' + malos.join(', ') : 'no'}`);

// 2) degenerar la ULTIMA vela sobre esa misma base
const variantes = {
  'ultima vela de rango cero': c => { const u = { ...c[c.length-1] }; u.high = u.low = u.open = u.close; return [...c.slice(0,-1), u]; },
  'ultima vela sin volumen':   c => { const u = { ...c[c.length-1] }; u.vol = 0; return [...c.slice(0,-1), u]; },
  'ultimas 30 planas (ATR~0)': c => [...c.slice(0,-30), ...c.slice(-30).map(x => ({ ...x, high: x.close, low: x.close, open: x.close }))],
};

for (const [nombre, f] of Object.entries(variantes)) {
  const antes = malos.length;
  const v = { ...caso.v, [MARCO_ENTRADA]: f(caso.v[MARCO_ENTRADA]) };
  let d, err = null;
  try { d = decidirSenal({ sym: caso.sym, velasPorTF: v, umbralMin: UMBRAL_PRODUCCION, marcoEntrada: MARCO_ENTRADA }); }
  catch (e) { err = e.message; }
  if (err) { console.log(`   ${nombre.padEnd(28)} REVIENTA: ${err}`); continue; }
  revisa(nombre, d);
  const n = malos.length - antes;
  console.log(`   ${nombre.padEnd(28)} ${d?.ok ? 'señal' : 'motivo=' + d?.motivo} | stop=${d?.sl ?? '-'} t1=${d?.t1 ?? '-'} rr=${d?.rr ?? '-'} ${n ? '<- ' + n + ' NO FINITOS' : ''}`);
}
console.log(malos.length ? '\n   NO FINITOS: ' + malos.slice(0,8).join(' | ') + '\n' : '\n   nada no finito llega a la salida.\n');
