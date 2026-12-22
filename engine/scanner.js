// ═══════════════════════════════════════════════════════════════
//  engine/scanner.js  —  Trading Dashboard PRO v8.0
//  Motor de Escaneo Autónomo 24/7 — Structure-Based Trading
// ═══════════════════════════════════════════════════════════════
import { detectNews, newsSLTPAdjustment } from './news.js';
import { scoreSignal, TF_CONFIG, TF_PARENT } from './signals.js';
import { etiquetar } from './etiquetas.js';
import { sendTelegram, buildAlertMessage }    from './telegram.js';
import { trackSignal, evaluatePending }       from './tracker.js';
import { buildTrailingMessage }               from './telegram.js';
import { detectRegime, regimeScoreAdjustment } from './regime.js';
import { extractFeatures, LogisticClassifier } from './ml.js';
import { calcPositionSize, kellyFraction } from './risk.js';
import { geneticOptimize } from './optimizer.js';
import { agentPredict, trainFromHistory, trainOnWinners, trainOnNews, getAgentStats, exportQTable, importQTable, liveLearn, getAgentLiveStatus } from './agent.js';
import { decidirSenal, UMBRAL_PRODUCCION } from './decision.js';
import { checkSpread, checkTimeFilter, checkInvalidation, getDynamicMinScore } from './structure.js';
import { analyzeCorrelation } from './correlation.js';
import { canOpenPosition, managePosition, getPositionStats } from './position.js';
import { checkPortfolioRisk, registerPosition, registerPositionClose, checkEmergencyStop, getPortfolioSummary, resetDaily } from './portfolio.js';
import { logTrade, closeTrade, getJournalStats, getRecentTrades } from './journal.js';
import { openSimTrade, closeSimTrade, evaluateSimTrades, getSimStatus, resetSimAccount } from './sim-trading.js';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

export const STATE = {
  signals:      {},
  prices:       {},
  lastScan:     null,
  daemonActive: false,
  isScanning:   false,
  paused:       false,
  scanCount:    0,
  errors:       [],
  session:      null,
  ml:           { trained: false, confidence: 0, filtered: 0, total: 0, correct: 0 },
  regime:       { trending: 0, ranging: 0, volatile: 0, blocked: 0 },
  optimizer:    { optimized: 0, lastRun: null },
  agent:        { trained: false, decisions: 0, skipped: 0, traded: 0 },
  // 'none' faltaba: structureScore la devuelve cuando el score baja de 40, y el
  // contador usa `in`, asi que esas decisiones no se sumaban en ningun sitio y
  // desaparecian sin dejar rastro. Medido: 1 de 525 (0,19%), o sea poco, pero
  // ninguna etiqueta debe perderse en silencio. La prueba lo vigila.
  structure:    { elite: 0, strong: 0, moderate: 0, weak: 0, none: 0, filtered: 0 },
  optimizedParams: {},
  telegram:     { enviados: 0, fallidos: 0, ultimoError: null, ultimoFallo: null },
};

const alertCooldown  = {};
const lastDirSent    = {};
const mayorCache     = {};
const COOLDOWN_FILE  = join(DATA_DIR, 'cooldown.json');

// El cooldown vivia solo en memoria: cualquier reinicio (deploy, caida, sleep del plan free)
// lo borraba y la misma senal se re-alertaba de inmediato. Ahora sobrevive al reinicio.
function cargarCooldown() {
  try {
    if (!existsSync(COOLDOWN_FILE)) return;
    const d = JSON.parse(readFileSync(COOLDOWN_FILE, 'utf8'));
    Object.assign(alertCooldown, d.alertCooldown || {});
    Object.assign(lastDirSent,   d.lastDirSent   || {});
    console.log(`[COOLDOWN] Restaurado: ${Object.keys(alertCooldown).length} cooldowns, ${Object.keys(lastDirSent).length} direcciones`);
  } catch (e) { console.error('[COOLDOWN] No se pudo restaurar:', e.message); }
}

function guardarCooldown() {
  try {
    writeFileSync(COOLDOWN_FILE, JSON.stringify({ alertCooldown, lastDirSent }), 'utf8');
  } catch (e) { console.error('[COOLDOWN] No se pudo guardar:', e.message); }
}
const MAYOR_CACHE_MS = 3 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10 * 1000;  // sin timeout, una conexion medio abierta cuelga el ciclo para siempre
export const CICLO_MS = 15 * 60 * 1000;
const PISO_SCORE  = 55;   // p98 del mismo tramo: deja un escalon de holgura al umbral adaptativo  // piso y techo del umbral adaptativo (antes el piso 80 lo invertia)
const TECHO_SCORE = 95;
const ANTI_CONTRA_MS = 2 * 60 * 60 * 1000; // 2 horas (bajado de 4h)
const OPT_RETRAIN_MS = 6 * 60 * 60 * 1000;

// El optimizador genetico esta APAGADO, y no por capricho:
//   - Su resultado NO LO LEE NADIE. getOptimizedWeights() esta definida en este
//     mismo archivo y tiene CERO llamadas en todo el repo. Los pesos se calculan,
//     se guardan en opt-all.json, se recargan al arrancar... y ahi se quedan.
//   - Y aunque se leyeran, optimizan para OTRA cosa: calcFitness cierra las
//     operaciones a las 48 VELAS (8 dias en 4h) y el sistema cierra a las 48
//     HORAS (12 velas). Estaria afinando parametros para un sistema que aguanta
//     cuatro veces mas.
//   - Cuesta: cada 6 h, 4 pares x 2 marcos, 1000 velas por tanda y un genetico de
//     popSize 15 x 10 generaciones; unas 840.000 evaluaciones de vela por ronda.
// Apagarlo NO cambia ni una señal, precisamente porque nadie usaba su salida.
// Con OPTIMIZADOR=1 vuelve a correr, pero antes de eso habria que cablear los
// pesos Y alinear el horizonte de calcFitness.
const OPTIMIZADOR_ACTIVO = process.env.OPTIMIZADOR === '1';

// ═══ CONFIGURACIÓN DE CALIDAD ══════════════════════════════════
const MIN_QUALITY = 'strong';  // 'elite' (85+) o 'strong' (70+)
// 60 = p99 de la distribucion del score MEDIDA SOLO en el tramo dentro de muestra
// (ver estudios/2026-12-14-rehacer-la-condicion.md). Con 70 el sistema cruzaba el
// umbral 7 veces en 6314 barras: no avisaba casi nunca. Con 60 produce del orden de
// 7-8 operaciones por par en 8 meses, que ya es medible, y es el unico umbral
// probado que aguanta quitarle el mejor par (+28,22%) y el segundo (+13,74%).
// Para volver atras: poner 70 aqui. Nada mas depende de este valor.
const MIN_SCORE_STRUCTURE = UMBRAL_PRODUCCION;   // la fuente de verdad esta en decision.js
const BEST_OF_CYCLE = false;   // Enviar hasta 3 señales por escaneo

// ── ML CLASSIFIER GLOBAL ─────────────────────────────────────────
let mlClassifier = new LogisticClassifier();
let mlTrainData  = [];

// ── CARGAR PARAMETROS OPTIMIZADOS ────────────────────────────────
function loadOptimizedParams() {
  try {
    const optAllPath = join(DATA_DIR, 'opt-all.json');
    if (existsSync(optAllPath)) {
      const data = JSON.parse(readFileSync(optAllPath, 'utf8'));
      if (data.results) {
        for (const [sym, val] of Object.entries(data.results)) {
          for (const [tf, gene] of Object.entries(val)) {
            STATE.optimizedParams[`${sym}-${tf}`] = gene;
          }
        }
        console.log(`[OPT] Cargados ${Object.keys(STATE.optimizedParams).length} conjuntos de parametros optimizados`);
      }
    }
  } catch (e) {
    console.error(`[OPT] no se pudieron cargar los parametros optimizados: ${e.message}`);
  }
}

function getOptimizedWeights(sym, tf) {
  const key = `${sym}-${tf}`;
  const gene = STATE.optimizedParams[key];
  if (!gene) return null;
  // Convertir gene del optimizador a weights del scorer
  return {
    ema: gene.wEma || 1.0,
    fld: gene.wFld || 2.0,
    macd: gene.wMacd || 2.0,
    adx: gene.wAdx || 1.5,
    rsiVol: gene.wRsiVol || 1.5,
    obv: gene.wObv || 1.0,
    elliott: gene.wElliott || 1.0,
    fib: gene.wFib || 1.0,
    pivot: gene.wPivot || 1.0,
    tfMayor: gene.wTfMayor || 1.0,
    rr: gene.wRR || 1.0,
    regime: 1.0,
    mlConf: 1.0,
  };
}

// ── CORRELACION ──────────────────────────────────────────────────
// ── UMBRAL ADAPTATIVO ────────────────────────────────────────────
// Ganando debe pedir MENOS calidad; perdiendo, MAS. El piso estaba en 80 con un
// MIN_SCORE de 70, asi que daba 80 ganando y 75 perdiendo: invertido. Aqui ya no
// puede invertirse sin que lo cace la prueba de fiabilidad.
export function umbralAdaptativo(winRate, totalTrades) {
  if (!(totalTrades >= 10)) return MIN_SCORE_STRUCTURE;        // muestra insuficiente: no se adapta
  if (winRate >= 70) return Math.max(PISO_SCORE,  MIN_SCORE_STRUCTURE - 5);
  if (winRate <  50) return Math.min(TECHO_SCORE, MIN_SCORE_STRUCTURE + 5);
  return MIN_SCORE_STRUCTURE;
}

// El marco en el que el sistema ENTRA. Es el que fija la estructura, los
// niveles, el ATR (y por tanto stop y objetivo), la escala del filtro de spread
// y el ritmo del stop movil. Se declara a proposito porque antes salia de
// Object.keys(candlesByTF).pop(), o sea del orden de config.tfs.
export const MARCO_ENTRADA = process.env.MARCO_ENTRADA || '4h';

// CORR_GROUPS y sentThisCycle se han ido con el filtro por orden de llegada.
// La correlacion la mide analyzeCorrelation() con una matriz de verdad, en vez
// de con grupos escritos a mano.


// ── SESION ACTIVA ────────────────────────────────────────────────
function getSession() {
  const mxStr  = new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' });
  const mxDate = new Date(mxStr);
  const h      = mxDate.getHours() + mxDate.getMinutes() / 60;

  if (h >= 8  && h < 12) return { name: 'Manana', minScore: 8.5, cooldownMs: 4 * 60 * 60 * 1000 }; // 4 horas
  if (h >= 12 && h < 14) return { name: 'Mediodia', minScore: 9.0, cooldownMs: 4 * 60 * 60 * 1000 };
  if (h >= 14 && h < 18) return { name: 'Tarde',  minScore: 8.5, cooldownMs: 4 * 60 * 60 * 1000 };
  if (h >= 18 && h < 20) return { name: 'Atardecer', minScore: 9.0, cooldownMs: 4 * 60 * 60 * 1000 };
  if (h >= 20 && h < 24) return { name: 'Noche',  minScore: 9.0, cooldownMs: 4 * 60 * 60 * 1000 };
  if (h >= 0  && h < 8)  return { name: 'Madrugada', minScore: 9.5, cooldownMs: 4 * 60 * 60 * 1000 };
  return null;
}

// ── ENFRIAMIENTO ─────────────────────────────────────────────────
// alertCooldown se ESCRIBIA, se guardaba en disco y se restauraba al
// reiniciar... y no se leia en ningun sitio: el filtro no existia. Hasta habia
// un arreglo para que sobreviviera a los reinicios del plan gratuito, de un
// filtro que no filtraba. Esto es la puerta que faltaba.
export const ENFRIAMIENTO_POR_DEFECTO_MS = 4 * 60 * 60 * 1000;

export function enEnfriamiento(registro, sym, direccion, ahora, ms = ENFRIAMIENTO_POR_DEFECTO_MS) {
  const ultima = registro?.[`${sym}-${direccion}`];
  if (!ultima) return { bloqueado: false, restanMs: 0 };
  const transcurrido = ahora - ultima;
  if (transcurrido >= ms) return { bloqueado: false, restanMs: 0 };
  return { bloqueado: true, restanMs: ms - transcurrido };
}

// ── FILTRO ANTI-CONTRADICCION ────────────────────────────────────
function isContradicted(sym, dir) {
  const last = lastDirSent[sym];
  if (!last) return false;
  return last.dir !== dir && Date.now() - last.time < ANTI_CONTRA_MS;
}

function registerSent(sym, dir) {
  lastDirSent[sym] = { dir, time: Date.now() };
}

// ── FETCH CANDLES ────────────────────────────────────────────────
// Precio del momento tomado de la vela en curso antes de descartarla, para no
// tener que pedir el precio aparte ni usar un cierre de hace horas.
export const PRECIO_EN_VIVO = {};

// Binance entrega 1000 velas como maximo por peticion. Con limit mayor se pagina
// hacia atras con endTime, que es lo que permite medir sobre años y no sobre meses.
export async function fetchCandles(symbol, interval, limit = 500) {
  if (limit <= 1000) return fetchPagina(symbol, interval, limit, null);

  const todas = [];
  let hasta = null;
  while (todas.length < limit) {
    const falta  = Math.min(1000, limit - todas.length);
    const pagina = await fetchPagina(symbol, interval, falta, hasta);
    if (!pagina.length) break;
    todas.unshift(...pagina);
    hasta = pagina[0].time * 1000 - 1;
    await new Promise(r => setTimeout(r, 120));   // cortesia con la API publica
  }
  return todas;
}

async function fetchPagina(symbol, interval, limit, hasta) {
  const endpoints = [
    'https://data-api.binance.vision/api/v3/klines',
    'https://api1.binance.com/api/v3/klines',
    'https://api2.binance.com/api/v3/klines',
    'https://api3.binance.com/api/v3/klines',
  ];
  let lastError;
  for (const base of endpoints) {
    try {
      const url = `${base}?symbol=${symbol}&interval=${interval}&limit=${limit}`
        + (hasta ? `&endTime=${hasta}` : '');
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Server Daemon)' },
        signal:  AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // La ULTIMA vela que devuelve Binance esta EN CURSO (k[6] = cierre previsto).
      // Operar sobre ella hacia que el score cambiara mientras la barra se formaba
      // (repinte) y que el backtest, que itera sobre barras cerradas, midiera un
      // sistema distinto al que opera. Se devuelven solo barras cerradas.
      const ahora = Date.now();
      const todas = data.map(k => ({
        time: +k[0] / 1000,
        open: +k[1], high: +k[2], low: +k[3], close: +k[4], vol: +k[5],
        cierrePrevisto: +k[6],
      }));
      const enCurso = todas.filter(v => v.cierrePrevisto > ahora);
      if (enCurso.length) PRECIO_EN_VIVO[symbol] = enCurso[enCurso.length - 1].close;
      return todas
        .filter(v => v.cierrePrevisto <= ahora)
        .map(({ cierrePrevisto, ...v }) => v);
    } catch (e) { lastError = e; }
  }
  throw lastError;
}

// ── CANDLES TF MAYOR con cache ───────────────────────────────────
async function getMayorCandles(symbol, tf) {
  const parentTf = TF_PARENT[tf];
  if (!parentTf) return null;
  const cacheKey = `${symbol}-${parentTf}`;
  const cached   = mayorCache[cacheKey];
  if (cached && Date.now() - cached.ts < MAYOR_CACHE_MS) return cached.candles;
  try {
    const candles = await fetchCandles(symbol, parentTf, 200);
    mayorCache[cacheKey] = { candles, ts: Date.now() };
    return candles;
  } catch (e) {
    console.error(`   [ERR] TF Mayor ${symbol}/${parentTf}: ${e.message}`);
    return null;
  }
}

// ── ML: ENTRENAR CON DATOS HISTORICOS ────────────────────────────
async function trainMLClassifier(config) {
  console.log('[ML] Entrenando clasificador con datos historicos...');
  let totalSamples = 0;
  const trainData = [];

  for (const sym of config.symbols) {
    for (const tf of config.tfs) {
      // Ignorar TFs menores a 1h (demasiado ruido)
      if (tf === '1m' || tf === '5m' || tf === '15m') continue;
      try {
        const candles = await fetchCandles(sym, tf, 500);
        if (!candles || candles.length < 250) continue;

        const WINDOW = 200;
        for (let i = WINDOW; i < candles.length - 50; i += 10) {
          const window = candles.slice(0, i + 1);
          // Los ejemplos los GENERA scoreSignal, no decidirSenal, y es a proposito:
          // decidirSenal con el umbral de produccion (60) da ~52 señales en 200
          // dias con los 7 pares, muy pocas para entrenar nada. scoreSignal hace
          // de cantera y propone muchos mas setups candidatos.
          // Lo que SI se unifico es la PREGUNTA: antes se etiquetaba con stop y
          // objetivo simetricos a 2xATR (R:R 1:1) cuando el sistema opera a
          // R:R 2,46, asi que el 27,9% de las etiquetas estaban mal y el agente
          // creia que se gana el 50,1% de las veces cuando es el 25,0%.
          const sig = await scoreSignal(window, tf, TF_CONFIG);
          if (!sig || sig.signal === 'WAIT') continue;

          const features = extractFeatures(window, tf);
          if (!features) continue;

          const entryPrice = candles[i].close;
          const future = candles.slice(i + 1, i + 51);
          if (future.length < 10) continue;

          // Etiquetado con los niveles y los costos REALES del sistema.
          const etq = etiquetar(sig, window, entryPrice, future);
          if (!etq) continue;

          trainData.push({ features, label: etq.gano ? 1 : 0 });
          totalSamples++;
        }
        await new Promise(r => setTimeout(r, 300));
      } catch (e) {
        console.error(`[ML] ${sym} ${tf}: ${e.message}`);
      }
    }
  }

  if (trainData.length >= 20) {
    const X = trainData.map(d => d.features);
    const y = trainData.map(d => d.label);
    mlClassifier.train(X, y, 300, 0.01);
    STATE.ml.trained = true;
    // OJO con este numero: evaluate() mide sobre LAS MISMAS X,y del entrenamiento.
    // No es validacion, es memoria. Se dice tal cual para que nadie lo lea como
    // una medida de calidad.
    const aciertoEnSusDatos = mlClassifier.evaluate(X, y);
    console.log(`[ML] Entrenado con ${totalSamples} muestras. Acierto sobre SUS PROPIOS datos: ${(aciertoEnSusDatos * 100).toFixed(1)}% (no es validacion).`);
    console.log('[ML] Sus predicciones NO las consume nadie: scoreSignal solo las usa si se le pasa opts.mlClassifier, y nadie se lo pasa.');
  } else {
    console.log(`[ML] Insuficientes muestras (${totalSamples}). ML desactivado.`);
  }

  // ── ENTRENAR RL AGENT ──────────────────────────────────────────
  console.log('[AGENT] Entrenando agente RL con historial...');
  try {
    // Recopilar trades historicos para entrenar al agente
    const allTrades = [];
    const candlesCache = {};
    for (const sym of config.symbols) {
      for (const tf of config.tfs) {
        // Ignorar TFs menores a 1h (demasiado ruido)
        if (tf === '1m' || tf === '5m' || tf === '15m') continue;
        const key = `${sym}-${tf}`;
        try {
          const candles = await fetchCandles(sym, tf, 500);
          if (!candles || candles.length < 200) continue;
          candlesCache[key] = candles;

          // Simular señales históricas para generar training data
          const WINDOW = 200;
          for (let i = WINDOW; i < candles.length - 50; i += 10) {
            const window = candles.slice(0, i + 1);
            // Igual que en el bucle de ML: scoreSignal hace de cantera de setups,
            // pero la etiqueta usa los niveles y los costos REALES del sistema.
          const sig = await scoreSignal(window, tf, TF_CONFIG);
            if (!sig || sig.signal === 'WAIT') continue;

            const entryPrice = candles[i].close;
            const future = candles.slice(i + 1, i + 51);
            if (future.length < 10) continue;

            // Etiquetado con los niveles y los costos REALES del sistema.
            const etq = etiquetar(sig, window, entryPrice, future);
            if (!etq) continue;

            allTrades.push({
              sym, tf,
              entryTime: candles[i].time,
              result: etq.gano ? 'WIN' : 'LOSS',
              // Antes: 0.02 / -0.01 fijos, inventados. Ahora el neto medido.
              pnl: etq.neto,
            });
          }
          await new Promise(r => setTimeout(r, 300));
        } catch (e) {
          console.error(`[RL] ${sym} ${tf}: ${e.message}`);
        }
      }
    }

    // Entrenar agente
    const agentResult = trainFromHistory(allTrades, candlesCache);
    if (agentResult) {
      STATE.agent.trained = true;
      console.log(`[AGENT] Entrenado: ${agentResult.episodes} episodes, skip=${agentResult.skipAccuracy}%, trade=${agentResult.tradeAccuracy}%`);
      if (agentResult.bigWins) console.log(`[AGENT] Big wins: ${agentResult.bigWins}, Big losses: ${agentResult.bigLosses}`);
      if (agentResult.newsTrades) console.log(`[AGENT] News trades detectados: ${agentResult.newsTrades}`);
    }

    // Entrenar en trades ganadores REALES (el tiburón aprende de sus presas)
    const winningTrades = allTrades.filter(t => t.result === 'WIN' && t.pnl >= 0.03);
    if (winningTrades.length > 0) {
      const hunterResult = trainOnWinners(winningTrades, candlesCache);
      if (hunterResult) {
        console.log(`[HUNTER] Entrenado en ${hunterResult.winners} trades ganadores (+3%+). Sample: ${hunterResult.trainedOn}`);
      }
    }

    // Entrenar en trades de NOTICIAS (el tiburón de élite caza en tormentas)
    const { detectNews } = await import('./news.js');
    const newsTrades = [];
    for (const trade of allTrades) {
      const key = `${trade.sym}-${trade.tf}`;
      const candles = candlesCache[key];
      if (!candles || candles.length < 200) continue;
      const entryIdx = candles.findIndex(c => c.time >= trade.entryTime);
      if (entryIdx < 200) continue;
      const news = detectNews(candles.slice(0, entryIdx + 1));
      if (news.score >= 25) {
        newsTrades.push({ ...trade, newsScore: news.score });
      }
    }
    if (newsTrades.length > 0) {
      const eliteResult = trainOnNews(newsTrades, candlesCache);
      if (eliteResult) {
        console.log(`[ELITE] Entrenado en ${eliteResult.newsTrades} trades de noticias. Sample: ${eliteResult.trainedOn}`);
      }
    }

    // Cargar Q-table guardada si existe
    const qTablePath = join(DATA_DIR, 'agent-qtable.json');
    if (existsSync(qTablePath)) {
      const data = JSON.parse(readFileSync(qTablePath, 'utf8'));
      importQTable(data);
      console.log(`[AGENT] Q-table cargada: ${data.episodeCount} episodes`);
    }
  } catch (e) {
    console.error('[AGENT] Error entrenando:', e.message);
  }
}

// ── AUTO-OPTIMIZER: optimizar parametros periodicamente ───────────
async function autoOptimize(config) {
  console.log('[OPT] Auto-optimizacion iniciada...');
  const pairsToOptimize = config.symbols.slice(0, 4); // Top 4 symols

  for (const sym of pairsToOptimize) {
    for (const tf of ['1h', '4h']) {
      try {
        const candles = await fetchCandles(sym, tf, 1000);
        if (!candles || candles.length < 300) continue;

        console.log(`[OPT] Optimizando ${sym} ${tf}...`);
        const result = geneticOptimize(candles, tf, { popSize: 15, generations: 10 });

        const key = `${sym}-${tf}`;
        STATE.optimizedParams[key] = result.bestGene;
        STATE.optimizer.optimized++;
        STATE.optimizer.lastRun = new Date().toISOString();

        console.log(`[OPT] ${sym} ${tf}: fitness=${result.bestFitness != null ? result.bestFitness.toFixed(4) : 'N/A'}`);
        await new Promise(r => setTimeout(r, 500));
      } catch (e) {
        console.error(`[OPT] Error ${sym}/${tf}: ${e.message}`);
      }
    }
  }

  // Guardar todos los parametros optimizados
  try {
    const outPath = join(DATA_DIR, 'opt-all.json');
    writeFileSync(outPath, JSON.stringify({
      results: STATE.optimizedParams,
      tf: 'multi',
      timestamp: new Date().toISOString(),
    }, null, 2), 'utf8');
    console.log(`[OPT] Parametros guardados en opt-all.json`);
  } catch (e) {
    console.error(`[OPT] no se pudieron guardar los parametros: ${e.message}`);
  }

  console.log(`[OPT] Auto-optimizacion completada: ${STATE.optimizer.optimized} conjuntos`);
}

// ── CICLO DE ESCANEO ─────────────────────────────────────────────
// evaluatePending devuelve los avisos de stop movil. Mandarlos es lo que hace
// que el trailing exista fuera del backtest: el usuario opera a mano, y si nadie
// le dice que mueva la orden, el stop se queda donde estaba.
async function evaluarYAvisar(config) {
  let avisos = [];
  try {
    avisos = await evaluatePending(fetchCandles) || [];
  } catch (e) {
    console.error('[TRACKER] fallo al evaluar pendientes: ' + e.message);
    return;
  }
  for (const a of avisos) {
    try {
      const envio = await sendTelegram(config.telegram.token, config.telegram.chatId, buildTrailingMessage(a));
      console.log(envio && envio.ok
        ? '[TRAILING] Aviso enviado: ' + a.sym + ' ' + a.signal + ' stop -> ' + a.nivel
        : '[TRAILING] No se pudo avisar de ' + a.sym + ': ' + (envio && envio.error));
    } catch (e) {
      console.error('[TRAILING] fallo al avisar de ' + a.sym + ': ' + e.message);
    }
  }
}

async function runCycle(config) {
  if (STATE.isScanning) return;

  if (STATE.paused) {
    STATE.session = 'Pausado';
    console.log('[SCANNER] Pausado - evaluando resultados pendientes...');
    await evaluarYAvisar(config);
    await evaluateSimTrades(fetchCandles).catch(() => {});
    return;
  }

  const session = getSession();
  STATE.session = session ? session.name : 'Fuera de horario';
  if (!session) {
    console.log('[SCANNER] Fuera de horario.');
    await evaluarYAvisar(config);
    await evaluateSimTrades(fetchCandles).catch(() => {});
    return;
  }

  STATE.isScanning = true;
  // try/finally: si algo de aqui en adelante lanza o se cuelga, la bandera DEBE bajarse.
  // Sin esto el escaner queda apagado para siempre y el panel sigue diciendo "Buscando".
  try {
  STATE.scanCount++;
  STATE.lastScan = new Date().toISOString();

  // ═══ EMERGENCY STOP ════════════════════════════════════════════
  const emergency = checkEmergencyStop();
  if (emergency.shouldStop) {
    console.log(`\n[EMERGENCY] SISTEMA PAUSADO:`);
    emergency.reasons.forEach(r => console.log(`   ❌ ${r.type}: ${r.message}`));
    return;
  }

  // ═══ UMBRAL ADAPTATIVO ═════════════════════════════════════════
  // Ajustar MIN_SCORE según win rate reciente
  const journalStats = getJournalStats();
  const adaptiveMinScore = umbralAdaptativo(journalStats.winRate, journalStats.totalTrades);

  console.log(`\n[SCAN #${STATE.scanCount}] Sesion: ${session.name} | Calidad>=${adaptiveMinScore}/100 | ML: ${STATE.ml.trained ? 'entrenado (sin usar)' : 'OFF'} | WinRate: ${journalStats.winRate || 0}%`);

  const activeThisCycle = new Set();

  // ═══ CANDIDATOS DEL CICLO (para best-of-cycle) ════════════════
  let candidates = [];

  for (const sym of config.symbols) {
    try {
      // ═══ OBTENER CANDLES DE MÚLTIPLES TFs ═══════════════════
      const candlesByTF = {};
      for (const tf of config.tfs) {
        // Ignorar TFs menores a 1h (demasiado ruido)
        if (tf === '1m' || tf === '5m' || tf === '15m') continue;
        const candles = await fetchCandles(sym, tf);
        if (candles && candles.length >= 50) {
          candlesByTF[tf] = candles;
          if (tf === '1h' || tf === config.tfs[0]) {
            STATE.prices[sym] = PRECIO_EN_VIVO[sym] ?? candles[candles.length - 1].close;
          }
        }
        await new Promise(r => setTimeout(r, 200));
      }

      if (Object.keys(candlesByTF).length < 2) continue;

      // ═══ FILTRO 1: TIME FILTER (evitar bajo volumen) ═══════════
      const timeFilter = checkTimeFilter();   // en vivo: ahora mismo
      if (!timeFilter.ok) {
        console.log(`   [TIME] ${sym} — ${timeFilter.sessionLabel} (${timeFilter.hour}h)`);
        continue;
      }

      // ═══ FILTRO 2: SPREAD FILTER ══════════════════════════════
      // MARCO_ENTRADA, no la ultima clave del objeto: con los marcos en orden
      // 1h, 4h, 1d, .pop() daba '1d' y el sistema entraba en DIARIO, que es lo
      // UNICO que no esta medido. 4h es la configuracion que mide el backtest.
      const entryTF = candlesByTF[MARCO_ENTRADA] ? MARCO_ENTRADA : Object.keys(candlesByTF).pop();
      const spreadCheck = checkSpread(candlesByTF[entryTF]);
      if (!spreadCheck.ok) {
        console.log(`   [SPREAD] ${sym} — spread ${spreadCheck.spread}% > ${spreadCheck.maxSpreadPct}%`);
        continue;
      }

      // ═══ FILTRO 3: DYNAMIC SCORE (volatilidad) ════════════════
      const dynamicScore = getDynamicMinScore(adaptiveMinScore, candlesByTF[entryTF], PISO_SCORE);

      // ═══ LA DECISION (compartida con el backtester) ════════════
      // Antes esta cadena vivia aqui dentro y el backtester tenia OTRA distinta
      // (scoreSignal, escala 0-11): el backtest validaba un sistema que no era el
      // que mandaba las alertas. Ahora los dos llaman a engine/decision.js.
      const decision = decidirSenal({
        velasPorTF:    candlesByTF,
        marcoEntrada:  entryTF,
        sym,
        umbralMin:     dynamicScore.minScore,
        // El umbral adaptativo movia SOLO la puerta de confluencia, que no es la
        // que decide: la vinculante es la de calidad, que estaba fija en 70. Con
        // el win rate ya midiendo dinero (commit e60b83d), que gobierne las dos.
        scoreMinimo:   dynamicScore.minScore,
        precioEntrada: STATE.prices[sym] || null,
      });

      if (decision.quality && decision.quality in STATE.structure) STATE.structure[decision.quality]++;
      if (!decision.ok) {
        STATE.structure.filtered++;
        console.log(`   [STRUCT] ${sym} ${decision.motivo} (${decision.score ?? 0}/100) — filtrado`);
        continue;
      }

      const multiTF     = decision.multiTF;
      const indicators  = decision.indicators;
      const structResult = {
        score:     decision.score,
        quality:   decision.quality,
        reasons:   decision.reasons,
        direction: decision.direccion,
      };

      // ═══ FILTRO 4: INVALIDATION CHECK ═════════════════════════
      // Verificar que el precio no ya pasó la zona de entrada
      if (multiTF.pullbackSetup) {
        const pullbackZone = multiTF.pullbackSetup;
        const invalidation = checkInvalidation(
          candlesByTF[entryTF],
          structResult.direction,
          { high: pullbackZone.zonePrice?.split('-')[1] || 0, low: pullbackZone.zonePrice?.split('-')[0] || 0 }
        );

        if (!invalidation.valid) {
          console.log(`   [INVALID] ${sym} — ${invalidation.reason}`);
          continue;
        }
      }

      // ═══ FILTRO 5: MULTI-TF OB CONFLUENCE ═════════════════════
      // Si hay OB coincidente entre TFs = zona MUY fuerte
      const blocksByTF = {};
      for (const [tf, candles] of Object.entries(candlesByTF)) {
        const struct = analyzeStructure(candles);
        if (struct?.blocks) blocksByTF[tf] = struct.blocks;
      }
      // El bonus por confluencia de OB ya viene aplicado desde decidirSenal.
      const obConfluence = decision.obConfluence;

      // ═══ FILTROS ADICIONALES ══════════════════════════════════

      // Anti-contradicción
      if (isContradicted(sym, structResult.direction)) {
        const last = lastDirSent[sym];
        const restMin = Math.ceil((ANTI_CONTRA_MS - (Date.now() - last.time)) / 60000);
        console.log(`   [ANTI-CONTRA] ${sym} ${structResult.direction} bloqueado (espera ${restMin} min)`);
        continue;
      }

      // Enfriamiento: no repetir el mismo par y la misma direccion.
      // session.cooldownMs tambien estaba muerto; ahora se usa.
      const enfr = enEnfriamiento(
        alertCooldown, sym, structResult.direction, Date.now(),
        session?.cooldownMs ?? ENFRIAMIENTO_POR_DEFECTO_MS,
      );
      if (enfr.bloqueado) {
        console.log(`   [ENFRIAMIENTO] ${sym} ${structResult.direction} bloqueado (espera ${Math.ceil(enfr.restanMs / 60000)} min)`);
        continue;
      }

      // La correlacion NO se filtra aqui. Habia un filtro que se quedaba con el
      // PRIMER par del grupo que se procesaba y tiraba los siguientes salvo que
      // superaran por 10 puntos. Pero las alertas se eligen DESPUES, ordenando
      // candidates por puntuacion, asi que descartaba por ORDEN DE LLEGADA antes
      // de que el mejor llegara a la lista. Medido: el 2026-11-13 mandaba SOL (70)
      // y tiraba ADA (74). Pasaba poco -2 momentos de 233 tenian dos señales del
      // grupo en la misma direccion- pero era un fallo de verdad.
      //
      // Quien filtra es analyzeCorrelation() -> detectRedundantSignals(), que ya
      // estaba y lo hace bien: misma direccion + correlacion MEDIDA > 0.8, y se
      // queda la de MAYOR puntuacion. Ademas trabaja sobre la lista completa y
      // despues de los ajustes de score, que el filtro de aqui ni veia.

      // RL Agent — MODO ELITE HUNTER
      STATE.agent.decisions++;
      const entryCandles = candlesByTF[entryTF];
      let agentSizing = null;
      let newsContext = null;

      // Detectar noticia en el momento actual
      if (entryCandles) {
        newsContext = detectNews(entryCandles);
        if (newsContext.score >= 10) {
          console.log(`   [NEWS] ${sym} — Score: ${newsContext.score}/100 (${newsContext.level}) | Dir: ${newsContext.direction} | Vol: ${newsContext.volRatio}x`);
        }
      }

      if (STATE.agent.trained && entryCandles) {
        const agentDec = agentPredict(entryCandles, newsContext?.score || 0);

        // Filtro de confianza mínima: solo trades con >60% confianza
        if (agentDec.action === 'SKIP' || agentDec.confidence < 0.60) {
          STATE.agent.skipped++;
          console.log(`   [AGENT] ${sym} SKIP (${(agentDec.confidence * 100).toFixed(0)}%) — ${agentDec.riskLevel}`);
          continue;
        }
        STATE.agent.traded++;
        agentSizing = agentDec.sizing;
        console.log(`   [AGENT] ${sym} TRADE — confidence: ${(agentDec.confidence * 100).toFixed(0)}% | sizing: ${agentDec.sizing.label} (${agentDec.sizing.multiplier}x) | ${agentDec.riskLevel}`);
      }

      // ═══ FILTRO PORTFOLIO: Verificar riesgo total ═══════════════
      const agentConfidence = agentSizing ? (agentSizing.multiplier / 3) : 0.5;
      const portfolioRisk = checkPortfolioRisk(
        sym,
        structResult.direction,
        agentSizing?.multiplier || 1,
        STATE.prices[sym] || 0
      );

      if (!portfolioRisk.allowed) {
        portfolioRisk.risks.forEach(r => {
          console.log(`   [PORTFOLIO] ${sym} — ${r.type}: ${r.message}`);
        });
        continue;
      }

      // ═══ CANDIDATO VÁLIDO ═════════════════════════════════════
      candidates.push({
        sym,
        direction: structResult.direction,
        entry: decision.entry,
        sl:    decision.sl,
        t1:    decision.t1,
        t2:    decision.t2,
        rr:    decision.rr,
        regimen: decision.regimen,
        score: structResult.score,
        quality: structResult.quality,
        reasons: structResult.reasons,
        multiTF,
        indicators,
        entryTF,
        candles: entryCandles,
        agentSizing,
        newsContext,
        agentConfidence,
      });

      console.log(`   [STRUCT] ${sym} ${structResult.direction} ${structResult.score}/100 (${structResult.quality}) — ${structResult.reasons.join(', ')}${obConfluence?.isStrong ? ' [OB CONFLUENCE]' : ''}`);

    } catch (e) {
      STATE.errors.push({ sym, error: e.message, time: new Date().toISOString() });
    }
  }

  // ═══ ANÁLISIS DE CORRELACIÓN ════════════════════════════════════
  // Construir candlesBySymbol para análisis de correlación
  const candlesBySymbol = {};
  for (const cand of candidates) {
    if (!candlesBySymbol[cand.sym]) candlesBySymbol[cand.sym] = cand.candles;
  }

  const corrAnalysis = analyzeCorrelation(candlesBySymbol, candidates);
  candidates = corrAnalysis.filtered;

  if (corrAnalysis.dominance) {
    console.log(`   [CORR] BTC dominance: ${corrAnalysis.dominance.dominance} bps (${corrAnalysis.dominance.regime})`);
  }
  if (corrAnalysis.ethBtc) {
    console.log(`   [CORR] ETH/BTC: ${corrAnalysis.ethBtc.ratio} (${corrAnalysis.ethBtc.signal})`);
  }

  // ═══ LÍMITE DE POSICIONES ══════════════════════════════════════
  const posCheck = canOpenPosition(3); // Máximo 3 posiciones abiertas
  if (!posCheck.canOpen) {
    console.log(`[SCAN #${STATE.scanCount}] Límite de posiciones alcanzado (${posCheck.openCount}/${posCheck.maxPositions}).`);
    return;
  }

  // ═══ BEST-OF-CYCLE: Solo la señal #1 ══════════════════════════
  if (candidates.length === 0) {
    console.log(`[SCAN #${STATE.scanCount}] Sin señales de calidad este ciclo.`);
    return;
  }

  // Ordenar por score (mayor primero)
  candidates.sort((a, b) => b.score - a.score);

  // Enviar hasta 3 señales por ciclo (ordenadas por score)
  const toSend = BEST_OF_CYCLE ? [candidates[0]] : candidates.slice(0, 3);

  for (const cand of toSend) {
    const { sym, direction, score, quality, reasons, multiTF, indicators, entryTF, candles, agentSizing, newsContext } = cand;

    // Construir señal compatible con el sistema existente
    const sig = {
      signal: direction,
      dir: direction === 'LONG' ? 'up' : 'down',
      score: score / 100 * 14,
      quality,
      reasons,
      macro: multiTF.macroDirection,
      pullback: multiTF.pullbackSetup?.zone,
      atr: indicators?.atrPct || 0,
      // NIVELES: antes sig.sl, sig.t1, sig.t2 y sig.rr no existian, asi que la
      // alerta de Telegram imprimia "—" en Stop/Target/R:R, el diario guardaba
      // stopLoss: undefined y el evaluador no tenia contra que medir.
      price: cand.entry,
      entry: cand.entry,
      sl:    cand.sl,
      t1:    cand.t1,
      t2:    cand.t2,
      rr:    cand.rr,
      mlConfidence: null,
      regime: cand.regimen,
      agentSizing: agentSizing || { multiplier: 1.0, label: 'NORMAL' },
      newsScore: newsContext?.score || 0,
      newsLevel: newsContext?.level || 'none',
    };

    // Ajustar SL/TP si hay noticia
    if (newsContext && newsContext.score >= 25) {
      const newsAdj = newsSLTPAdjustment(newsContext.score, indicators?.atrPct || 0, direction);
      if (newsAdj) {
        sig.newsSLAdjustment = newsAdj;
        reasons.push(`news_${newsAdj.reason.toLowerCase()}`);
      }
    }

    // ═══ TRADE JOURNAL: Registrar trade ═════════════════════════
    let journalEntry = null;
    try {
      journalEntry = logTrade({
        sym,
        tf: entryTF,
        direction,
        entryPrice: STATE.prices[sym] || 0,
        entryTime: new Date().toISOString(),
        reasons: reasons.slice(0, 5),
        score,
        quality,
        newsScore: newsContext?.score || 0,
        agentConfidence: cand.agentConfidence || 0,
        regime: cand.newsContext?.level || 'unknown',
        stopLoss: sig.sl,
        takeProfit: sig.t1,
        positionSize: agentSizing?.multiplier || 1,
        riskReward: sig.rr,
      });
    } catch (e) {
      // Si el diario falla en silencio, la validacion mide un subconjunto
      // sesgado y nunca lo sabremos.
      console.error(`[DIARIO] no se pudo anotar ${sym} ${entryTF}: ${e.message}`);
    }

    // ═══ SIM TRADING: Ejecutar trade simulado ═════════════════
    try {
      openSimTrade({
        sym,
        tf: entryTF,
        direction,
        entryPrice: STATE.prices[sym] || 0,
        score,
        quality,
        reasons: reasons.slice(0, 5),
        agentConfidence: cand.agentConfidence || 0,
        newsScore: newsContext?.score || 0,
        // Antes guardaba aqui el nivel de NOTICIA, no el regimen de mercado.
        regime: cand.regimen || 'unknown',
        stopLoss: sig.sl,
        takeProfit: sig.t1,
        riskReward: sig.rr,
        atr: sig.atr,              // sin esto la cuenta de papel no puede mover el stop
      });
    } catch (e) {
      console.error(`[PAPEL] no se pudo abrir la operacion de ${sym}: ${e.message}`);
    }

    // Track
    trackSignal(sym, entryTF, sig, false, {
      journalId: journalEntry?.id || null,
      newsScore: newsContext?.score || 0,
      candles: entryCandles || null,
    });

    // ═══ PORTFOLIO: Registrar posición ══════════════════════════
    registerPosition(sym, direction, agentSizing?.multiplier || 1, STATE.prices[sym] || 0);

    // Cooldown
    const cdKey = `${sym}-${direction}`;
    alertCooldown[cdKey] = Date.now();
    lastDirSent[sym] = { dir: direction, time: Date.now() };
    guardarCooldown();
    activeThisCycle.add(sym);

    // Enviar a Telegram
    try {
      const msg = buildAlertMessage(sym, entryTF, sig);
      const envio = await sendTelegram(config.telegram.token, config.telegram.chatId, msg);
      if (envio?.ok) {
        STATE.telegram.enviados++;
        console.log(`   ✅ [ENVIADO] ${sym} ${entryTF} ${direction} — Score: ${score}/100 (${quality})`);
      } else {
        // La alerta es el UNICO producto de este sistema: si no llega, no se dice que llego.
        STATE.telegram.fallidos++;
        STATE.telegram.ultimoError = envio?.error || `HTTP ${envio?.status || '?'}`;
        STATE.telegram.ultimoFallo = new Date().toISOString();
        STATE.errors.push({ time: new Date().toISOString(), sym, error: `Telegram: ${STATE.telegram.ultimoError}` });
        console.error(`   ❌ [NO ENVIADO] ${sym} ${entryTF} ${direction} — ${STATE.telegram.ultimoError}`);
      }
    } catch (e) {
      STATE.telegram.fallidos++;
      STATE.telegram.ultimoError = e.message;
      STATE.telegram.ultimoFallo = new Date().toISOString();
      console.error(`   ❌ [NO ENVIADO] ${sym}:`, e.message);
    }

    // Guardar señal activa
    STATE.signals[sym] = {
      ...sig,
      sym,
      tf: entryTF,
      time: new Date().toISOString(),
    };
  }

  if (BEST_OF_CYCLE && candidates.length > 1) {
    console.log(`   [BEST] ${candidates.length} candidatos, enviada solo la #1 (${candidates[0].score}/100)`);
  }

  // Limpiar señales vencidas
  const before = Object.keys(STATE.signals).length;
  for (const key of Object.keys(STATE.signals))
    if (!activeThisCycle.has(key)) delete STATE.signals[key];
  const removed = before - Object.keys(STATE.signals).length;
  if (removed > 0) console.log(`   ${removed} señal(es) vencida(s) eliminada(s).`);

  await evaluarYAvisar(config);
  await evaluateSimTrades(fetchCandles).catch(() => {});

  const structInfo = ` | Struct: ${STATE.structure.elite} elite, ${STATE.structure.strong} strong, ${STATE.structure.filtered} filtradas`;
  const agentInfo = STATE.agent.trained
    ? ` | Agent: ${STATE.agent.traded} traded, ${STATE.agent.skipped} skipped`
    : '';
  const posInfo = getPositionStats();
  const posString = posInfo.openPositions > 0
    ? ` | Pos: ${posInfo.openPositions} abiertas, PnL: ${posInfo.totalPnl}%`
    : '';
  console.log(`[SCAN #${STATE.scanCount}] OK. Senales: ${Object.keys(STATE.signals).length}${structInfo}${agentInfo}${posString}`);

  // Guardar Q-table cada 10 ciclos
  if (STATE.scanCount % 10 === 0 && STATE.agent.trained) {
    try {
      const qTablePath = join(DATA_DIR, 'agent-qtable.json');
      writeFileSync(qTablePath, JSON.stringify(exportQTable()), 'utf8');
    } catch (e) {
      console.error(`[RL] no se pudo guardar la Q-table: ${e.message}`);
    }
  }

  } finally {
    STATE.isScanning = false;
  }
}

// ── INICIO ───────────────────────────────────────────────────────
export async function startScanner(config) {
  console.log('================================================');
  console.log('  Motor Autonomo 24/7  v8.0');
  console.log('  ML + Regime + Risk + Optimizer + Monte Carlo');
  console.log('  Tracker de resultados ACTIVO');
  console.log('  Horario Mexico activado');
  console.log('================================================');
  STATE.daemonActive = true;

  // Cargar parametros optimizados guardados
  loadOptimizedParams();

  // Entrenar ML al iniciar (background - no bloquear servidor)
  setImmediate(async () => {
    try {
      await trainMLClassifier(config);
    } catch (e) {
      console.error('[ML] Error entrenando:', e.message);
    }

    // Auto-optimizar si no hay parametros guardados
    if (OPTIMIZADOR_ACTIVO && Object.keys(STATE.optimizedParams).length === 0) {
      try {
        await autoOptimize(config);
      } catch (e) {
        console.error('[OPT] Error auto-optimizando:', e.message);
      }
    }
  });

  cargarCooldown();

  const ciclo = () => runCycle(config).catch(e => {
    STATE.errors.push({ time: new Date().toISOString(), error: e?.message || String(e) });
    console.error('[SCAN] Error no atrapado:', e?.stack || e);
  });
  ciclo();
  setInterval(ciclo, CICLO_MS); // Cada 15 minutos (calidad > cantidad)

  // Re-optimizar cada 6 horas
  if (OPTIMIZADOR_ACTIVO) {
    setInterval(() => autoOptimize(config).catch(e => console.error('[OPT] Error:', e.message)), OPT_RETRAIN_MS);
  } else {
    console.log('[OPT] Optimizador apagado: su salida no la lee nadie (getOptimizedWeights tiene 0 llamadas).');
  }
}

// ── SALUD DEL ESCANER (para /ping) ───────────────────────────────
// Antes /ping devolvia {ok:true} siempre: cualquier monitor externo veia verde
// con el escaner muerto. Ahora compara el ultimo escaneo contra el intervalo.
export function scannerHealth() {
  const ultimo   = STATE.lastScan ? new Date(STATE.lastScan).getTime() : null;
  const atrasoMs = ultimo ? Date.now() - ultimo : null;
  const limiteMs = CICLO_MS * 2.5;  // dos ciclos y medio sin escanear = muerto
  const vivo     = STATE.paused
    ? true
    : (STATE.daemonActive && ultimo !== null && atrasoMs < limiteMs);
  return {
    ok: vivo,
    time: new Date().toISOString(),
    daemonActive: STATE.daemonActive,
    isScanning:   STATE.isScanning,
    paused:       STATE.paused,
    lastScan:     STATE.lastScan,
    minutosDesdeUltimoEscaneo: atrasoMs === null ? null : Math.round(atrasoMs / 60000),
    limiteMinutos: Math.round(limiteMs / 60000),
    scanCount:    STATE.scanCount,
    telegram:     STATE.telegram,
  };
}
