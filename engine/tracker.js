// ═══════════════════════════════════════════════════════════════
//  engine/tracker.js  —  Trading Dashboard PRO v7.2
//  Registra cada señal enviada y evalúa resultados a 1h, 4h, 24h
//  Almacenamiento: archivo JSON local (sin dependencias externas)
// ═══════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { liveLearn } from './agent.js';
import { closeTrade } from './journal.js';
import { nivelTrailing } from './risk.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// TRACKER_DATA_DIR permite apuntar a otra carpeta, igual que SIM_DATA_DIR en la
// cuenta de papel: sin eso, una prueba de evaluatePending escribiria sobre el
// tracker de verdad.
const DATA_DIR  = process.env.TRACKER_DATA_DIR || join(__dirname, '..', 'data');
const DATA_FILE = join(DATA_DIR, 'tracker.json');

// Asegurar que existe el directorio data/
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

// ── LEER/ESCRIBIR LOCAL ──────────────────────────────────────────
function readSignals() {
  try {
    if (!existsSync(DATA_FILE)) return [];
    const raw = readFileSync(DATA_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    console.error(`[TRACKER] Error leyendo ${DATA_FILE}: ${e.message}`);
    return [];
  }
}

function writeSignals(signals) {
  try {
    writeFileSync(DATA_FILE, JSON.stringify(signals), 'utf8');
  } catch (e) {
    console.error(`[TRACKER] Error escribiendo ${DATA_FILE}: ${e.message}`);
  }
}

// ── REGISTRAR SEÑAL ENVIADA ───────────────────────────────────────
export async function trackSignal(sym, tf, sig, isDivergence = false, extra = {}) {
  const signals = readSignals();
  const record  = {
    id:           `${sym}-${tf}-${Date.now()}`,
    sym, tf,
    signal:       sig.signal,
    dir:          sig.dir,
    score:        sig.score,
    max:          sig.max,
    entryPrice:   sig.price,
    entry:        sig.entry,
    sl:           sig.sl,
    t1:           sig.t1,
    t2:           sig.t2,
    atr:          sig.atr || null,
    isDivergence,
    divValid:     sig.divValid || false,
    rules:        sig.rules,
    sentAt:       new Date().toISOString(),
    result1h:     null,
    result4h:     null,
    result24h:    null,
    price1h:      null,
    price4h:      null,
    price24h:     null,
    evaluated:    false,
    journalId:    extra.journalId || null,
    newsScore:    extra.newsScore || 0,
    candles:      extra.candles ? extra.candles.slice(-250) : null,  // liveLearn pide >=200; 500 inflaba el archivo
  };

  signals.unshift(record);
  if (signals.length > 500) signals.splice(500);
  writeSignals(signals);
  console.log(`[TRACKER] ✍️  Señal registrada: ${sig.signal} ${sym} ${tf} @ ${sig.price}`);
}

// ── EVALUAR RESULTADOS PENDIENTES ─────────────────────────────────
// ANTES: una señal era WIN si el precio estaba un centavo arriba de la entrada
// al corte de 1h/4h/24h, ignorando por completo el stop y el objetivo. Si el stop
// saltaba a las 3 horas y el precio luego se recuperaba, contaba WIN. Ese numero
// alimentaba el umbral adaptativo y la recompensa del agente, asi que el sistema
// aprendia de una etiqueta que no era dinero.
// AHORA: se recorre el camino real desde la entrada (velas de 5m) y se cierra en
// el stop o en el objetivo, lo que ocurra primero. Si ambos caen en la misma vela
// se asume el stop (criterio conservador, el mismo del backtester).
// 48 h, no 24. MEDIDO: con 24 h NINGUNA operacion llegaba al objetivo, y la
// mediana de resolucion real es de 40 HORAS (solo 9 de 28 se resuelven dentro de
// 24 h). El sistema calculaba objetivos a ~40 h y cerraba a las 24, cortando la
// mayoria de las operaciones a mitad de vuelo. El motivo del cambio es
// ESTRUCTURAL -el horizonte tiene que cuadrar con los objetivos que el propio
// sistema pone-, no que midiera mejor: con 29 operaciones eso seria ajustar al
// ruido.
const HORIZONTE_MS = 48 * 60 * 60 * 1000;

// Las velas del camino SE DERIVAN del horizonte. Antes eran 300 fijas (25 h) con
// un comentario que decia justo eso; al alargar a 48 h habrian dejado ciego al
// sistema en el tramo nuevo: un stop tocado en la hora 40 no se habria visto.
const VELAS_CAMINO = Math.ceil(HORIZONTE_MS / (5 * 60 * 1000)) + 24;   // +2 h de margen

// Un stop movil que no se avisa no existe: el usuario opera a mano. Solo se
// avisa cuando el nivel mejora al menos esto respecto a lo ya avisado, para no
// mandarle un mensaje por cada centimo.
const MARGEN_AVISO = 0.003;   // 0,3%
export const MS_POR_TF_TRACKER = {
  '15m': 15 * 60 * 1000, '30m': 30 * 60 * 1000, '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000, '1d': 24 * 60 * 60 * 1000,
};

// Devuelve el aviso que habria que mandar, o null. Pura: no toca el registro.
export function avisoDeTrailing(rec, velas) {
  const entrada = rec.entry ?? rec.entryPrice;
  if (!(rec.atr > 0) || !(entrada > 0) || !velas?.length) return null;

  const esLargo = rec.signal === 'LONG';
  const ritmo   = MS_POR_TF_TRACKER[rec.tf] || 4 * 60 * 60 * 1000;
  let sl = rec.sl, ultimo = 0;
  for (const c of velas) {
    if ((c.time * 1000 - ultimo) < ritmo) continue;
    const nuevo = nivelTrailing({ entrada, precioActual: c.close, signal: rec.signal, atr: rec.atr, stopActual: sl });
    if (nuevo !== sl) { sl = nuevo; ultimo = c.time * 1000; }
  }
  if (sl === rec.sl) return null;                       // nunca llego a activarse

  const yaAvisado = rec.stopAvisado ?? rec.sl;
  const mejora = esLargo ? (sl - yaAvisado) / yaAvisado : (yaAvisado - sl) / yaAvisado;
  if (!(mejora >= MARGEN_AVISO)) return null;           // no ha mejorado lo bastante

  const aseguradoPct = (esLargo ? (sl - entrada) / entrada : (entrada - sl) / entrada) * 100;
  return { sym: rec.sym, signal: rec.signal, nivel: sl, anterior: yaAvisado, entrada, aseguradoPct: +aseguradoPct.toFixed(2) };
}

// opciones.trailing: mover el stop a favor segun avanza el precio. Se actualiza
// SOLO al cierre de cada vela y rige desde la siguiente, que es el ritmo al que
// una persona puede reaccionar de verdad.
// trailingCadaMs: cada cuanto se permite MOVER el stop. El camino se recorre con
// velas de 5m, pero mover la orden cada 5 minutos no lo hace ningun humano: quien
// llama pasa aqui la duracion de su marco de entrada (4h -> cada 4h). 0 = en cada
// vela, que es lo que puede hacer un backtest que itera sobre el propio marco.
export function recorrerCamino(rec, velas, { trailing = false, trailingCadaMs = 0 } = {}) {
  const esLargo = rec.signal === 'LONG';
  const slInicial = rec.sl, t1 = rec.t1;
  if (!slInicial && !t1) return null;        // registro viejo sin niveles

  let sl = slInicial;
  let ultimoAjuste = 0;
  const entrada = rec.entry ?? rec.entryPrice;
  const mueve = trailing && rec.atr > 0 && entrada > 0;

  for (const c of velas) {
    // Se evalua el stop VIGENTE: el que dejo la vela anterior, no esta.
    const tocaSL = sl && (esLargo ? c.low  <= sl : c.high >= sl);
    const tocaTP = t1 && (esLargo ? c.high >= t1 : c.low  <= t1);
    if (tocaSL) return { precio: sl, motivo: sl === slInicial ? 'SL' : 'TRAILING', time: c.time };
    if (tocaTP) return { precio: t1, motivo: 'TP1', time: c.time };

    if (mueve && (c.time * 1000 - ultimoAjuste) >= trailingCadaMs) {
      const nuevo = nivelTrailing({ entrada, precioActual: c.close, signal: rec.signal, atr: rec.atr, stopActual: sl });
      if (nuevo !== sl) { sl = nuevo; ultimoAjuste = c.time * 1000; }
    }
  }
  return null;                               // sigue abierta
}

export async function evaluatePending(fetchCandlesFn) {
  const signals = readSignals();
  if (!signals.length) return;

  let   modified = false;
  const avisos   = [];
  const now      = Date.now();

  for (const rec of signals) {
    if (rec.evaluated) continue;
    const inicio  = new Date(rec.sentAt).getTime();
    const elapsed = now - inicio;

    // Camino desde la entrada, cubriendo el horizonte entero.
    let velas = [];
    try {
      const todas = await fetchCandlesFn(rec.sym, '5m', VELAS_CAMINO);
      velas = (todas || []).filter(c => c.time * 1000 >= inicio);
    } catch (_) { continue; }
    if (!velas.length) continue;

    let salida = recorrerCamino(rec, velas);
    let metodo = salida ? 'niveles' : null;

    // Ni stop ni objetivo en 24 h: se cierra a mercado y se dice que fue por tiempo.
    if (!salida && elapsed >= HORIZONTE_MS) {
      const ultima = velas[velas.length - 1];
      salida = { precio: ultima.close, motivo: 'TIEMPO', time: ultima.time };
      metodo = rec.sl || rec.t1 ? 'tiempo' : 'sin_niveles';
    }
    if (!salida) {
      // Sigue abierta. Lo unico que puede hacer falta es decirle que suba el stop.
      const aviso = avisoDeTrailing(rec, velas);
      if (aviso) {
        rec.stopAvisado = aviso.nivel;
        modified = true;
        avisos.push(aviso);
      }
      continue;
    }

    const ref = rec.entryPrice || rec.entry;
    if (!ref) continue;
    const pnl = (salida.precio - ref) / ref * (rec.signal === 'LONG' ? 1 : -1);
    const resultado = pnl > 0 ? 'WIN' : 'LOSS';
    const horas = (salida.time * 1000 - inicio) / 3600000;

    rec.exitPrice  = salida.precio;
    rec.exitReason = salida.motivo;
    // La hora del nivel tocado, no la de este ciclo: el escaner puede tardar
    // horas en mirar, y el diario debe coincidir con las velas.
    rec.exitTime   = salida.time;
    rec.pnlPct     = +(pnl * 100).toFixed(3);
    rec.metodo     = metodo;
    rec.horasHastaSalida = +horas.toFixed(2);

    // Marcas por horizonte: solo se rellenan si la salida real cae dentro.
    if (horas <= 1) { rec.price1h = salida.precio; rec.result1h = resultado; }
    if (horas <= 4) { rec.price4h = salida.precio; rec.result4h = resultado; }
    rec.price24h  = salida.precio;
    rec.result24h = resultado;

    // UNA sola evaluacion por operacion: antes se llamaba a closeTrade() y a
    // liveLearn() tres veces (1h, 4h y 24h) sobre el mismo registro, sobrescribiendo
    // el resultado y entrenando la Q-table tres veces con recompensas distintas.
    rec.evaluated = true;
    cerrarUnaVez(rec, pnl, resultado);

    // Las velas solo hacian falta hasta este momento: liberarlas evita que
    // tracker.json crezca a decenas de MB releidos en cada ciclo.
    delete rec.candles;

    modified = true;
    console.log(`[TRACKER] ${rec.sym} ${rec.signal} → ${resultado} por ${salida.motivo} (${rec.pnlPct}% en ${rec.horasHastaSalida}h)`);
  }

  if (modified) {
    writeSignals(signals);
    console.log(`[TRACKER] 📊 Resultados actualizados.`);
  }
  return avisos;   // quien llama decide si los manda por Telegram
}

// ── CIERRE UNICO: APRENDIZAJE + DIARIO ──────────────────────────
function cerrarUnaVez(rec, pnl, resultado) {
  try {
    liveLearn({
      candles:    rec.candles || [],
      direction:  rec.signal,
      entryPrice: rec.entryPrice,
      exitPrice:  rec.exitPrice,
      result:     resultado,
      newsScore:  rec.newsScore || 0,
    });
  } catch (e) {
    console.error(`[APRENDIZAJE] no se pudo aprender de ${rec.sym}: ${e.message}`);
  }

  try {
    if (rec.journalId) {
      closeTrade(rec.journalId, {
        exitPrice:  rec.exitPrice,
        exitTime:   rec.exitTime ? new Date(rec.exitTime * 1000).toISOString() : new Date().toISOString(),
        exitReason: rec.exitReason,
      });
    }
  } catch (e) {
    console.error(`[DIARIO] no se pudo cerrar ${rec.sym}: ${e.message}`);
  }
}

// ── ESTADÍSTICAS ──────────────────────────────────────────────────
export function getStats() {
  const signals = readSignals();
  if (!signals.length) return { ok: true, total: 0, signals: [] };

  const calc = (arr, field) => {
    const valid = arr.filter(s => s[field] !== null);
    if (!valid.length) return null;
    const wins = valid.filter(s => s[field] === 'WIN').length;
    const losses = valid.length - wins;
    return {
      wins, losses, total: valid.length,
      pct: Math.round(wins / valid.length * 100),
      profitFactor: losses > 0 ? +(wins / losses).toFixed(2) : wins > 0 ? Infinity : 0,
    };
  };

  const byPair = {}, byTF = {}, byScore = {};
  const byDir  = { LONG: { wins1h: 0, total1h: 0, wins4h: 0, total4h: 0 }, SHORT: { wins1h: 0, total1h: 0, wins4h: 0, total4h: 0 } };
  const bySession = {};

  for (const s of signals) {
    if (!byPair[s.sym]) byPair[s.sym] = [];
    byPair[s.sym].push(s);
    if (!byTF[s.tf]) byTF[s.tf] = [];
    byTF[s.tf].push(s);

    // Por rango de score
    const scoreBucket = s.score >= 85 ? '85-100' : s.score >= 75 ? '75-85' : s.score >= 70 ? '70-75' : '<70';
    if (!byScore[scoreBucket]) byScore[scoreBucket] = [];
    byScore[scoreBucket].push(s);

    // Por sesión
    const hour = new Date(s.sentAt).toLocaleString('en-US', { timeZone: 'America/Mexico_City', hour: 'numeric', hour12: false });
    const h = parseInt(hour);
    let sess = 'Madrugada';
    if (h >= 8 && h < 12)  sess = 'Mañana';
    if (h >= 12 && h < 14) sess = 'Mediodía';
    if (h >= 14 && h < 18) sess = 'Tarde';
    if (h >= 18 && h < 20) sess = 'Atardecer';
    if (h >= 20 && h < 24) sess = 'Noche';
    if (!bySession[sess]) bySession[sess] = [];
    bySession[sess].push(s);

    if (s.result1h && byDir[s.signal]) {
      byDir[s.signal].total1h++;
      if (s.result1h === 'WIN') byDir[s.signal].wins1h++;
    }
    if (s.result4h && byDir[s.signal]) {
      byDir[s.signal].total4h++;
      if (s.result4h === 'WIN') byDir[s.signal].wins4h++;
    }
  }

  const condFails = {};
  for (const s of signals)
    if (s.rules)
      for (const [k, v] of Object.entries(s.rules))
        if (typeof v === 'boolean' && !v)
          condFails[k] = (condFails[k] || 0) + 1;

  const topFail = Object.entries(condFails).sort((a, b) => b[1] - a[1])[0];

  // Calcular métricas avanzadas
  const evaluated = signals.filter(s => s.evaluated);
  const totalWins = evaluated.filter(s => s.result24h === 'WIN').length;
  const totalLosses = evaluated.filter(s => s.result24h === 'LOSS').length;
  const winRate = evaluated.length > 0 ? Math.round(totalWins / evaluated.length * 100) : 0;

  return {
    ok: true,
    total:   signals.length,
    pending: signals.filter(s => !s.evaluated).length,
    evaluated: evaluated.length,
    metrics: {
      winRate24h: winRate,
      profitFactor: totalLosses > 0 ? +(totalWins / totalLosses).toFixed(2) : totalWins > 0 ? Infinity : 0,
      totalWins,
      totalLosses,
    },
    overall: {
      h1:  calc(signals, 'result1h'),
      h4:  calc(signals, 'result4h'),
      h24: calc(signals, 'result24h'),
    },
    byPair: Object.entries(byPair).map(([sym, arr]) => ({
      sym, total: arr.length, h1: calc(arr, 'result1h'), h4: calc(arr, 'result4h'),
    })).sort((a, b) => b.total - a.total).slice(0, 10),
    byTF: Object.entries(byTF).map(([tf, arr]) => ({
      tf, total: arr.length, h1: calc(arr, 'result1h'), h4: calc(arr, 'result4h'),
    })).sort((a, b) => b.total - a.total),
    byScore: Object.entries(byScore).map(([range, arr]) => ({
      range, total: arr.length, h1: calc(arr, 'result1h'), h4: calc(arr, 'result4h'),
    })).sort((a, b) => b.total - a.total),
    bySession: Object.entries(bySession).map(([name, arr]) => ({
      name, total: arr.length, h1: calc(arr, 'result1h'), h4: calc(arr, 'result4h'),
    })),
    byDir: {
      LONG:  {
        total: byDir.LONG.total1h,  pct1h: byDir.LONG.total1h  ? Math.round(byDir.LONG.wins1h  / byDir.LONG.total1h  * 100) : null,
        total4h: byDir.LONG.total4h, pct4h: byDir.LONG.total4h ? Math.round(byDir.LONG.wins4h / byDir.LONG.total4h * 100) : null,
      },
      SHORT: {
        total: byDir.SHORT.total1h, pct1h: byDir.SHORT.total1h ? Math.round(byDir.SHORT.wins1h / byDir.SHORT.total1h * 100) : null,
        total4h: byDir.SHORT.total4h, pct4h: byDir.SHORT.total4h ? Math.round(byDir.SHORT.wins4h / byDir.SHORT.total4h * 100) : null,
      },
    },
    topFailingCondition: topFail ? { name: topFail[0], count: topFail[1] } : null,
    signals: signals.slice(0, 50),
  };
}
