// Informe de la validacion hacia delante: lee las operaciones de papel y dice si
// ya se puede concluir algo. Se niega a dar veredicto por debajo del minimo de
// muestra, en vez de dar una cifra que parezca una conclusion.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MIN_OPS = Number(process.env.MIN_OPS || 30);
// Lo que el backtest prometio fuera de muestra con umbral 60.
const ESPERADO_POR_OP = 1.604;

const archivo = join(process.cwd(), 'data', 'sim-trades.json');
if (!existsSync(archivo)) {
  console.log('Todavia no hay operaciones de papel: falta data/sim-trades.json.');
  console.log('Se crea solo en cuanto el escaner emita su primera señal.');
  process.exit(0);
}

const trades = JSON.parse(readFileSync(archivo, 'utf8'));
const cerradas = trades.filter(t => t.status === 'CLOSED');
const abiertas = trades.filter(t => t.status === 'OPEN');

const pct = t => (typeof t.pnlPct === 'number' ? t.pnlPct : 0);
const suma = a => a.reduce((x, t) => x + pct(t), 0);

console.log('═══ VALIDACION HACIA DELANTE (papel) ═══\n');
console.log(`   Operaciones cerradas: ${cerradas.length}`);
console.log(`   Abiertas ahora mismo: ${abiertas.length}`);

if (!cerradas.length) {
  console.log('\n   Sin operaciones cerradas todavia. Nada que medir.');
  process.exit(0);
}

const fechas = cerradas.map(t => new Date(t.entryTime).getTime()).sort((a, b) => a - b);
const dias = (fechas[fechas.length - 1] - fechas[0]) / 86400000;
console.log(`   Periodo cubierto: ${dias.toFixed(1)} dias (${new Date(fechas[0]).toISOString().slice(0, 10)} -> ${new Date(fechas[fechas.length - 1]).toISOString().slice(0, 10)})`);

// Huecos: si el escaner estuvo caido, hay que decirlo, no disimularlo.
let mayorHueco = 0;
for (let i = 1; i < fechas.length; i++) mayorHueco = Math.max(mayorHueco, fechas[i] - fechas[i - 1]);
if (mayorHueco > 3 * 86400000) {
  console.log(`   \u26a0\ufe0f  Hueco mayor entre señales: ${(mayorHueco / 86400000).toFixed(1)} dias (¿estuvo caido el escaner?)`);
}

const ganadas = cerradas.filter(t => t.result === 'WIN');
const perdidas = cerradas.filter(t => t.result === 'LOSS');
const netoTotal = suma(cerradas);
const costos = cerradas.reduce((a, t) => a + (t.costos || 0), 0);
const brutoTotal = cerradas.reduce((a, t) => a + (t.pnlBruto || 0), 0);

console.log(`\n   Aciertos: ${ganadas.length}/${cerradas.length} (${(ganadas.length / cerradas.length * 100).toFixed(1)}%)`);
console.log(`   Neto acumulado: ${netoTotal.toFixed(2)}% | por operacion: ${(netoTotal / cerradas.length).toFixed(3)}%`);
console.log(`   Comisiones pagadas: $${costos.toFixed(2)} | P&L bruto: $${brutoTotal.toFixed(2)} | neto: $${(brutoTotal - costos).toFixed(2)}`);

const porMotivo = {};
for (const t of cerradas) porMotivo[t.exitReason] = (porMotivo[t.exitReason] || 0) + 1;
console.log(`   Salidas: ${Object.entries(porMotivo).map(([k, v]) => `${k}=${v}`).join(', ')}`);

const largos = cerradas.filter(t => t.direction === 'LONG').length;
console.log(`   Direccion: ${largos} LONG / ${cerradas.length - largos} SHORT`);

// Por par, y la prueba de concentracion que tumbo los resultados anteriores.
const pares = {};
for (const t of cerradas) {
  pares[t.sym] = pares[t.sym] || { ops: 0, neto: 0 };
  pares[t.sym].ops++;
  pares[t.sym].neto += pct(t);
}
const orden = Object.entries(pares).sort((a, b) => b[1].neto - a[1].neto);
console.log('\n   Por par:');
for (const [sym, v] of orden) console.log(`      ${sym.padEnd(9)} ${String(v.ops).padStart(3)} ops  ${v.neto.toFixed(2).padStart(8)}%`);

const sinMejor = orden.slice(1).reduce((a, [, v]) => a + v.neto, 0);
const sinDos   = orden.slice(2).reduce((a, [, v]) => a + v.neto, 0);
console.log(`\n   Prueba de concentracion:`);
console.log(`      total ................ ${netoTotal.toFixed(2)}%`);
console.log(`      sin el mejor par ..... ${sinMejor.toFixed(2)}%`);
console.log(`      sin los dos mejores .. ${sinDos.toFixed(2)}%`);
console.log(`      pares en positivo .... ${orden.filter(([, v]) => v.neto > 0).length} de ${orden.length}`);

console.log('\n═══ VEREDICTO ═══');
if (cerradas.length < MIN_OPS) {
  console.log(`   TODAVIA NO SE PUEDE CONCLUIR NADA: ${cerradas.length} operaciones de las ${MIN_OPS} minimas.`);
  console.log(`   Faltan ${MIN_OPS - cerradas.length}. Con este tamaño, una sola operacion mueve el total varios puntos.`);
} else {
  const porOp = netoTotal / cerradas.length;
  console.log(`   ${cerradas.length} operaciones, ${porOp.toFixed(3)}% por operacion (el backtest prometia ${ESPERADO_POR_OP}%).`);
  if (porOp <= 0) {
    console.log('   El papel NO confirma la ventaja: en vivo no gana. Era el regimen.');
  } else if (porOp < ESPERADO_POR_OP / 2) {
    console.log('   El papel confirma MENOS DE LA MITAD de lo prometido: el backtest estaba inflado.');
  } else if (sinMejor <= 0) {
    console.log('   Cuidado: el resultado desaparece al quitar un solo par. No es una ventaja, es un par.');
  } else {
    console.log('   El papel sostiene lo que decia el backtest. Es la primera señal seria de que hay ventaja.');
  }
}
console.log('');
