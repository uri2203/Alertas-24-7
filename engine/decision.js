// ── LA DECISION, UNA SOLA VEZ ───────────────────────────────────────
// Antes habia DOS motores de puntuacion distintos:
//   - el escaner en vivo decidia con analyzeMultiTF + structureScore (escala 0-100)
//   - el backtester decidia con scoreSignal (escala ~0-11, umbral 6)
// Es decir: el backtest validaba un sistema que no era el que mandaba las alertas,
// asi que ninguna de sus cifras hablaba del producto real.
//
// Y ninguna de las dos rutas calculaba los niveles en vivo: el `sig` que se enviaba
// no traia sl, t1, t2 ni rr, de modo que la alerta de Telegram imprimia "—" en
// Entrada / Stop / Target / R:R, el diario guardaba stopLoss: undefined y el
// evaluador no tenia contra que medir.
//
// Este modulo es ahora la UNICA decision. No hace red, no lee archivos y no toca
// estado global: con las mismas velas devuelve siempre lo mismo, que es lo que
// permite que el backtest y el vivo sean comparables.
import { analyzeMultiTF, complementaryIndicators, structureScore } from './confluence.js';
import { analyzeStructure, multiTFBlockConfluence } from './structure.js';
import { calcDynamicSL, calcDynamicTP } from './risk.js';
import { detectRegime } from './regime.js';

export const CALIDAD_OPERABLE = ['strong', 'elite'];

// EL umbral del sistema, en un solo sitio. p99 de la distribucion del score medida
// solo en el tramo dentro de muestra; ver estudios/2026-12-14-rehacer-la-condicion.md.
// Con 70 el sistema cruzaba el umbral 7 veces en 6314 barras. Para revertir: 70.
export const UMBRAL_PRODUCCION = 60;

/**
 * @param {object}  p
 * @param {object}  p.velasPorTF    { '1d': [...], '4h': [...] } — al menos dos marcos, >=50 velas
 * @param {string}  p.sym
 * @param {number}  p.umbralMin     confluencia minima exigida (0-100)
 * @param {number=} p.precioEntrada precio a usar como entrada; por defecto el ultimo cierre
 * @returns {{ok:boolean, motivo:string, ...}}
 */
export function decidirSenal({ velasPorTF, sym, umbralMin, precioEntrada = null, scoreMinimo = UMBRAL_PRODUCCION, marcoEntrada = null }) {
  const marcos = Object.keys(velasPorTF || {});
  if (marcos.length < 2) return { ok: false, motivo: 'menos_de_dos_marcos' };

  // El marco de entrada se PIDE, no se adivina. Elegirlo como "la ultima clave
  // del objeto" hizo que produccion entrara en DIARIO (sus marcos son
  // 1h, 4h, 1d) mientras el backtest entraba en 4h: dos sistemas distintos
  // midiendose como si fueran el mismo. Si no se pide, se mantiene el
  // comportamiento viejo para no romper a quien llame sin el parametro.
  const entryTF = (marcoEntrada && velasPorTF[marcoEntrada]) ? marcoEntrada : marcos[marcos.length - 1];
  const entrada = velasPorTF[entryTF];
  if (!entrada || entrada.length < 50) return { ok: false, motivo: 'pocas_velas' };

  const multiTF = analyzeMultiTF(velasPorTF);
  if (!multiTF) return { ok: false, motivo: 'sin_multitf' };

  const base = { multiTF, entryTF, quality: multiTF.quality, score: multiTF.percentage };
  if (multiTF.percentage < umbralMin) {
    return { ok: false, motivo: 'confluencia_baja', ...base };
  }

  const indicators = complementaryIndicators(entrada);
  const est = structureScore(multiTF, indicators, sym, entrada);
  const conEst = { ...base, indicators, quality: est.quality, score: est.score, direccion: est.direction };

  if (est.direction === 'WAIT') return { ok: false, motivo: 'sin_direccion', ...conEst };
  // 70 = calidad 'strong', que es lo que exige la ruta en vivo. Es un parametro para
  // poder MEDIR donde empiezan a aparecer señales, no para aflojarlo a ciegas.
  if (est.score < scoreMinimo) {
    return { ok: false, motivo: 'calidad_insuficiente', ...conEst };
  }

  // Bonus por order block coincidente entre marcos (zona fuerte)
  const blocksByTF = {};
  for (const [tf, velas] of Object.entries(velasPorTF)) {
    const st = analyzeStructure(velas);
    if (st?.blocks) blocksByTF[tf] = st.blocks;
  }
  const obConfluence = multiTFBlockConfluence(blocksByTF);
  let score = est.score;
  const reasons = [...est.reasons];
  if (obConfluence?.isStrong) {
    score = Math.min(100, score + 5);
    reasons.push('ob_confluence_multi_tf');
  }

  // ── NIVELES ───────────────────────────────────────────────────
  // Esto es lo que no existia en vivo. Se calcula con las MISMAS funciones que
  // usa el backtester, para que la operacion simulada y la avisada sean la misma.
  const entry = precioEntrada ?? entrada[entrada.length - 1].close;
  if (!entry) return { ok: false, motivo: 'sin_precio', ...conEst };

  // complementaryIndicators da el ATR en porcentaje; calcDynamicSL lo quiere en
  // unidades de precio.
  const atrAbs = ((indicators?.atrPct || 0) / 100) * entry;
  const regimen = detectRegime(entrada)?.regime ?? null;

  const sl = calcDynamicSL(entry, est.direction, atrAbs, null, regimen);
  if (!sl) return { ok: false, motivo: 'sin_atr_para_stop', ...conEst };

  const { t1, t2 } = calcDynamicTP(entry, sl, est.direction, null, regimen);
  const riesgo = Math.abs(entry - sl);
  const rr = riesgo > 0 ? +(Math.abs(t1 - entry) / riesgo).toFixed(2) : null;

  return {
    ok: true,
    motivo: 'operable',
    sym,
    entryTF,
    direccion: est.direction,
    score,
    quality: est.quality,
    reasons,
    entry,
    sl, t1, t2, rr,
    atrPct: indicators?.atrPct || 0,
    regimen,
    multiTF,
    indicators,
    obConfluence,
  };
}
