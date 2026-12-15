#!/usr/bin/env node
// Estado de la validacion hacia delante, contrastado con el PRE-REGISTRO.
// Uso:  node estudios/validacion-estado.js
//
// No decide nada por su cuenta: aplica el criterio que ya estaba escrito antes
// de ver un solo resultado, en estudios/validacion-hacia-delante.md.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const MINIMO_VEREDICTO = 20;
const PARADA_PCT       = -10;

const lee = (archivo) => {
  const p = join(RAIZ, 'data', archivo);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { console.error(`   ! ${archivo} existe pero no se puede leer: ${e.message}`); return null; }
};

const pct = n => (n >= 0 ? '+' : '') + n.toFixed(2) + '%';

// ── operaciones cerradas, del diario ─────────────────────────────
const diario = lee('trade-journal.json');
const todas  = (diario?.trades || []).filter(t => t.sym && t.sym.endsWith('USDT'));
const falsas = (diario?.trades || []).filter(t => t.sym && !t.sym.endsWith('USDT'));
const cerradas = todas.filter(t => t.exitTime || t.closedAt || t.pnlPct != null);

console.log('\n═══ VALIDACION HACIA DELANTE — ESTADO ═══\n');

if (falsas.length) {
  console.log(`   !! El diario tiene ${falsas.length} operaciones DE PRUEBA (${[...new Set(falsas.map(t => t.sym))].join(', ')}).`);
  console.log('      Eso contamina la validacion. Hay que vaciarlo antes de empezar.\n');
}

if (!cerradas.length) {
  console.log('   Operaciones cerradas: 0');
  console.log(`   Faltan ${MINIMO_VEREDICTO} para poder decir NADA.\n`);
  console.log('   Ritmo medido en el historico: ~1 señal cada 7 dias.');
  console.log(`   Estimacion hasta el veredicto: ~5 meses.\n`);
  const abiertas = (lee('tracker.json') || []).filter(r => !r.evaluated);
  console.log(`   Señales abiertas ahora mismo: ${abiertas.length}`);
  console.log('\n   Mientras el contador este en 0, el sistema NO tiene ventaja demostrada.\n');
  process.exit(0);
}

// ── neto y reparto por par ───────────────────────────────────────
const pnlDe = t => (t.pnlPct != null ? t.pnlPct : (t.pnl != null ? t.pnl * 100 : 0));
const neto  = cerradas.reduce((a, t) => a + pnlDe(t), 0);
const porPar = {};
for (const t of cerradas) porPar[t.sym] = (porPar[t.sym] || 0) + pnlDe(t);
const ranking = Object.entries(porPar).sort((a, b) => b[1] - a[1]);

console.log(`   Operaciones cerradas: ${cerradas.length} de ${MINIMO_VEREDICTO} necesarias`);
console.log(`   Neto acumulado:       ${pct(neto)}`);
console.log(`   Aciertos:             ${(cerradas.filter(t => pnlDe(t) > 0).length / cerradas.length * 100).toFixed(1)}%\n`);
console.log('   Por par:');
for (const [sym, p] of ranking) {
  const parte = neto !== 0 ? ` (${(p / neto * 100).toFixed(0)}% del total)` : '';
  console.log(`     ${sym.padEnd(9)} ${pct(p).padStart(8)}${parte}`);
}

// ── el criterio, tal y como se pre-registro ──────────────────────
const sinElMejor = ranking.slice(1).reduce((a, x) => a + x[1], 0);
const paresGanadores = new Set(cerradas.filter(t => pnlDe(t) > 0).map(t => t.sym)).size;

console.log('\n   Criterio pre-registrado:');
const c1 = neto > 0, c2 = sinElMejor > 0, c3 = paresGanadores >= 4;
console.log(`     1. neto positivo .................. ${c1 ? 'SI' : 'NO'}  (${pct(neto)})`);
console.log(`     2. sigue positivo sin el mejor par  ${c2 ? 'SI' : 'NO'}  (${pct(sinElMejor)})`);
console.log(`     3. 4+ pares con alguna ganadora ... ${c3 ? 'SI' : 'NO'}  (${paresGanadores})`);

console.log('');
if (neto <= PARADA_PCT) {
  console.log(`   >>> PARADA: el neto cayo por debajo de ${PARADA_PCT}%. Revisar antes de seguir.`);
} else if (cerradas.length < MINIMO_VEREDICTO) {
  console.log(`   >>> Faltan ${MINIMO_VEREDICTO - cerradas.length} operaciones. Hasta entonces, NINGUN veredicto.`);
} else if (c1 && c2 && c3) {
  console.log('   >>> Hay INDICIO de ventaja. No es una certeza: es permiso para seguir midiendo.');
} else {
  console.log('   >>> NO hay ventaja demostrada. El sistema no pasa a dinero real.');
}
console.log('');
