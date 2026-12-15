// ═══════════════════════════════════════════════════════════════
//  engine/backtester.js  —  Trading Dashboard PRO v8.0
//  Backtester automático con ML + Risk + Regime + Monte Carlo
//  Uso: node engine/backtester.js [SYMBOL] [TF] [LOOKBACK]
// ═══════════════════════════════════════════════════════════════
import { TF_PARENT } from './signals.js';
// Las MISMAS puertas que rodean a la decision en vivo. Sin ellas el backtest
// mide un sistema que no existe: contaba operaciones que produccion no manda.
import { checkSpread, checkTimeFilter, checkInvalidation } from './structure.js';
// enEnfriamiento es LA MISMA funcion que usa el escaner: no se reimplementa.
import { fetchCandles, enEnfriamiento, ENFRIAMIENTO_POR_DEFECTO_MS } from './scanner.js';
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { LogisticClassifier } from './ml.js';
import { kellyFraction, calcPositionSize, checkMaxDrawdown, generateRiskReport } from './risk.js';
import { monteCarloSimulation, monteCarloReport, robustnessScore } from './monte.js';
import { decidirSenal, UMBRAL_PRODUCCION } from './decision.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── FETCH CANDLES ──────────────────────────────────────────────
// La descarga vive en engine/scanner.js: una sola implementacion, con la vela en
// curso ya descartada, tiempo de espera y paginacion para historial largo.

// ── FETCH MAYOR CANDLES ────────────────────────────────────────
// Cuantas velas del marco mayor caben en una del marco hijo.
const VELAS_POR_PADRE = { '1h': 4, '4h': 6, '1d': 7 };

async function fetchMayorCandles(symbol, tf, lookback = 500) {
  const parentTf = TF_PARENT[tf];
  if (!parentTf) return null;
  try {
    // Antes eran 200 fijas: con 3000 velas de 4h solo cubrian el ultimo tramo y el
    // resto del recorrido se quedaba sin marco mayor (y por tanto sin decision).
    const necesarias = Math.ceil(lookback / (VELAS_POR_PADRE[tf] || 6)) + 60;
    return await fetchCandles(symbol, parentTf, Math.max(200, necesarias));
  } catch {
    return null;
  }
}

// ── BACKTEST PRINCIPAL v8.0 ─────────────────────────────────────
export async function runBacktest(symbol, tf, lookback, evalHours = [1, 4, 24]) {
  console.log(`\n╔════════════════════════════════════════════════════════╗`);
  console.log(`║  BACKTESTER v8.0 — ${symbol} ${tf.padEnd(4)}                       ║`);
  console.log(`║  Velas: ${lookback} | ML+Risk+Regime+Monte Carlo           ║`);
  console.log(`╚════════════════════════════════════════════════════════╝\n`);

  // Descargar datos
  console.log(`📥 Descargando ${lookback} velas de ${symbol}/${tf}...`);
  const allCandles = await fetchCandles(symbol, tf, lookback);
  console.log(`✅ ${allCandles.length} velas descargadas\n`);

  // Descargar TF mayor
  console.log(`📥 Descargando TF mayor (${TF_PARENT[tf] || 'N/A'})...`);
  const mayorCandles = await fetchMayorCandles(symbol, tf, lookback);
  console.log(`✅ TF mayor: ${mayorCandles ? mayorCandles.length + ' velas' : 'no disponible'}\n`);

  const parentTf = TF_PARENT[tf] || null;   // declarado AQUI: antes solo existia dentro de fetchMayorCandles
  // Antes: MIN_SCORE = 6.0 sobre la escala 0-11 de scoreSignal, un motor que NO es
  // el que manda las alertas. Ahora se exige lo mismo que en vivo: calidad
  // 'strong' (>=70/100) de structureScore, dentro de decidirSenal.
  // Por defecto, EL MISMO umbral que produccion. Antes era 70 fijo aqui, asi que
  // el backtest podia estar midiendo con una exigencia distinta a la del vivo.
  const UMBRAL_ESTRUCTURA = Number(process.env.UMBRAL || UMBRAL_PRODUCCION);
  const WINDOW = 200;
  const ENTRY_OFFSET = 1;          // entrar en la apertura de la vela siguiente (antes 5 = 20 h de retraso en 4h)
  const SLIPPAGE = 0.001;
  const CAPITAL = 10000;
  // Comision taker de contado ida y vuelta (tarifa publica 0,1% por lado).
  // Sin esto, TODA cifra del backtest era bruta y por tanto inservible para decidir.
  const COSTO_IDA_VUELTA = 0.002;

// El backtest tiene que medir LO QUE EL SISTEMA HACE, no lo que podria hacer.
//  - TRAILING: el stop movil existe SOLO aqui. El tracker, la cuenta de papel y
//    la alerta que recibe el usuario trabajan con stop y objetivo fijos; nadie
//    va moviendo el stop. Medido: cerraba 7 de 29 operaciones aportando +9,15%
//    de un +30,76% total. Con TRAILING=1 se puede volver a activar para
//    explorar, pero entonces lo que se mide no es el producto.
//  - HORIZONTE: aqui eran 48 h y el sistema real cierra a las 24 (HORIZONTE_MS
//    en tracker.js y el cierre por tiempo de sim-trading). El backtest le daba
//    el doble de tiempo a cada operacion para salir bien.
const USAR_TRAILING   = process.env.TRAILING === '1';
const HORIZONTE_HORAS = Number(process.env.HORIZONTE_HORAS || 24);
  // Division dentro/fuera de muestra: sin ella, optimizar sobre la misma ventana
  // que se evalua produce resultados que no se repiten en vivo.
  const corteMuestra = allCandles[Math.floor(allCandles.length * 0.7)].time;

  const trades = [];
  let openTrade = null;
  let equity = CAPITAL;
  let peakEquity = CAPITAL;
  let mlClassifier = new LogisticClassifier();
  let mlTrained = false;

  // AVISO: aqui no hay entrenamiento. El comentario original prometia
  // "pre-entrenar ML con los primeros 200 trades" y debajo no habia codigo,
  // asi que mlTrained se queda en false y scoreSignal recibe siempre null.
  console.log(`🧠 ML: sin entrenar (no implementado) — las señales no se filtran por ML`);

  const maxEvalCandles = Math.max(...evalHours) + 5;
  const loopEnd = Math.min(allCandles.length - maxEvalCandles, allCandles.length - 1);

  console.log(`🔄 Simulando señales con decision unificada (umbral=${UMBRAL_ESTRUCTURA}/100)...\n`);

  let signalsFound = 0;
  const motivos = {};
  let erroresVela = 0;
  let primerError = null;
  let mlFiltered = 0;
  let regimeBlocked = 0;
  // Rechazos de los filtros de produccion, para poder decir cuanto se llevan.
  const filtrados = { spread: 0, hora: 0, invalidacion: 0, enfriamiento: 0, contradiccion: 0 };
  // El enfriamiento sale de la constante del escaner; anti-contradiccion, 2 h.
  const ANTI_CONTRA_MS = 2 * 60 * 60 * 1000;
  const ultimaAlerta = {};   // sym-direccion -> ms
  const ultimaDir    = {};   // sym -> { dir, ms }
  let regimeStats = { trending: 0, ranging: 0, volatile: 0 };

  for (let i = WINDOW; i < loopEnd; i++) {
    try {
    // Si hay trade abierto, evaluar
    if (openTrade) {
      const currentCandle = allCandles[i];
      const entryTime = openTrade.entryTime;
      const hoursElapsed = (currentCandle.time - entryTime) / 3600;

      // Check trailing stop
      if (openTrade.trailingStop) {
        if (openTrade.signal === 'LONG' && currentCandle.low <= openTrade.trailingStop) {
          openTrade.result = 'WIN';
          openTrade.exitPrice = openTrade.trailingStop;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.trailingStop - openTrade.entryPrice) / openTrade.entryPrice;
          openTrade.exitReason = 'TRAILING';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
        if (openTrade.signal === 'SHORT' && currentCandle.high >= openTrade.trailingStop) {
          openTrade.result = 'WIN';
          openTrade.exitPrice = openTrade.trailingStop;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.entryPrice - openTrade.trailingStop) / openTrade.entryPrice;
          openTrade.exitReason = 'TRAILING';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
      }

      // Evaluar SL/TP en cada vela
      if (openTrade.signal === 'LONG') {
        if (currentCandle.low <= openTrade.sl) {
          openTrade.result = 'LOSS';
          openTrade.exitPrice = openTrade.sl;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.sl - openTrade.entryPrice) / openTrade.entryPrice;
          openTrade.exitReason = 'SL';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
        if (currentCandle.high >= openTrade.t1) {
          openTrade.result = 'WIN';
          openTrade.exitPrice = openTrade.t1;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.t1 - openTrade.entryPrice) / openTrade.entryPrice;
          openTrade.exitReason = 'TP1';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
      } else {
        if (currentCandle.high >= openTrade.sl) {
          openTrade.result = 'LOSS';
          openTrade.exitPrice = openTrade.sl;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.entryPrice - openTrade.sl) / openTrade.entryPrice;
          openTrade.exitReason = 'SL';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
        if (currentCandle.low <= openTrade.t1) {
          openTrade.result = 'WIN';
          openTrade.exitPrice = openTrade.t1;
          openTrade.exitTime = currentCandle.time;
          openTrade.pnl = (openTrade.entryPrice - openTrade.t1) / openTrade.entryPrice;
          openTrade.exitReason = 'TP1';
          openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
          trades.push(openTrade);
          equity *= (1 + openTrade.pnl);
          peakEquity = Math.max(peakEquity, equity);
          openTrade = null;
          continue;
        }
      }

      // Actualizar trailing stop si hay ganancia (apagado por defecto)
      if (USAR_TRAILING && openTrade) {
        const currentProfit = openTrade.signal === 'LONG'
          ? (currentCandle.close - openTrade.entryPrice) / openTrade.entryPrice
          : (openTrade.entryPrice - currentCandle.close) / openTrade.entryPrice;
        if (currentProfit > 0.01) { // 1% ganancia mínima para activar trailing
          const trailDist = openTrade.atr * 1.5;
          const newTrail = openTrade.signal === 'LONG'
            ? currentCandle.close - trailDist
            : currentCandle.close + trailDist;
          if (!openTrade.trailingStop || (openTrade.signal === 'LONG' && newTrail > openTrade.trailingStop) ||
              (openTrade.signal === 'SHORT' && newTrail < openTrade.trailingStop)) {
            openTrade.trailingStop = newTrail;
          }
        }
      }

      // Cierre por tiempo, con el MISMO horizonte que el sistema real.
      if (hoursElapsed > HORIZONTE_HORAS) {
        openTrade.exitPrice = currentCandle.close;
        openTrade.exitTime = currentCandle.time;
        const pnl = openTrade.signal === 'LONG'
          ? (currentCandle.close - openTrade.entryPrice) / openTrade.entryPrice
          : (openTrade.entryPrice - currentCandle.close) / openTrade.entryPrice;
        openTrade.pnl = pnl;
        openTrade.result = pnl > 0 ? 'WIN' : 'LOSS';
        openTrade.exitReason = 'TIMEOUT';
        openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
        trades.push(openTrade);
        equity *= (1 + openTrade.pnl);  // el NETO, no el bruto
        peakEquity = Math.max(peakEquity, equity);
        openTrade = null;
        continue;
      }
    }

    // Si no hay trade abierto, buscar señal
    if (!openTrade) {
      // Check max drawdown circuit breaker
      const ddCheck = checkMaxDrawdown(equity, peakEquity, 0.20); // 20% max DD
      if (ddCheck.breached) {
        console.log(`🛑 MAX DRAWDOWN ${ddCheck.ddPct}% — Trading pausado`);
        continue;
      }

      const window = allCandles.slice(0, i + 1);
      const tAhora = allCandles[i].time;
      // Ventana del TF mayor ALINEADA POR TIEMPO. Antes se escalaba por indice
      // (i * mayor.length / allCandles.length): con series de distinta longitud
      // (500 velas de 4h = 83 dias frente a 200 velas diarias = 200 dias) eso metia
      // velas del FUTURO en el analisis.
      const mayorWindow = mayorCandles ? mayorCandles.filter(v => v.time <= tAhora) : null;

      const velasPorTF = {};
      if (mayorWindow && mayorWindow.length >= 50) velasPorTF[parentTf] = mayorWindow;
      velasPorTF[tf] = window;

      // LA MISMA decision que toma el escaner en vivo.
      // ═══ Puerta 1: la hora (con la hora DE LA VELA, no la de ejecucion) ═══
      if (!checkTimeFilter(tAhora).ok) { filtrados.hora++; continue; }

      // ═══ Puerta 2: spread ═══
      if (!checkSpread(window).ok) { filtrados.spread++; continue; }

      const decision = decidirSenal({ velasPorTF, sym: symbol, umbralMin: UMBRAL_ESTRUCTURA, scoreMinimo: UMBRAL_ESTRUCTURA });
      motivos[decision.motivo] = (motivos[decision.motivo] || 0) + 1;

      if (decision.ok) {
        const ahoraMs = tAhora * 1000;

        // ═══ Puerta 3: invalidacion (el precio ya se fue de la zona) ═══
        const zona = decision.multiTF?.pullbackSetup?.zonePrice;
        if (zona) {
          const [bajo, alto] = String(zona).split('-').map(Number);
          if (!checkInvalidation(window, decision.direccion, { high: alto, low: bajo }).valid) {
            filtrados.invalidacion++; continue;
          }
        }

        // ═══ Puerta 4: anti-contradiccion ═══
        const previa = ultimaDir[symbol];
        if (previa && previa.dir !== decision.direccion && ahoraMs - previa.ms < ANTI_CONTRA_MS) {
          filtrados.contradiccion++; continue;
        }

        // ═══ Puerta 5: enfriamiento (la misma funcion que el escaner) ═══
        if (enEnfriamiento(ultimaAlerta, symbol, decision.direccion, ahoraMs, ENFRIAMIENTO_POR_DEFECTO_MS).bloqueado) {
          filtrados.enfriamiento++; continue;
        }
        ultimaAlerta[`${symbol}-${decision.direccion}`] = ahoraMs;
        ultimaDir[symbol]   = { dir: decision.direccion, ms: ahoraMs };
      }

      const sig = decision.ok ? {
        signal:       decision.direccion,
        score:        decision.score,
        quality:      decision.quality,
        reasons:      decision.reasons,
        // atr ABSOLUTO: decidirSenal lo da en porcentaje y el trailing lo multiplica
        // por el precio.
        atr:          (decision.atrPct / 100) * decision.entry,
        sl:           decision.sl,
        t1:           decision.t1,
        t2:           decision.t2,
        regime:       decision.regimen ? { regime: decision.regimen } : null,
        mlConfidence: null,
        fib:          null,
      } : null;

      if (sig) {
        // Track stats
        if (sig.regimeBlocked) { regimeBlocked++; continue; }
        if (sig.mlFiltered) { mlFiltered++; continue; }
        if (sig.regime) {
          if (sig.regime.regime === 'trending') regimeStats.trending++;
          else if (sig.regime.regime === 'ranging') regimeStats.ranging++;
          else if (sig.regime.regime === 'volatile') regimeStats.volatile++;
        }
        if (sig.mlConfidence != null) {
          STATE.ml.total++;
          STATE.ml.confidence += sig.mlConfidence;
        }

        signalsFound++;
        const entryCandle = allCandles[i + ENTRY_OFFSET] || allCandles[i];
        if (!entryCandle) continue;

        const entryPrice = entryCandle.open * (1 + (sig.signal === 'LONG' ? SLIPPAGE : -SLIPPAGE));
        const atr = sig.atr || (sig.rules?.atr) || 0;

        // Los niveles son los que dio la decision, es decir LOS MISMOS que iria a
        // decir la alerta. Se entra en la apertura siguiente; esa diferencia es el
        // deslizamiento, ya modelado.
        const sl = sig.sl, t1 = sig.t1, t2 = sig.t2;

        // ── POSITION SIZING ────────────────────────────────────
        const wins = trades.filter(t => t.result === 'WIN');
        const losses = trades.filter(t => t.result === 'LOSS');
        const wr = wins.length / Math.max(1, trades.length);
        const avgWin = wins.length ? wins.reduce((a, t) => a + (t.pnl || 0), 0) / wins.length : 0.01;
        const avgLoss = losses.length ? Math.abs(losses.reduce((a, t) => a + (t.pnl || 0), 0) / losses.length) : 0.01;
        const kelly = kellyFraction(wr, avgWin, avgLoss);
        const posSize = calcPositionSize(equity, kelly, sig.mlConfidence, sig.regime?.regime);

        openTrade = {
          sym: symbol, tf,
          muestra: entryCandle.time <= corteMuestra ? 'dentro' : 'fuera',
          signal: sig.signal,
          score: sig.score,
          entryPrice, sl, t1, t2,
          entryTime: entryCandle.time,
          atr,
          divergence: sig.divergence,
          rules: sig.rules,
          regime: sig.regime?.regime || 'unknown',
          mlConfidence: sig.mlConfidence || null,
          kellyPct: posSize.riskPct,
          riskAmount: posSize.riskAmount,
          trailingStop: null,
          exitPrice: null, exitTime: null,
          result: null, pnl: null, exitReason: null,
        };
      }
    }
    } catch (e) {
      // Antes era un catch vacio: se tragaba el ReferenceError de 'regime' y el
      // backtester reportaba "0 trades" como si no hubiera oportunidades.
      erroresVela++;
      if (!primerError) primerError = `${e.name}: ${e.message}`;
    }
  }

  // Cerrar trade abierto al final
  if (openTrade) {
    openTrade.exitPrice = allCandles[allCandles.length - 1].close;
    openTrade.exitTime = allCandles[allCandles.length - 1].time;
    const pnl = openTrade.signal === 'LONG'
      ? (openTrade.exitPrice - openTrade.entryPrice) / openTrade.entryPrice
      : (openTrade.entryPrice - openTrade.exitPrice) / openTrade.entryPrice;
    openTrade.pnl = pnl;
    openTrade.result = pnl > 0 ? 'WIN' : 'LOSS';
    openTrade.exitReason = 'END';
    openTrade.pnl -= COSTO_IDA_VUELTA;  // comision ida y vuelta
          // El resultado lo decide el dinero, no el tipo de salida: las salidas por
          // trailing stop estaban marcadas WIN aunque cerraran por debajo de la entrada.
          openTrade.result = openTrade.pnl > 0 ? 'WIN' : 'LOSS';
    trades.push(openTrade);
  }

  console.log(`\n📊 Resumen:`);
  console.log(`   Señales encontradas: ${signalsFound}`);
  console.log(`   ML filtradas: ${mlFiltered}`);
  console.log(`   Regime bloqueadas: ${regimeBlocked}`);
  console.log(`   Trades ejecutados: ${trades.length}`);
  console.log(`   Umbral exigido: ${UMBRAL_ESTRUCTURA}/100 (el mismo que en vivo)`);
  const porMotivo = Object.entries(motivos).sort((a, b) => b[1] - a[1]);
  if (porMotivo.length) {
    console.log(`   Barras por motivo: ${porMotivo.map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  const totalFiltrado = Object.values(filtrados).reduce((a, b) => a + b, 0);
  if (totalFiltrado) {
    console.log(`   Puertas de produccion: ${Object.entries(filtrados).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  if (erroresVela) {
    console.log(`   ⚠️  Velas con error: ${erroresVela} — primero: ${primerError}`);
  }

  const dentro = trades.filter(t => t.muestra === 'dentro');
  const fuera  = trades.filter(t => t.muestra === 'fuera');
  const resumen = (arr) => {
    if (!arr.length) return 'sin operaciones';
    const g = arr.filter(t => t.result === 'WIN').length;
    const neto = arr.reduce((a, t) => a + (t.pnl || 0), 0);
    return `${arr.length} ops, ${Math.round(g / arr.length * 100)}% aciertos, neto ${(neto * 100).toFixed(2)}%`;
  };
  console.log(`
⚖️  Muestra (costos ya descontados, ${(COSTO_IDA_VUELTA * 100).toFixed(1)}% ida y vuelta):`);
  console.log(`   Dentro de muestra (70% inicial): ${resumen(dentro)}`);
  console.log(`   FUERA de muestra  (30% final)  : ${resumen(fuera)}`);
  console.log(`   → solo la segunda linea dice algo sobre el futuro.`);

  return trades;
}

// ── CALCULAR MÉTRICAS v8.0 ──────────────────────────────────────
export function calcMetrics(trades) {
  if (!trades.length) return { total: 0, message: 'Sin trades generados' };

  const wins = trades.filter(t => t.result === 'WIN');
  const losses = trades.filter(t => t.result === 'LOSS');
  const winRate = Math.round(wins.length / trades.length * 100);

  const avgWin = wins.length ? wins.reduce((a, t) => a + (t.pnl || 0), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a, t) => a + (t.pnl || 0), 0) / losses.length) : 0;
  const profitFactor = avgLoss > 0 ? +(avgWin / avgLoss).toFixed(2) : avgWin > 0 ? 999.99 : 0;

  // Max drawdown
  let equity = 100, maxEquity = 100, maxDrawdown = 0;
  for (const t of trades) {
    equity *= (1 + (t.pnl || 0));
    if (equity > maxEquity) maxEquity = equity;
    const dd = (maxEquity - equity) / maxEquity * 100;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  // Sharpe ratio
  const returns = trades.map(t => t.pnl || 0);
  const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const stdDev = Math.sqrt(returns.reduce((a, r) => a + (r - avgReturn) ** 2, 0) / returns.length);
  const sharpe = stdDev > 0 ? +(avgReturn / stdDev).toFixed(2) : 0;

  // Por dirección
  const longs = trades.filter(t => t.signal === 'LONG');
  const shorts = trades.filter(t => t.signal === 'SHORT');
  const longWinRate = longs.length ? Math.round(longs.filter(t => t.result === 'WIN').length / longs.length * 100) : 0;
  const shortWinRate = shorts.length ? Math.round(shorts.filter(t => t.result === 'WIN').length / shorts.length * 100) : 0;

  // Por TF
  const byTF = {};
  for (const t of trades) {
    if (!byTF[t.tf]) byTF[t.tf] = { wins: 0, losses: 0, total: 0, pnl: 0 };
    byTF[t.tf].total++;
    byTF[t.tf].pnl += t.pnl || 0;
    if (t.result === 'WIN') byTF[t.tf].wins++;
    else byTF[t.tf].losses++;
  }

  // Por score range
  const byScore = {};
  for (const t of trades) {
    const bucket = t.score >= 9 ? '9-12' : t.score >= 7.5 ? '7.5-9' : '6-7.5';
    if (!byScore[bucket]) byScore[bucket] = { wins: 0, losses: 0, total: 0, pnl: 0 };
    byScore[bucket].total++;
    byScore[bucket].pnl += t.pnl || 0;
    if (t.result === 'WIN') byScore[bucket].wins++;
    else byScore[bucket].losses++;
  }

  // Por régimen
  const byRegime = {};
  for (const t of trades) {
    const r = t.regime || 'unknown';
    if (!byRegime[r]) byRegime[r] = { wins: 0, losses: 0, total: 0, pnl: 0 };
    byRegime[r].total++;
    byRegime[r].pnl += t.pnl || 0;
    if (t.result === 'WIN') byRegime[r].wins++;
    else byRegime[r].losses++;
  }

  // Por exit reason
  const byExit = {};
  for (const t of trades) {
    const r = t.exitReason || 'UNKNOWN';
    if (!byExit[r]) byExit[r] = { wins: 0, losses: 0, total: 0, pnl: 0 };
    byExit[r].total++;
    byExit[r].pnl += t.pnl || 0;
    if (t.result === 'WIN') byExit[r].wins++;
    else byExit[r].losses++;
  }

  // ML confidence stats
  const mlTrades = trades.filter(t => t.mlConfidence != null);
  const avgMLConf = mlTrades.length ? mlTrades.reduce((a, t) => a + t.mlConfidence, 0) / mlTrades.length : 0;

  return {
    total: trades.length,
    winRate,
    profitFactor,
    sharpe,
    maxDrawdown: +maxDrawdown.toFixed(1),
    totalPnl: +(trades.reduce((a, t) => a + (t.pnl || 0), 0) * 100).toFixed(2),
    avgWinPct: +(avgWin * 100).toFixed(2),
    avgLossPct: +(avgLoss * 100).toFixed(2),
    avgRR: avgLoss > 0 ? +(avgWin / avgLoss).toFixed(2) : 0,
    byDir: {
      LONG:  { total: longs.length,  winRate: longWinRate },
      SHORT: { total: shorts.length, winRate: shortWinRate },
    },
    byTF: Object.entries(byTF).map(([tf, d]) => ({
      tf, total: d.total, winRate: d.total ? Math.round(d.wins / d.total * 100) : 0,
      pnl: +(d.pnl * 100).toFixed(2),
    })),
    byScore: Object.entries(byScore).map(([range, d]) => ({
      range, total: d.total, winRate: d.total ? Math.round(d.wins / d.total * 100) : 0,
      pnl: +(d.pnl * 100).toFixed(2),
    })),
    byRegime: Object.entries(byRegime).map(([regime, d]) => ({
      regime, total: d.total, winRate: d.total ? Math.round(d.wins / d.total * 100) : 0,
      pnl: +(d.pnl * 100).toFixed(2),
    })),
    byExit: Object.entries(byExit).map(([reason, d]) => ({
      reason, total: d.total, winRate: d.total ? Math.round(d.wins / d.total * 100) : 0,
      pnl: +(d.pnl * 100).toFixed(2),
    })),
    mlStats: {
      totalMLTrades: mlTrades.length,
      avgConfidence: +(avgMLConf * 100).toFixed(1),
    },
    trades: trades.slice(-20).map(t => ({
      sym: t.sym, tf: t.tf, signal: t.signal,
      score: t.score, entry: +t.entryPrice.toFixed(4),
      exit: t.exitPrice ? +t.exitPrice.toFixed(4) : null,
      result: t.result,
      pnl: t.pnl ? +(t.pnl * 100).toFixed(2) + '%' : null,
      exitReason: t.exitReason,
      regime: t.regime,
      mlConf: t.mlConfidence ? +(t.mlConfidence * 100).toFixed(0) + '%' : null,
    })),
  };
}

// ── MAIN (solo se ejecuta si se llama directamente) ─────────────
const isMainModule = process.argv[1] && process.argv[1].includes('backtester');
if (isMainModule) {
const args = process.argv.slice(2);
const symbol = args[0] || 'BTCUSDT';
const tf     = args[1] || '1h';
const lookback = parseInt(args[2]) || 500;

try {
  const trades = await runBacktest(symbol, tf, lookback);
  const metrics = calcMetrics(trades);

  if (!metrics.total) {
    console.log(`\n⚠️  Sin trades generados.`);
    process.exit(0);
  }

  // ── MONTE CARLO SIMULATION ──────────────────────────────────
  console.log(`\n🎰 Ejecutando Monte Carlo (10,000 iteraciones)...`);
  const mc = monteCarloSimulation(trades, { iterations: 10000, capital: 10000 });
  const robustness = robustnessScore(mc);
  const MIN_OPS_MC = 30;
  if (trades.length < MIN_OPS_MC) {
    console.log(`⚠️  Monte Carlo: ${trades.length} operaciones (<${MIN_OPS_MC}) — muestra insuficiente, la robustez NO es interpretable
`);
  } else {
    console.log(`✅ Monte Carlo completado — Robustez: ${robustness}/100
`);
  }
  // ── RISK REPORT ─────────────────────────────────────────────
  const riskReport = generateRiskReport(trades, 10000);

  // Guardar resultado
  const outDir = join(__dirname, '..', 'data');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `backtest-${symbol}-${tf}.json`);
  const fullReport = {
    metrics,
    monteCarlo: mc,
    robustness,
    riskReport,
    timestamp: new Date().toISOString(),
  };
  writeFileSync(outPath, JSON.stringify(fullReport, null, 2), 'utf8');

  // Imprimir resumen
  console.log(`${'═'.repeat(60)}`);
  console.log(`  RESULTADOS v8.0 — ${symbol} ${tf}`);
  console.log(`${'═'.repeat(60)}`);
  console.log(`  Total trades:    ${metrics.total}`);
  console.log(`  Win rate:        ${metrics.winRate}%`);
  console.log(`  Profit factor:   ${metrics.profitFactor}`);
  console.log(`  Sharpe ratio:    ${metrics.sharpe}`);
  console.log(`  Max drawdown:    ${metrics.maxDrawdown}%`);
  console.log(`  P&L total:       ${metrics.totalPnl}%`);
  console.log(`  R:R promedio:    ${metrics.avgRR}`);
  console.log(`  Win promedio:    ${metrics.avgWinPct}%`);
  console.log(`  Loss promedio:   ${metrics.avgLossPct}%`);
  console.log(`${'─'.repeat(60)}`);
  console.log(`  LONG:  ${metrics.byDir?.LONG?.total || 0} trades, ${metrics.byDir?.LONG?.winRate || 0}% WR`);
  console.log(`  SHORT: ${metrics.byDir?.SHORT?.total || 0} trades, ${metrics.byDir?.SHORT?.winRate || 0}% WR`);
  console.log(`${'─'.repeat(60)}`);

  if (metrics.byRegime?.length) {
    console.log(`\n  Por Régimen:`);
    for (const r of metrics.byRegime)
      console.log(`    ${r.regime.padEnd(12)}: ${r.total} trades, ${r.winRate}% WR, P&L ${r.pnl}%`);
  }

  if (metrics.byExit?.length) {
    console.log(`\n  Por Exit Reason:`);
    for (const r of metrics.byExit)
      console.log(`    ${r.reason.padEnd(12)}: ${r.total} trades, ${r.winRate}% WR, P&L ${r.pnl}%`);
  }

  if (metrics.mlStats?.totalMLTrades > 0) {
    console.log(`\n  ML Stats: ${metrics.mlStats.totalMLTrades} trades, avg confidence ${metrics.mlStats.avgConfidence}%`);
  }

  if (trades.length < 30) {
    console.log(`
  ⚠️  Monte Carlo: ${trades.length} ops (<30), robustez NO interpretable`);
  } else {
    console.log(`\n  🎰 Monte Carlo: Robustez ${robustness}/100`);
  }
  if (mc) {
    console.log(`     Prob. Loss: ${mc.probabilityOfLoss}% | Prob. Ruin: ${mc.probabilityOfRuin}%`);
    console.log(`     Worst DD: ${mc.worstDrawdown}% | Median Return: ${mc.medianReturn}%`);
  }

  console.log(`\n  Últimos 10 trades:`);
  for (const t of metrics.trades.slice(-10)) {
    const icon = t.result === 'WIN' ? '✅' : '❌';
    const regime = t.regime ? `[${t.regime}]` : '';
    const ml = t.mlConf ? `(ML:${t.mlConf})` : '';
    console.log(`    ${icon} ${t.signal} ${t.sym} ${t.tf} Score=${t.score} ${regime} ${ml} Entry=${t.entry} Exit=${t.exit} P&L=${t.pnl} (${t.exitReason})`);
  }

  console.log(`\n📊 Resultado guardado en: ${outPath}\n`);
  } catch (e) {
    console.error(`❌ Error: ${e.message}`);
    console.error(e.stack);
    process.exit(1);
  }
} // end isMainModule
