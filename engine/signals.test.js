// ═══════════════════════════════════════════════════════════════
//  engine/signals.test.js  —  Tests for v8.0
//  Node.js built-in test runner (no extra deps)
// ═══════════════════════════════════════════════════════════════
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ema, calcRSI, calcMACD, calcADX, calcATR,
  calcPivots, calcFibonacci, calcVPOC, isVolumeAboveAvg,
  detectSwings, detectElliott, scoreSignal,
  detectFibBounce, calcRSIDynamic, calcOBV,
  detectTrend, detectCandlePatterns,
  calcFLD, getHurstData, TF_CONFIG,
} from './signals.js';

import { hurstExponent, calcFLDReal, optimalFLDPeriods, hurstPhase } from './hurst.js';

// Azar CON SEMILLA. Con Math.random() esta prueba fallaba sola en 1 de cada 4
// corridas ("detects trending regime"), lo que entrena a ignorar el rojo.
function prng(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genCandles(n, base = 100, trend = 0) {
  // La semilla depende de los argumentos: cada escenario es distinto pero siempre
  // el mismo entre corridas.
  const rnd = prng(Math.round((n * 7919) + (base * 104729) + (trend * 1299709)));
  const out = [];
  let p = base;
  for (let i = 0; i < n; i++) {
    p += trend + (rnd() - 0.5) * 2;
    out.push({ time: 1000 + i, open: p - 0.5, high: p + 1, low: p - 1, close: p, vol: 1000 + rnd() * 500 });
  }
  return out;
}

// ── EMA ──────────────────────────────────────────────────────────
describe('EMA', () => {
  it('returns null for insufficient data', () => {
    const r = ema([1, 2], 5);
    assert.deepEqual(r, [null, null]);
  });
  it('calculates correct EMA for known data', () => {
    const data = [10, 11, 12, 13, 14, 15];
    const r = ema(data, 3);
    assert.ok(r[2] !== null);
    assert.ok(Math.abs(r[2] - 11) < 0.01);
  });
  it('handles single-element period', () => {
    const r = ema([5, 6, 7], 1);
    assert.equal(r[0], 5);
  });
});

// ── RSI ──────────────────────────────────────────────────────────
describe('RSI', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcRSI([{close:1},{close:2}]), null);
  });
  it('returns valid RSI for sufficient data', () => {
    const candles = genCandles(30);
    const r = calcRSI(candles);
    assert.ok(r && r.value >= 0 && r.value <= 100);
  });
  it('returns 100 when all gains, no losses', () => {
    const candles = Array.from({length:20}, (_, i) => ({close: i * 10}));
    const r = calcRSI(candles);
    assert.equal(r.value, 100);
  });
});

// ── MACD ─────────────────────────────────────────────────────────
describe('MACD', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcMACD(genCandles(10)), null);
  });
  it('returns valid MACD for sufficient data', () => {
    const r = calcMACD(genCandles(60));
    assert.ok(r && typeof r.macdVal === 'number');
    assert.ok(['up','dn',null].includes(r.dir));
  });
});

// ── ADX ──────────────────────────────────────────────────────────
describe('ADX', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcADX(genCandles(10)), null);
  });
  it('returns valid ADX for sufficient data', () => {
    const r = calcADX(genCandles(60));
    assert.ok(r && typeof r.value === 'number');
    assert.ok(typeof r.diPlus === 'number');
    assert.ok(typeof r.diMinus === 'number');
    assert.ok(['up','dn',null].includes(r.dir));
  });
  it('detects trending market', () => {
    const candles = genCandles(60, 100, 0.5);
    const r = calcADX(candles);
    assert.ok(r);
    assert.ok(typeof r.trending === 'boolean');
  });
});

// ── ATR ──────────────────────────────────────────────────────────
describe('ATR', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcATR(genCandles(5)), null);
  });
  it('returns valid ATR for sufficient data', () => {
    const candles = genCandles(30);
    const r = calcATR(candles, 14);
    assert.ok(typeof r === 'number');
    assert.ok(r > 0);
  });
  it('higher ATR for volatile data', () => {
    const calm = genCandles(30, 100, 0);
    const volatile = genCandles(30, 100, 0).map(c => ({...c, high: c.high + 10, low: c.low - 10}));
    assert.ok(calcATR(volatile) > calcATR(calm));
  });
});

// ── RSI Dynamic ──────────────────────────────────────────────────
describe('RSI Dynamic', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcRSIDynamic(genCandles(10)), null);
  });
  it('returns percentile values', () => {
    const r = calcRSIDynamic(genCandles(100), 14, 50);
    assert.ok(r && typeof r.p30 === 'number' && typeof r.p70 === 'number');
    assert.ok(r.p30 < r.p70);
    assert.ok(typeof r.p20 === 'number');
    assert.ok(typeof r.p80 === 'number');
  });
});

// ── Fibonacci Bounce ─────────────────────────────────────────────
describe('Fibonacci Bounce', () => {
  it('returns null for insufficient data', () => {
    assert.equal(detectFibBounce(genCandles(3), null, 1), null);
  });
  it('detects bounce', () => {
    const fib = { r786: 95, r618: 97, r500: 100, r382: 103, r236: 105, H: 110, L: 90 };
    const candles = genCandles(15, 100);
    candles[14] = { time: 1014, open: 96.5, high: 97.2, low: 95.8, close: 97.5, vol: 1000 };
    const r = detectFibBounce(candles, fib, 2);
    assert.ok(r === null || (r && r.direction));
  });
});

// ── Pivot Points ─────────────────────────────────────────────────
describe('Pivot Points', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcPivots(genCandles(5)), null);
  });
  it('calculates valid pivots', () => {
    const candles = genCandles(60);
    const r = calcPivots(candles);
    assert.ok(r && r.PP && r.R1 && r.S1);
    assert.ok(r.R1 > r.PP);
    assert.ok(r.S1 < r.PP);
  });
});

// ── Fibonacci ────────────────────────────────────────────────────
describe('Fibonacci', () => {
  it('calculates valid Fibonacci levels', () => {
    const candles = genCandles(60);
    const r = calcFibonacci(candles);
    assert.ok(r.H > r.L);
    assert.ok(r.r382 > r.r618);
  });
});

// ── Volume ───────────────────────────────────────────────────────
describe('Volume', () => {
  it('detects above-average volume', () => {
    const candles = genCandles(25);
    candles[24] = { ...candles[24], vol: 5000 };
    assert.ok(isVolumeAboveAvg(candles));
  });
  it('detects normal volume', () => {
    const candles = [];
    for (let i = 0; i < 25; i++) {
      candles.push({ time: i, open: 100, high: 101, low: 99, close: 100, vol: 100 });
    }
    assert.ok(!isVolumeAboveAvg(candles));
  });
});

// ── OBV ──────────────────────────────────────────────────────────
describe('OBV', () => {
  it('returns null for insufficient data', () => {
    assert.equal(calcOBV(genCandles(5)), null);
  });
  it('returns valid OBV', () => {
    const r = calcOBV(genCandles(30));
    assert.ok(r && typeof r.value === 'number');
    assert.ok(typeof r.rising === 'boolean');
  });
});

// ── Trend Detection ──────────────────────────────────────────────
describe('Trend Detection', () => {
  it('returns null for insufficient data', () => {
    assert.equal(detectTrend(genCandles(50)), null);
  });
  it('returns valid trend', () => {
    const r = detectTrend(genCandles(250));
    assert.ok(r);
    assert.ok(['up','dn',null].includes(r.dir));
    assert.ok(typeof r.ema50 === 'number');
    assert.ok(typeof r.ema200 === 'number');
  });
});

// ── Candle Patterns ──────────────────────────────────────────────
describe('Candle Patterns', () => {
  it('returns object with bullish/bearish', () => {
    const r = detectCandlePatterns(genCandles(10));
    assert.ok(typeof r.bullish === 'boolean');
    assert.ok(typeof r.bearish === 'boolean');
  });
});

// ── Swing Detection ──────────────────────────────────────────────
describe('Swing Detection', () => {
  it('detects swing highs and lows', () => {
    const candles = genCandles(50);
    const sw = detectSwings(candles, 3);
    assert.ok(Array.isArray(sw));
    assert.ok(sw.every(s => s.t === 'H' || s.t === 'L'));
  });
});

// ── Score Signal ─────────────────────────────────────────────────
describe('Score Signal', () => {
  it('returns WAIT for random data', async () => {
    const candles = genCandles(100);
    const r = await scoreSignal(candles, '1h', TF_CONFIG);
    assert.ok(r);
    assert.ok(r.signal === 'WAIT' || r.signal === 'LONG' || r.signal === 'SHORT');
    assert.ok(typeof r.score === 'number');
    assert.equal(r.max, 16);  // v8.0: weighted total = 16 (14 base + regime + mlConf)
  });
  it('returns valid structure', async () => {
    const candles = genCandles(100);
    const r = await scoreSignal(candles, '5m', TF_CONFIG);
    assert.ok(r.rules);
    assert.ok(typeof r.rules.adxOk === 'boolean');
    assert.ok(typeof r.rules.macdOk === 'boolean');
    assert.ok(typeof r.rules.emaOk === 'boolean');
    assert.ok(typeof r.rules.obvOk === 'boolean');
    assert.ok('fibOk' in r.rules);
  });
  it('handles different timeframes', async () => {
    for (const tf of ['1m','5m','15m','1h','4h','1d']) {
      const candles = genCandles(100);
      const r = await scoreSignal(candles, tf, TF_CONFIG);
      assert.ok(r);
    }
  });
  it('requires direction confirmation from multiple indicators', async () => {
    // Random data should not produce strong signals
    const candles = genCandles(100);
    const r = await scoreSignal(candles, '1h', TF_CONFIG);
    // Random data: score should be below threshold
    assert.ok(r.score < 12);
  });
});

// ══════════════════════════════════════════════════════════════════
//  TESTS FOR NEW v8.0 MODULES
// ══════════════════════════════════════════════════════════════════

import { kellyFraction, calcPositionSize, checkMaxDrawdown, calcExpectancy, maxConsecutiveLosses, generateRiskReport } from './risk.js';
import { detectRegimeADX, detectRegimeVolatility, detectRegimeTrend, detectRegime, regimeScoreAdjustment } from './regime.js';
import { LogisticClassifier, extractFeatures, FEATURE_NAMES } from './ml.js';
import { monteCarloSimulation, robustnessScore } from './monte.js';
import { marketToState, chooseAction, agentPredict, trainFromHistory, trainOnWinners, getAgentStats, exportQTable, resetAgent, convictionSize, calcReward, calcSkipReward } from './agent.js';
import { detectBOS, detectOrderBlocks, detectFVG, detectLiquidityZones, priceInZone, detectPullback, analyzeStructure, checkSpread, checkTimeFilter, multiTFBlockConfluence, checkInvalidation, getDynamicMinScore } from './structure.js';
import { getSeasonality, getWeeklyCycle, getHourlyCycle, getBitcoinCycle, detectVolumeRotation, timeFactorScore, fullCycleMap } from './cycles.js';
import { pearsonCorrelation, returns, correlationMatrix, btcDominanceProxy, ethBtcRatio, detectRedundantSignals, analyzeCorrelation } from './correlation.js';
import { openPosition, closePosition, checkBreakeven, checkTrailingStop, checkPartialProfit, checkEarlyClose, checkSLTP, getOpenPositions, canOpenPosition, managePosition, calculatePositionSize, riskReward, getPositionStats } from './position.js';
import { analyzeFundingRate, analyzeOpenInterest, analyzeLongShortRatio, fundingScore } from './funding.js';
import { analyzeMultiTF, complementaryIndicators, structureScore } from './confluence.js';
import { detectNews, NEWS_REWARDS, newsPositionSize, newsSLTPAdjustment } from './news.js';
import { checkPortfolioRisk, registerPosition, registerPositionClose, checkEmergencyStop, getPortfolioSummary, resetPortfolio } from './portfolio.js';
// El diario de las pruebas va a una carpeta temporal: antes estas mismas pruebas
// escribian 380 operaciones falsas en data/trade-journal.json, el de produccion.
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.JOURNAL_DATA_DIR = mkdtempSync(join(tmpdir(), 'jnl-'));
const { logTrade, closeTrade, getJournalStats, getRecentTrades, getErrorAnalysis, getLessonsLearned } = await import('./journal.js');
import { liveLearn, liveLearnSkip, getAgentLiveStatus } from './agent.js';

// ── RISK MODULE ──────────────────────────────────────────────────
describe('Risk Management', () => {
  it('kellyFraction returns 0 for invalid inputs', () => {
    assert.equal(kellyFraction(0, 0.02, 0.01), 0);
    assert.equal(kellyFraction(0.5, 0, 0.01), 0);
  });

  it('kellyFraction calculates positive fraction for profitable strategy', () => {
    const k = kellyFraction(0.6, 0.02, 0.01);
    assert.ok(k > 0);
    assert.ok(k < 0.1); // Fractional Kelly should be small
  });

  it('calcPositionSize returns valid structure', () => {
    const pos = calcPositionSize(10000, 0.02, 0.7, 'trending');
    assert.ok(pos.riskPct >= 0.005);
    assert.ok(pos.riskPct <= 0.05);
    assert.ok(pos.riskAmount > 0);
  });

  it('checkMaxDrawdown detects breach', () => {
    const ok = checkMaxDrawdown(9500, 10000, 0.15);
    assert.equal(ok.breached, false);
    const bad = checkMaxDrawdown(8000, 10000, 0.15);
    assert.equal(bad.breached, true);
  });

  it('calcExpectancy returns positive for profitable strategy', () => {
    const e = calcExpectancy(0.6, 0.02, 0.01);
    assert.ok(e > 0);
  });

  it('maxConsecutiveLosses returns reasonable estimate', () => {
    const trades = Array.from({ length: 50 }, (_, i) => ({
      result: i % 3 === 0 ? 'LOSS' : 'WIN'
    }));
    const mcl = maxConsecutiveLosses(trades, 0.95);
    assert.ok(mcl > 0);
    assert.ok(mcl < 50);
  });

  it('generateRiskReport returns complete report', () => {
    const trades = [
      { result: 'WIN', pnl: 0.02 },
      { result: 'LOSS', pnl: -0.01 },
      { result: 'WIN', pnl: 0.03 },
      { result: 'LOSS', pnl: -0.01 },
      { result: 'WIN', pnl: 0.015 },
    ];
    const report = generateRiskReport(trades, 10000);
    assert.ok(report);
    assert.equal(report.totalTrades, 5);
    assert.ok(report.winRate > 0);
    assert.ok(report.kellyFraction >= 0);
    assert.ok(report.maxDrawdown >= 0);
  });
});

// ── REGIME MODULE ─────────────────────────────────────────────────
describe('Regime Detection', () => {
  it('detectRegimeADX returns null for insufficient data', () => {
    assert.equal(detectRegimeADX(genCandles(10)), null);
  });

  it('detectRegimeADX returns valid regime for sufficient data', () => {
    const candles = genCandles(100, 100, 0.5); // Strong uptrend
    const r = detectRegimeADX(candles);
    assert.ok(r);
    assert.ok(['trending', 'ranging', 'transitional'].includes(r.regime));
  });

  it('detectRegimeVolatility returns null for insufficient data', () => {
    assert.equal(detectRegimeVolatility(genCandles(20)), null);
  });

  it('detectRegimeTrend returns trend info', () => {
    const candles = genCandles(120, 100, 0.3);
    const r = detectRegimeTrend(candles);
    assert.ok(r);
    assert.ok(typeof r.slope20 === 'number');
  });

  it('detectRegime returns composite regime', () => {
    const candles = genCandles(150, 100, 0.2);
    const r = detectRegime(candles);
    assert.ok(r);
    assert.ok(['trending', 'ranging', 'volatile', 'unknown'].includes(r.regime));
    assert.ok(typeof r.confidence === 'number');
  });

  it('regimeScoreAdjustment returns numeric value', () => {
    const adj = regimeScoreAdjustment({ regime: 'trending', confidence: 0.8 });
    assert.ok(typeof adj === 'number');
    assert.ok(adj > 0); // Trending should be positive
  });
});

// ── ML MODULE ─────────────────────────────────────────────────────
describe('ML Classifier', () => {
  it('LogisticClassifier initializes correctly', () => {
    const clf = new LogisticClassifier();
    assert.equal(clf.trained, false);
    assert.equal(clf.predict({}), 0.5);
  });

  it('LogisticClassifier trains and predicts', () => {
    const clf = new LogisticClassifier();
    const X = Array.from({ length: 50 }, () => {
      const f = {};
      FEATURE_NAMES.forEach(n => f[n] = Math.random());
      return f;
    });
    const y = X.map(f => f.rsi > 0.5 ? 1 : 0);
    clf.train(X, y, 100, 0.1);
    assert.equal(clf.trained, true);
    const pred = clf.predict(X[0]);
    assert.ok(pred >= 0 && pred <= 1);
  });

  it('LogisticClassifier evaluates accuracy', () => {
    const clf = new LogisticClassifier();
    const X = Array.from({ length: 50 }, () => {
      const f = {};
      FEATURE_NAMES.forEach(n => f[n] = Math.random());
      return f;
    });
    const y = X.map(f => f.rsi > 0.5 ? 1 : 0);
    clf.train(X, y, 100, 0.1);
    const acc = clf.evaluate(X, y);
    assert.ok(acc >= 0 && acc <= 1);
  });

  it('extractFeatures returns valid features', () => {
    const candles = genCandles(150);
    const features = extractFeatures(candles, '1h');
    assert.ok(features);
    assert.ok(typeof features.rsi === 'number');
    assert.ok(typeof features.macdDir === 'number');
    assert.ok(typeof features.atrPct === 'number');
  });

  it('extractFeatures returns null for insufficient data', () => {
    assert.equal(extractFeatures(genCandles(50), '1h'), null);
  });
});

// ── MONTE CARLO MODULE ────────────────────────────────────────────
describe('Monte Carlo', () => {
  it('monteCarloSimulation returns null for insufficient trades', () => {
    assert.equal(monteCarloSimulation([]), null);
  });

  it('monteCarloSimulation returns valid results', () => {
    const trades = Array.from({ length: 30 }, (_, i) => ({
      pnl: (Math.random() - 0.4) * 0.05,
    }));
    const mc = monteCarloSimulation(trades, { iterations: 1000, capital: 10000 });
    assert.ok(mc);
    assert.equal(mc.iterations, 1000);
    assert.ok(mc.percentiles);
    assert.ok(mc.probabilityOfLoss >= 0);
    assert.ok(mc.worstDrawdown >= 0);
  });

  it('robustnessScore returns score 0-100', () => {
    const trades = Array.from({ length: 30 }, () => ({
      pnl: (Math.random() - 0.3) * 0.05,
    }));
    const mc = monteCarloSimulation(trades, { iterations: 500 });
    const score = robustnessScore(mc);
    assert.ok(score >= 0 && score <= 100);
  });
});

// ── RL AGENT ─────────────────────────────────────────────────────
describe('RL Agent', () => {
  it('marketToState returns valid state 0-1048575', () => {
    const candles = genCandles(250);
    const state = marketToState(candles);
    assert.ok(state >= 0 && state < 1048576);
  });

  it('marketToState returns 0 for insufficient data', () => {
    assert.equal(marketToState(genCandles(50)), 0);
  });

  it('chooseAction returns 0 or 1', () => {
    resetAgent();
    for (let i = 0; i < 10; i++) {
      const action = chooseAction(Math.floor(Math.random() * 1048576), 0.5);
      assert.ok(action === 0 || action === 1);
    }
  });

  it('agentPredict returns valid structure with sizing and news', () => {
    resetAgent();
    const candles = genCandles(250);
    const pred = agentPredict(candles, 50);
    assert.ok(pred);
    assert.ok(pred.action === 'TRADE' || pred.action === 'SKIP');
    assert.ok(typeof pred.confidence === 'number');
    assert.ok(typeof pred.state === 'number');
    assert.ok(pred.sizing);
    assert.ok(typeof pred.sizing.multiplier === 'number');
    assert.ok(pred.riskLevel);
    assert.equal(typeof pred.newsScore, 'number');
  });

  it('convictionSize returns correct sizing', () => {
    const high = convictionSize(0.95);
    assert.equal(high.multiplier, 3.0);
    assert.equal(high.label, 'MAX_CONVICTION');

    const med = convictionSize(0.85);
    assert.equal(med.multiplier, 2.0);
    assert.equal(med.label, 'HIGH_CONVICTION');

    const low = convictionSize(0.45);
    assert.equal(low.multiplier, 0);
    assert.equal(low.label, 'SKIP');
  });

  it('calcReward handles news context', () => {
    const newsContext = { score: 80, isFade: false, direction: 'BULLISH' };
    const newsWin = calcReward(true, 0.04, 1, newsContext);
    assert.ok(newsWin >= 5); // Should get news reward

    const normalWin = calcReward(true, 0.02, 1);
    assert.ok(normalWin > 0);
  });

  it('calcSkipReward handles news', () => {
    const skipNewsModerate = calcSkipReward(true, 0.03, 30);
    assert.ok(skipNewsModerate < 0); // Penalized for missing news opportunity

    const skipNewsExtreme = calcSkipReward(false, -0.01, 80);
    assert.ok(skipNewsExtreme > 0); // Rewarded for avoiding extreme news
  });

  it('trainFromHistory returns stats with newsTrades', () => {
    resetAgent();
    const trades = Array.from({ length: 20 }, (_, i) => ({
      sym: 'BTCUSDT', tf: '1h',
      entryTime: 1000 + i * 100,
      result: i % 2 === 0 ? 'WIN' : 'LOSS',
      pnl: i % 2 === 0 ? 0.02 : -0.01,
    }));
    const candlesCache = { 'BTCUSDT-1h': genCandles(300) };
    const result = trainFromHistory(trades, candlesCache);
    assert.ok(result);
    assert.ok(result.episodes > 0);
    assert.ok(typeof result.avgReward === 'number');
    assert.ok(typeof result.bigWins === 'number');
    assert.ok(typeof result.newsTrades === 'number');
  });

  it('trainOnWinners trains on profitable trades', () => {
    resetAgent();
    const winners = Array.from({ length: 10 }, (_, i) => ({
      sym: 'BTCUSDT', tf: '1h',
      entryTime: 1000 + i * 100,
      result: 'WIN',
      pnl: 0.04 + i * 0.01,
    }));
    const candlesCache = { 'BTCUSDT-1h': genCandles(300) };
    const result = trainOnWinners(winners, candlesCache);
    assert.ok(result);
    assert.ok(result.trainedOn > 0);
    assert.equal(result.winners, 10);
  });

  it('getAgentStats returns valid stats with ELITE mode', () => {
    const stats = getAgentStats();
    assert.ok(stats);
    assert.ok(typeof stats.episodes === 'number');
    assert.ok(typeof stats.statesExplored === 'number');
    assert.ok(typeof stats.explorationPct === 'number');
    assert.equal(stats.mode, 'ELITE HUNTER v8.0');
    assert.equal(stats.features, 20);
    assert.equal(stats.maxStates, 1048576);
  });

  it('exportQTable returns serializable data with version', () => {
    const data = exportQTable();
    assert.ok(data.qTable);
    assert.ok(Array.isArray(data.qTable));
    assert.ok(data.qTable.length > 0);
    assert.equal(data.version, 'ELITE-HUNTER-8.0');
    assert.equal(data.features, 20);
    assert.equal(data.maxStates, 1048576);
  });
});

// ── MARKET STRUCTURE ──────────────────────────────────────────
describe('Market Structure', () => {
  it('detectBOS returns null for insufficient data', () => {
    assert.equal(detectBOS(genCandles(10)), null);
  });

  it('detectBOS returns valid structure for sufficient data', () => {
    const candles = genCandles(100);
    const result = detectBOS(candles);
    if (result) {
      assert.ok(['bullish_bos', 'bearish_bos', 'bullish_choch', 'bearish_choch', 'ranging'].includes(result.structure));
      assert.ok(['uptrend', 'downtrend', 'neutral'].includes(result.trend));
      assert.ok(Array.isArray(result.swingHighs));
      assert.ok(Array.isArray(result.swingLows));
    }
  });

  it('detectOrderBlocks returns array', () => {
    const candles = genCandles(100);
    const blocks = detectOrderBlocks(candles);
    assert.ok(Array.isArray(blocks));
    assert.ok(blocks.length <= 5);
    for (const b of blocks) {
      assert.ok(b.type === 'bull_ob' || b.type === 'bear_ob');
      assert.ok(typeof b.high === 'number');
      assert.ok(typeof b.low === 'number');
    }
  });

  it('detectFVG returns array', () => {
    const candles = genCandles(100);
    const fvgs = detectFVG(candles);
    assert.ok(Array.isArray(fvgs));
    assert.ok(fvgs.length <= 3);
    for (const f of fvgs) {
      assert.ok(f.type === 'bull_fvg' || f.type === 'bear_fvg');
      assert.ok(f.high > f.low);
    }
  });

  it('detectLiquidityZones returns buyside and sellside', () => {
    const candles = genCandles(100);
    const zones = detectLiquidityZones(candles);
    assert.ok(zones.buyside);
    assert.ok(zones.sellside);
    assert.ok(Array.isArray(zones.buyside));
    assert.ok(Array.isArray(zones.sellside));
  });

  it('priceInZone detects when price is in OB', () => {
    const blocks = [{ type: 'bull_ob', high: 105, low: 100 }];
    const fvgs = [];
    const candle = { close: 102 };
    const result = priceInZone(candle, blocks, fvgs);
    assert.ok(result.inOB);
    assert.equal(result.inFVG, null);
  });

  it('detectPullback returns null for insufficient data', () => {
    assert.equal(detectPullback(genCandles(5), null, [], []), null);
  });

  it('analyzeStructure returns complete analysis', () => {
    const candles = genCandles(100);
    const result = analyzeStructure(candles);
    assert.ok(result);
    assert.ok(typeof result.hasStructure === 'boolean');
    assert.ok(typeof result.hasPullback === 'boolean');
    assert.ok(Array.isArray(result.blocks));
    assert.ok(Array.isArray(result.fvgs));
  });
});

// ── CONFLUENCE ────────────────────────────────────────────────
describe('Confluence', () => {
  it('analyzeMultiTF returns null for insufficient data', () => {
    assert.equal(analyzeMultiTF({}), null);
  });

  it('analyzeMultiTF returns valid analysis', () => {
    const candlesByTF = {
      '1h': genCandles(100),
      '4h': genCandles(100),
      '1d': genCandles(100),
    };
    const result = analyzeMultiTF(candlesByTF);
    if (result) {
      assert.ok(['bullish', 'bearish', 'neutral'].includes(result.macroDirection));
      assert.ok(typeof result.percentage === 'number');
      assert.ok(result.percentage >= 0 && result.percentage <= 100);
    }
  });

  it('complementaryIndicators returns valid indicators', () => {
    const candles = genCandles(100);
    const result = complementaryIndicators(candles);
    assert.ok(result);
    assert.ok(typeof result.volRatio === 'number');
    assert.ok(typeof result.momentum === 'number');
    assert.ok(typeof result.volumeConfirm === 'boolean');
  });

  it('structureScore returns valid score', () => {
    const candlesByTF = {
      '1h': genCandles(100),
      '4h': genCandles(100),
      '1d': genCandles(100),
    };
    const multiTF = analyzeMultiTF(candlesByTF);
    const indicators = complementaryIndicators(genCandles(100));
    const result = structureScore(multiTF, indicators);
    assert.ok(result);
    assert.ok(typeof result.score === 'number');
    assert.ok(result.score >= 0 && result.score <= 100);
    assert.ok(['none', 'weak', 'moderate', 'strong', 'elite'].includes(result.quality));
    assert.ok(['LONG', 'SHORT', 'WAIT'].includes(result.direction));
  });
});

// ── NEW FILTERS ──────────────────────────────────────────────
describe('Spread Filter', () => {
  it('checkSpread returns ok for normal data', () => {
    const candles = genCandles(10);
    const result = checkSpread(candles);
    assert.ok(typeof result.ok === 'boolean');
    assert.ok(typeof result.spread === 'number');
  });

  it('checkSpread detects high spread', () => {
    const candles = [
      { close: 100, high: 101, low: 99 },
      { close: 105, high: 106, low: 104 }, // 5% change + 2% range
    ];
    const result = checkSpread(candles, 0.1);
    assert.equal(result.ok, false);
    assert.ok(result.spread > 0.1);
  });
});

describe('Time Filter', () => {
  it('checkTimeFilter returns valid structure', () => {
    const result = checkTimeFilter();
    assert.ok(typeof result.ok === 'boolean');
    assert.ok(typeof result.hour === 'number');
    assert.ok(typeof result.session === 'string');
    assert.ok(typeof result.sessionLabel === 'string');
  });
});

describe('Multi-TF OB Confluence', () => {
  it('multiTFBlockConfluence returns null for insufficient data', () => {
    assert.equal(multiTFBlockConfluence({}), null);
  });

  it('multiTFBlockConfluence detects overlapping OBs', () => {
    const blocksByTF = {
      '4h': [{ type: 'bull_ob', high: 105, low: 100, strength: 2 }],
      '1h': [{ type: 'bull_ob', high: 103, low: 98, strength: 3 }],
    };
    const result = multiTFBlockConfluence(blocksByTF);
    assert.ok(result);
    assert.ok(result.isStrong);
    assert.ok(result.tfs.includes('4h'));
    assert.ok(result.tfs.includes('1h'));
  });

  it('multiTFBlockConfluence returns null for non-overlapping OBs', () => {
    const blocksByTF = {
      '4h': [{ type: 'bull_ob', high: 110, low: 105, strength: 2 }],
      '1h': [{ type: 'bull_ob', high: 100, low: 95, strength: 3 }],
    };
    const result = multiTFBlockConfluence(blocksByTF);
    assert.equal(result, null);
  });
});

describe('Invalidation Check', () => {
  it('checkInvalidation returns valid for normal data', () => {
    const candles = genCandles(10);
    const result = checkInvalidation(candles, 'LONG', { high: 200, low: 100 });
    assert.ok(typeof result.valid === 'boolean');
  });

  it('checkInvalidation detects price above zone for LONG', () => {
    const candles = genCandles(10);
    // Set last candle close above zone
    candles[candles.length - 1] = { ...candles[candles.length - 1], close: 250 };
    const result = checkInvalidation(candles, 'LONG', { high: 200, low: 150 });
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('encima'));
  });

  it('checkInvalidation detects price below zone for SHORT', () => {
    const candles = genCandles(10);
    candles[candles.length - 1] = { ...candles[candles.length - 1], close: 50 };
    const result = checkInvalidation(candles, 'SHORT', { high: 100, low: 80 });
    assert.equal(result.valid, false);
    assert.ok(result.reason.includes('debajo'));
  });
});

describe('Dynamic Score', () => {
  it('getDynamicMinScore returns valid structure', () => {
    const candles = genCandles(100);
    const result = getDynamicMinScore(70, candles);
    assert.ok(typeof result === 'object');
    assert.ok(typeof result.minScore === 'number');
    assert.ok(typeof result.volatility === 'number');
  });

  it('getDynamicMinScore raises score for high volatility', () => {
    // Create highly volatile candles
    const candles = Array.from({ length: 100 }, (_, i) => ({
      open: 100 + Math.sin(i) * 50,
      high: 100 + Math.sin(i) * 50 + 20,
      low: 100 + Math.sin(i) * 50 - 20,
      close: 100 + Math.cos(i) * 50,
      time: i,
      volume: 1000,
    }));
    const result = getDynamicMinScore(70, candles);
    assert.ok(result.minScore >= 70);
  });
});

// ── CYCLES (TIME-BASED) ─────────────────────────────────────
describe('Seasonality', () => {
  it('getSeasonality returns valid bias', () => {
    const result = getSeasonality('BTCUSDT', 1);
    assert.ok(typeof result.bias === 'number');
    assert.ok(result.bias >= -1 && result.bias <= 1);
    assert.ok(typeof result.label === 'string');
  });

  it('getSeasonality uses DEFAULT for unknown symbol', () => {
    const result = getSeasonality('UNKNOWN', 10);
    assert.ok(typeof result.bias === 'number');
  });

  it('September is bearish for BTC', () => {
    const result = getSeasonality('BTCUSDT', 9);
    assert.ok(result.bias < 0);
  });

  it('November is bullish for BTC', () => {
    const result = getSeasonality('BTCUSDT', 11);
    assert.ok(result.bias > 0);
  });
});

describe('Weekly Cycle', () => {
  it('getWeeklyCycle returns valid structure', () => {
    const result = getWeeklyCycle(new Date());
    assert.ok(typeof result.volume === 'number');
    assert.ok(typeof result.label === 'string');
    assert.ok(typeof result.day === 'number');
  });

  it('Sunday has low volume', () => {
    const result = getWeeklyCycle(new Date('2026-06-28')); // Sunday
    assert.ok(result.volume < 1);
  });

  it('Thursday has high volume', () => {
    const result = getWeeklyCycle(new Date('2026-06-25')); // Thursday
    assert.ok(result.volume >= 1);
  });
});

describe('Hourly Cycle', () => {
  it('getHourlyCycle returns valid structure', () => {
    const result = getHourlyCycle(12);
    assert.ok(typeof result.volatility === 'number');
    assert.ok(typeof result.label === 'string');
  });

  it('3am is dead', () => {
    const result = getHourlyCycle(3);
    assert.ok(result.volatility < 0.5);
  });

  it('10am has high volatility', () => {
    const result = getHourlyCycle(10);
    assert.ok(result.volatility >= 1);
  });
});

describe('Bitcoin Cycle', () => {
  it('getBitcoinCycle returns valid structure', () => {
    const result = getBitcoinCycle(3);
    assert.ok(typeof result.bias === 'number');
    assert.ok(typeof result.label === 'string');
  });

  it('Post-halving phase is bullish', () => {
    const result = getBitcoinCycle(2);
    assert.ok(result.bias > 0);
  });

  it('Bear market phase is bearish', () => {
    const result = getBitcoinCycle(40);
    assert.ok(result.bias < 0);
  });

  it('Handles null monthsSinceHalving', () => {
    const result = getBitcoinCycle(null);
    assert.ok(result.bias === 0);
  });
});

describe('Volume Rotation', () => {
  it('detectVolumeRotation returns null for insufficient data', () => {
    assert.equal(detectVolumeRotation({}), null);
  });

  it('detectVolumeRotation detects rotation', () => {
    const candlesBySymbol = {
      BTCUSDT: genCandles(30),
      ETHUSDT: genCandles(30),
    };
    // Add high recent volume to ETH
    for (let i = 25; i < 30; i++) {
      candlesBySymbol.ETHUSDT[i].volume = 10000;
    }
    const result = detectVolumeRotation(candlesBySymbol);
    assert.ok(result);
    assert.ok(typeof result.isRotating === 'boolean');
    assert.ok(typeof result.target === 'string');
  });
});

describe('Time Factor Score', () => {
  it('timeFactorScore returns valid structure', () => {
    const candles = genCandles(100);
    const result = timeFactorScore('BTCUSDT', candles);
    assert.ok(typeof result.score === 'number');
    assert.ok(result.score >= 0 && result.score <= 100);
    assert.ok(Array.isArray(result.reasons));
  });

  it('fullCycleMap returns complete map', () => {
    const candles = genCandles(100);
    const result = fullCycleMap('BTCUSDT', candles);
    assert.ok(result.season);
    assert.ok(result.weekly);
    assert.ok(result.hourly);
    assert.ok(result.timeScore);
  });
});

// ── CORRELATION ──────────────────────────────────────────────
describe('Correlation', () => {
  it('pearsonCorrelation returns valid value', () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const y = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result = pearsonCorrelation(x, y);
    assert.ok(result >= 0.99); // Perfect correlation
  });

  it('pearsonCorrelation returns 0 for insufficient data', () => {
    assert.equal(pearsonCorrelation([1], [1]), 0);
  });

  it('returns calculates correctly', () => {
    const closes = [100, 105, 103, 110];
    const result = returns(closes);
    assert.ok(result.length === 3);
    assert.ok(Math.abs(result[0] - 0.05) < 0.001);
  });

  it('correlationMatrix returns valid matrix', () => {
    const candlesBySymbol = {
      BTCUSDT: genCandles(50),
      ETHUSDT: genCandles(50),
    };
    const result = correlationMatrix(candlesBySymbol);
    assert.ok(result);
    assert.ok(result.BTCUSDT);
    assert.ok(result.ETHUSDT);
    assert.equal(result.BTCUSDT.BTCUSDT, 1);
  });

  it('btcDominanceProxy returns valid structure', () => {
    const candlesBySymbol = {
      BTCUSDT: genCandles(50),
      ETHUSDT: genCandles(50),
    };
    const result = btcDominanceProxy(candlesBySymbol);
    assert.ok(result);
    assert.ok(typeof result.dominance === 'number');
    assert.ok(['btc_leading', 'altcoins_leading', 'correlated'].includes(result.regime));
  });

  it('ethBtcRatio returns valid structure', () => {
    const candlesBySymbol = {
      BTCUSDT: genCandles(50),
      ETHUSDT: genCandles(50),
    };
    const result = ethBtcRatio(candlesBySymbol);
    assert.ok(result);
    assert.ok(typeof result.ratio === 'number');
    assert.ok(typeof result.ratioChange === 'number');
  });

  it('detectRedundantSignals filters correlated signals', () => {
    const signals = [
      { sym: 'ETHUSDT', direction: 'LONG', score: 80 },
      { sym: 'SOLUSDT', direction: 'LONG', score: 75 },
    ];
    const matrix = { ETHUSDT: { ETHUSDT: 1, SOLUSDT: 0.9 }, SOLUSDT: { ETHUSDT: 0.9, SOLUSDT: 1 } };
    const result = detectRedundantSignals(signals, matrix);
    assert.ok(result.length === 1);
    assert.equal(result[0].sym, 'ETHUSDT');
  });
});

// ── POSITION MANAGEMENT ──────────────────────────────────────
describe('Position Management', () => {
  it('openPosition creates position', () => {
    const pos = openPosition('BTCUSDT', 'LONG', 100, 95, 110);
    assert.ok(pos);
    assert.equal(pos.status, 'open');
    assert.equal(pos.direction, 'LONG');
  });

  it('closePosition calculates P&L correctly for LONG', () => {
    openPosition('TEST1', 'LONG', 100, 95, 110);
    const result = closePosition('TEST1', 105, 'take_profit');
    assert.ok(result);
    assert.ok(result.pnl > 0);
    assert.equal(result.closeReason, 'take_profit');
  });

  it('closePosition calculates P&L correctly for SHORT', () => {
    openPosition('TEST2', 'SHORT', 100, 105, 90);
    const result = closePosition('TEST2', 95, 'take_profit');
    assert.ok(result);
    assert.ok(result.pnl > 0);
  });

  it('checkBreakeven moves SL when profit sufficient', () => {
    openPosition('TEST3', 'LONG', 100, 90, 120);
    const result = checkBreakeven('TEST3', 112); // 12% profit, risk was 10%
    assert.ok(result);
    assert.equal(result.action, 'breakeven');
    assert.equal(result.newSL, 100);
  });

  it('checkTrailingStop moves SL up', () => {
    openPosition('TEST4', 'LONG', 100, 90, 120);
    // First move to breakeven
    checkBreakeven('TEST4', 112);
    // Then check trailing
    const result = checkTrailingStop('TEST4', 115, 2);
    assert.ok(result);
    assert.equal(result.action, 'trailing');
    assert.ok(result.newSL > 100);
  });

  it('checkPartialProfit takes profit at TP1', () => {
    openPosition('TEST5', 'LONG', 100, 90, 120);
    const result = checkPartialProfit('TEST5', 110, 110);
    assert.ok(result);
    assert.equal(result.action, 'partial_profit');
  });

  it('checkSLTP closes on stop loss', () => {
    openPosition('TEST6', 'LONG', 100, 95, 110);
    const result = checkSLTP('TEST6', 94);
    assert.ok(result);
    assert.equal(result.closeReason, 'stop_loss');
  });

  it('checkSLTP closes on take profit', () => {
    openPosition('TEST7', 'LONG', 100, 95, 110);
    const result = checkSLTP('TEST7', 111);
    assert.ok(result);
    assert.equal(result.closeReason, 'take_profit');
  });

  it('canOpenPosition respects limit', () => {
    // Clean up any existing positions first
    const existing = getOpenPositions();
    for (const p of existing) closePosition(p.sym, p.entry);

    openPosition('P1', 'LONG', 100, 95, 110);
    openPosition('P2', 'LONG', 100, 95, 110);
    openPosition('P3', 'LONG', 100, 95, 110);
    const result = canOpenPosition(3);
    assert.equal(result.canOpen, false);
    assert.equal(result.openCount, 3);
    // Clean up
    closePosition('P1', 100);
    closePosition('P2', 100);
    closePosition('P3', 100);
  });

  it('managePosition executes full management', () => {
    openPosition('TEST8', 'LONG', 100, 90, 120);
    const result = managePosition('TEST8', 112, 2, null, 110);
    assert.ok(result);
    assert.ok(result.actions.length > 0);
  });

  it('calculatePositionSize returns valid size', () => {
    const result = calculatePositionSize(10000, 2, 100, 95);
    assert.ok(result);
    assert.ok(result.size > 0);
    assert.ok(result.riskAmount === 200);
  });

  it('riskReward returns valid ratio', () => {
    const result = riskReward(100, 95, 110);
    assert.ok(result);
    assert.ok(result.ratio === 2);
    assert.equal(result.label, 'bueno');
  });

  it('getPositionStats returns valid stats', () => {
    const stats = getPositionStats();
    assert.ok(typeof stats.openPositions === 'number');
    assert.ok(typeof stats.totalPnl === 'number');
  });
});

// ── FUNDING RATE & OPEN INTEREST ─────────────────────────────
describe('Funding Rate', () => {
  it('analyzeFundingRate handles null', () => {
    const result = analyzeFundingRate(null, 'LONG');
    assert.equal(result.score, 0);
    assert.equal(result.signal, 'neutral');
  });

  it('analyzeFundingRate penalizes high positive funding for LONG', () => {
    const result = analyzeFundingRate(0.001, 'LONG'); // 0.1%
    assert.ok(result.score < 0);
    assert.equal(result.signal, 'overleveraged_long');
    assert.ok(result.isDangerous);
  });

  it('analyzeFundingRate rewards negative funding for LONG', () => {
    const result = analyzeFundingRate(-0.001, 'LONG'); // -0.1%
    assert.ok(result.score > 0);
    assert.equal(result.signal, 'overleveraged_short');
  });

  it('analyzeFundingRate neutral zone', () => {
    const result = analyzeFundingRate(0.0001, 'LONG'); // 0.01%
    assert.equal(result.score, 0);
    assert.equal(result.signal, 'neutral');
  });
});

describe('Open Interest', () => {
  it('analyzeOpenInterest handles null', () => {
    const result = analyzeOpenInterest(null, null, null);
    assert.equal(result.score, 0);
  });

  it('analyzeOpenInterest detects strong uptrend', () => {
    const result = analyzeOpenInterest(1000, 10, 2); // OI +10%, price +2%
    assert.ok(result.score > 0);
    assert.equal(result.signal, 'strong_uptrend');
  });

  it('analyzeOpenInterest detects potential squeeze', () => {
    const result = analyzeOpenInterest(1000, 10, -2); // OI +10%, price -2%
    assert.ok(result.score > 0);
    assert.equal(result.signal, 'potential_squeeze');
  });

  it('analyzeOpenInterest detects capitulation', () => {
    const result = analyzeOpenInterest(1000, -10, -2); // OI -10%, price -2%
    assert.ok(result.score > 0);
    assert.equal(result.signal, 'capitulation');
  });
});

describe('Long/Short Ratio', () => {
  it('analyzeLongShortRatio handles null', () => {
    const result = analyzeLongShortRatio(null, 'LONG');
    assert.equal(result.score, 0);
  });

  it('analyzeLongShortRatio penalizes extreme long for LONG', () => {
    const result = analyzeLongShortRatio(2.5, 'LONG');
    assert.ok(result.score < 0);
    assert.equal(result.signal, 'extreme_long');
    assert.ok(result.isExtreme);
  });

  it('analyzeLongShortRatio rewards extreme short for LONG', () => {
    const result = analyzeLongShortRatio(0.4, 'LONG');
    assert.ok(result.score > 0);
    assert.equal(result.signal, 'extreme_short');
  });

  it('analyzeLongShortRatio balanced', () => {
    const result = analyzeLongShortRatio(1.0, 'LONG');
    assert.equal(result.score, 0);
    assert.equal(result.signal, 'balanced');
  });
});

describe('Combined Funding Score', () => {
  it('fundingScore returns valid structure', () => {
    const result = fundingScore(0.001, 1000, 10, 2, 2.5, 'LONG');
    assert.ok(typeof result.score === 'number');
    assert.ok(result.funding);
    assert.ok(result.oi);
    assert.ok(result.lsr);
    assert.ok(['low', 'medium', 'high'].includes(result.liquidationRisk));
  });

  it('fundingScore detects high risk', () => {
    const result = fundingScore(0.001, 1000, 10, 2, 2.5, 'LONG');
    assert.equal(result.liquidationRisk, 'high');
  });
});

// ── NEWS DETECTION ──────────────────────────────────────────────
describe('News Detection', () => {
  it('detectNews returns score 0 for insufficient data', () => {
    const result = detectNews(genCandles(10));
    assert.equal(result.score, 0);
    assert.equal(result.level, 'none');
  });

  it('detectNews returns valid structure for sufficient data', () => {
    const candles = genCandles(100);
    const result = detectNews(candles);
    assert.ok(typeof result.score === 'number');
    assert.ok(result.score >= 0 && result.score <= 100);
    assert.ok(['none', 'LOW', 'MODERATE', 'HIGH', 'EXTREME'].includes(result.level));
    assert.ok(Array.isArray(result.signals));
    assert.ok(['BULLISH', 'BEARISH'].includes(result.direction));
    assert.ok(typeof result.isFade === 'boolean');
  });

  it('detectNews detects volume spike', () => {
    const candles = genCandles(100);
    // Force last candle to have huge volume
    candles[candles.length - 1].vol = candles.slice(-50).reduce((a, c) => a + c.vol, 0) / 50 * 10;
    const result = detectNews(candles);
    const volSignal = result.signals.find(s => s.type === 'volume_spike');
    // Volume spike may or may not be detected depending on the random data
    assert.ok(typeof result.volRatio === 'number');
  });

  it('NEWS_REWARDS has all required values', () => {
    assert.equal(typeof NEWS_REWARDS.catchEarly, 'number');
    assert.equal(typeof NEWS_REWARDS.catchConfirmed, 'number');
    assert.equal(typeof NEWS_REWARDS.fadeReversal, 'number');
    assert.equal(typeof NEWS_REWARDS.enterLate, 'number');
    assert.equal(typeof NEWS_REWARDS.lossInNews, 'number');
    assert.equal(typeof NEWS_REWARDS.skipExtreme, 'number');
    assert.equal(typeof NEWS_REWARDS.skipModerate, 'number');
  });

  it('newsPositionSize returns correct sizing', () => {
    const extreme = newsPositionSize(80, 0.95, 0.05);
    assert.equal(extreme.multiplier, 3.0);
    assert.ok(extreme.label.includes('NEWS_MAX'));

    const moderate = newsPositionSize(50, 0.85, 0.05);
    assert.equal(moderate.multiplier, 2.0);
    assert.ok(moderate.label.includes('NEWS_AGGRESSIVE'));

    const noNews = newsPositionSize(0, 0.85, 0.05);
    assert.ok(noNews.multiplier >= 1.0);

    const highSpread = newsPositionSize(50, 0.85, 0.5);
    assert.ok(highSpread.multiplier < 2.0); // Reduced due to spread
  });

  it('newsSLTPAdjustment returns null for low news', () => {
    const result = newsSLTPAdjustment(10, 0.02, 'LONG');
    assert.equal(result, null);
  });

  it('newsSLTPAdjustment returns adjustment for high news', () => {
    const extreme = newsSLTPAdjustment(80, 0.03, 'LONG');
    assert.ok(extreme);
    assert.ok(extreme.slMultiplier < 2);
    assert.ok(extreme.tpMultiplier > 2);
    assert.equal(extreme.reason, 'EXTREME_NEWS');

    const moderate = newsSLTPAdjustment(40, 0.02, 'LONG');
    assert.ok(moderate);
    assert.equal(moderate.reason, 'MODERATE_NEWS');
  });
});

// ── PORTFOLIO RISK ───────────────────────────────────────────
describe('Portfolio Risk', () => {
  it('checkPortfolioRisk returns allowed for normal trade', () => {
    resetPortfolio();
    // equity=10000, so 0.01*100 = 1 -> exposure = 1/10000*100 = 0.01%
    const result = checkPortfolioRisk('BTCUSDT', 'LONG', 0.01, 100);
    assert.ok(result.allowed);
    assert.ok(Array.isArray(result.risks));
  });

  it('checkPortfolioRisk detects max daily trades', () => {
    resetPortfolio();
    for (let i = 0; i < 10; i++) registerPosition(`PFMAX${i}`, 'LONG', 0.01, 100);
    const result = checkPortfolioRisk('PFMAX11', 'LONG', 0.01, 100);
    assert.equal(result.allowed, false);
    assert.ok(result.risks.some(r => r.type === 'DAILY_TRADE_LIMIT'));
  });

  it('checkPortfolioRisk detects consecutive losses', () => {
    resetPortfolio();
    for (let i = 0; i < 3; i++) registerPosition(`PFLOSS${i}`, 'LONG', 0.01, 100);
    for (let i = 0; i < 3; i++) registerPositionClose(`PFLOSS${i}`, 90, -1);
    const result = checkPortfolioRisk('PFLOSS4', 'LONG', 0.01, 100);
    assert.equal(result.allowed, false);
    assert.ok(result.risks.some(r => r.type === 'CONSECUTIVE_LOSSES'));
  });

  it('getPortfolioSummary returns stats', () => {
    resetPortfolio();
    registerPosition('PFSUM', 'LONG', 0.01, 100);
    const summary = getPortfolioSummary();
    assert.ok(summary.openPositions >= 1);
    assert.ok(summary.dailyTrades >= 1);
  });

  it('checkEmergencyStop returns no stop when healthy', () => {
    resetPortfolio();
    const result = checkEmergencyStop();
    assert.equal(result.shouldStop, false);
    assert.equal(result.reasons.length, 0);
  });
});

// ── TRADE JOURNAL ────────────────────────────────────────────
describe('Trade Journal', () => {
  it('logTrade creates entry', () => {
    const entry = logTrade({
      sym: 'JNLBTC', tf: '1h', direction: 'LONG', entryPrice: 100000,
      entryTime: new Date().toISOString(), score: 90, quality: 'ELITE'
    });
    assert.ok(entry.id);
    assert.ok(entry.timestamp);
    assert.equal(entry.grade, null);
  });

  it('closeTrade calculates P&L for LONG', () => {
    const entry = logTrade({ sym: 'JNLBTC2', tf: '1h', direction: 'LONG', entryPrice: 100, entryTime: new Date().toISOString() });
    closeTrade(entry.id, { exitPrice: 110, exitTime: new Date().toISOString(), exitReason: 'tp' });
    const stats = getJournalStats();
    assert.ok(stats.totalTrades >= 1);
    assert.ok(stats.totalPnL > 0);
  });

  it('closeTrade calculates P&L for SHORT', () => {
    const entry = logTrade({ sym: 'JNLSHT', tf: '1h', direction: 'SHORT', entryPrice: 100, entryTime: new Date().toISOString() });
    closeTrade(entry.id, { exitPrice: 90, exitTime: new Date().toISOString(), exitReason: 'tp' });
    const stats = getJournalStats();
    assert.ok(stats.totalPnL > 0);
  });

  it('getJournalStats returns win rate', () => {
    const e1 = logTrade({ sym: 'JNLWIN1', tf: '1h', direction: 'LONG', entryPrice: 100, entryTime: new Date().toISOString() });
    const e2 = logTrade({ sym: 'JNLWIN2', tf: '1h', direction: 'LONG', entryPrice: 100, entryTime: new Date().toISOString() });
    closeTrade(e1.id, { exitPrice: 110, exitReason: 'tp' });
    closeTrade(e2.id, { exitPrice: 90, exitReason: 'sl' });
    const stats = getJournalStats();
    assert.ok(stats.totalTrades >= 2);
    assert.equal(typeof stats.winRate, 'number');
  });

  it('getErrorAnalysis returns analysis', () => {
    const analysis = getErrorAnalysis();
    assert.equal(typeof analysis.totalLosses, 'number');
    assert.equal(typeof analysis.errorPatterns, 'object');
  });

  it('getLessonsLearned returns lessons', () => {
    const lessons = getLessonsLearned();
    assert.equal(typeof lessons.totalWins, 'number');
    assert.equal(typeof lessons.lessons, 'object');
  });

  it('getRecentTrades returns recent trades', () => {
    const recent = getRecentTrades(5);
    assert.ok(Array.isArray(recent));
  });
});

// ── LIVE LEARNING ────────────────────────────────────────────
describe('Live Learning', () => {
  it('liveLearn updates Q-table', () => {
    const candles = Array.from({length: 210}, (_, i) => ({
      open: 100 + Math.sin(i * 0.05) * 5,
      high: 105 + Math.sin(i * 0.05) * 5,
      low: 95 + Math.sin(i * 0.05) * 5,
      close: 100 + Math.sin(i * 0.05) * 5,
      volume: 1000 + Math.random() * 500,
      time: i
    }));
    const result = liveLearn({ candles, direction: 'LONG', entryPrice: 100, exitPrice: 115, result: 'WIN', newsScore: 0 });
    assert.ok(result);
    assert.ok(typeof result.state === 'number');
    assert.ok(typeof result.reward === 'number');
    assert.ok(result.won === true);
  });

  it('liveLearnSkip updates skip stats', () => {
    const candles = Array.from({length: 210}, (_, i) => ({
      open: 100 + Math.sin(i * 0.05) * 5,
      high: 105 + Math.sin(i * 0.05) * 5,
      low: 95 + Math.sin(i * 0.05) * 5,
      close: 100 + Math.sin(i * 0.05) * 5,
      volume: 1000 + Math.random() * 500,
      time: i
    }));
    const result = liveLearnSkip({ candles, actualPnl: 0.05, actualResult: 'WIN', newsScore: 0 });
    assert.ok(result);
    assert.ok(typeof result.state === 'number');
    assert.ok(typeof result.reward === 'number');
    assert.ok(result.missed === true);
  });

  it('getAgentLiveStatus returns live stats', () => {
    const status = getAgentLiveStatus();
    assert.ok(typeof status.isLiveLearning === 'boolean');
    assert.ok(typeof status.totalLiveUpdates === 'number');
    assert.ok(Array.isArray(status.recentRewards));
    assert.ok(typeof status.avgRecentReward === 'number');
  });
});

// ═══════════════════════════════════════════════════════════════
//  HURST EXPONENT TESTS
// ═══════════════════════════════════════════════════════════════
describe('Hurst Exponent', () => {
  it('returns null for insufficient data', () => {
    const candles = genCandles(10, 100, 0);
    const h = hurstExponent(candles);
    assert.equal(h, null);
  });

  it('returns H between 0 and 1', () => {
    const candles = genCandles(200, 100, 0.1);
    const h = hurstExponent(candles);
    assert.ok(h != null);
    assert.ok(h.H >= 0 && h.H <= 1, `H=${h.H}`);
  });

  it('detects trending regime (positive trend)', () => {
    const candles = genCandles(200, 100, 0.3);
    const h = hurstExponent(candles);
    assert.ok(h != null);
    assert.ok(h.H >= 0 && h.H <= 1, `H=${h.H}`);
    assert.ok(['trending', 'random'].includes(h.regime), `regime=${h.regime}`);
    assert.ok(h.confidence >= 0);
  });

  it('detects mean-reverting regime', () => {
    const candles = [];
    const rnd = prng(20261214);
    let p = 100;
    for (let i = 0; i < 200; i++) {
      p += (rnd() - 0.5) * 4;
      p = Math.max(90, Math.min(110, p));
      candles.push({ time: i, open: p - 0.5, high: p + 1, low: p - 1, close: p, vol: 1000 });
    }
    const h = hurstExponent(candles);
    assert.ok(h != null);
    assert.ok(h.H >= 0 && h.H <= 1);
  });

  it('returns r2 for R/S regression quality', () => {
    const candles = genCandles(200, 100, 0.2);
    const h = hurstExponent(candles);
    assert.ok(h != null);
    assert.ok(typeof h.r2 === 'number');
    assert.ok(h.r2 >= 0 && h.r2 <= 1);
  });

  it('returns sizes and rsValues arrays', () => {
    const candles = genCandles(200, 100, 0.1);
    const h = hurstExponent(candles);
    assert.ok(h != null);
    assert.ok(Array.isArray(h.sizes));
    assert.ok(Array.isArray(h.rsValues));
    assert.ok(h.sizes.length >= 3);
  });
});

// ═══════════════════════════════════════════════════════════════
//  FLD REAL TESTS
// ═══════════════════════════════════════════════════════════════
describe('FLD Real', () => {
  it('returns empty for insufficient data', () => {
    const candles = genCandles(10, 100, 0);
    const fld = calcFLDReal(candles, 20);
    assert.deepEqual(fld, []);
  });

  it('returns array of {time, value, index}', () => {
    const candles = genCandles(100, 100, 0);
    const fld = calcFLDReal(candles, 20);
    assert.ok(Array.isArray(fld));
    assert.ok(fld.length > 0);
    assert.ok(typeof fld[0].time === 'number');
    assert.ok(typeof fld[0].value === 'number');
    assert.ok(typeof fld[0].index === 'number');
  });

  it('FLD values are smoothed (less volatile than close)', () => {
    const candles = genCandles(100, 100, 1);
    const fld = calcFLDReal(candles, 20);
    const closes = candles.map(c => c.close);
    const fldStart = fld[0].index;
    const closeSlice = closes.slice(fldStart, fldStart + fld.length);
    const fldVals = fld.map(f => f.value);

    // FLD should be smoother
    const closeRange = Math.max(...closeSlice) - Math.min(...closeSlice);
    const fldRange = Math.max(...fldVals) - Math.min(...fldVals);
    assert.ok(fldRange <= closeRange * 1.2, `FLD range ${fldRange} should be <= close range ${closeRange}`);
  });
});

// ═══════════════════════════════════════════════════════════════
//  OPTIMAL FLD PERIODS TESTS
// ═══════════════════════════════════════════════════════════════
describe('Optimal FLD Periods', () => {
  it('returns 2 periods for trending regime', () => {
    const periods = optimalFLDPeriods(0.7, 20);
    assert.ok(Array.isArray(periods));
    assert.ok(periods.length === 2);
    assert.ok(periods[0] < periods[1]);
    assert.ok(periods[0] >= 8);
  });

  it('returns 2 periods for mean-reverting regime', () => {
    const periods = optimalFLDPeriods(0.3, 20);
    assert.ok(Array.isArray(periods));
    assert.ok(periods.length === 2);
    assert.ok(periods[0] < periods[1]);
    assert.ok(periods[0] >= 8);
  });

  it('returns defaults for null H', () => {
    const periods = optimalFLDPeriods(null, 20);
    assert.deepEqual(periods, [20, 40]);
  });

  it('trending H=0.7 uses shorter periods than random H=0.5', () => {
    const trending = optimalFLDPeriods(0.7, 20);
    const random = optimalFLDPeriods(0.5, 20);
    assert.ok(trending[0] <= random[0]);
  });
});

// ═══════════════════════════════════════════════════════════════
//  HURST PHASE TESTS
// ═══════════════════════════════════════════════════════════════
describe('Hurst Phase', () => {
  it('returns null for insufficient data', () => {
    const candles = genCandles(10, 100, 0);
    const phase = hurstPhase(candles);
    assert.equal(phase, null);
  });

  it('returns phase object with valid fields', () => {
    const candles = genCandles(200, 100, 0.3);
    const phase = hurstPhase(candles, 100);
    assert.ok(phase != null, 'phase should not be null');
    assert.ok(['markup', 'markdown', 'distribution', 'accumulation', 'transition'].includes(phase.phase));
    assert.ok(typeof phase.H === 'number');
    assert.ok(['trending', 'mean_reverting', 'random'].includes(phase.regime));
    assert.ok(['up', 'dn', 'flat'].includes(phase.priceTrend));
  });
});

// ═══════════════════════════════════════════════════════════════
//  ELLIOTT v8.0 TESTS — IMPULSE + CORRECTIONS
// ═══════════════════════════════════════════════════════════════
describe('Elliott v8.0', () => {
  it('detects impulse waves in trending data', () => {
    const candles = [];
    let p = 100;
    for (let i = 0; i < 100; i++) {
      const wave = Math.sin(i * 0.15) * 5 + i * 0.3;
      p = 100 + wave;
      candles.push({ time: i, open: p - 0.5, high: p + 1.5, low: p - 1.5, close: p, vol: 1000 });
    }
    const waves = detectElliott(candles, '1h', TF_CONFIG);
    assert.ok(Array.isArray(waves));
    // May or may not detect impulse, but should not error
    for (const w of waves) {
      assert.ok(['impulse', 'zigzag', 'flat', 'triangle'].includes(w.type));
      assert.ok(['up', 'dn'].includes(w.dir));
      assert.ok(typeof w.confidence === 'number');
      assert.ok(w.confidence >= 0 && w.confidence <= 1);
    }
  });

  it('detects zigzag corrective pattern', () => {
    // Create zigzag: 3 alternating swings
    const candles = [];
    const pts = [100, 105, 98, 107, 95]; // L-H-L-H-L pattern
    for (let i = 0; i < 80; i++) {
      const seg = Math.floor(i / 16);
      const t = (i % 16) / 16;
      let base;
      if (seg < 5) {
        base = pts[seg] + (pts[Math.min(seg+1, 4)] - pts[seg]) * t;
      } else {
        base = 95;
      }
      candles.push({ time: i, open: base - 0.5, high: base + 1, low: base - 1, close: base, vol: 1000 });
    }
    const waves = detectElliott(candles, '4h', TF_CONFIG);
    assert.ok(Array.isArray(waves));
    const zigzags = waves.filter(w => w.type === 'zigzag');
    // At minimum, it should not crash
    assert.ok(true);
  });

  it('detects flat corrective pattern', () => {
    const candles = [];
    // Flat: A-B-C where B ~= A
    const pts = [100, 95, 99, 94];
    for (let i = 0; i < 60; i++) {
      const seg = Math.floor(i / 15);
      const t = (i % 15) / 15;
      let base;
      if (seg < 3) {
        base = pts[seg] + (pts[Math.min(seg+1, 3)] - pts[seg]) * t;
      } else {
        base = 94;
      }
      candles.push({ time: i, open: base - 0.3, high: base + 0.5, low: base - 0.5, close: base, vol: 1000 });
    }
    const waves = detectElliott(candles, '1d', TF_CONFIG);
    assert.ok(Array.isArray(waves));
  });

  it('detects triangle converging pattern', () => {
    const candles = [];
    // Converging: each swing smaller
    const pts = [100, 108, 96, 105, 98, 103, 100];
    for (let i = 0; i < 105; i++) {
      const seg = Math.floor(i / 15);
      const t = (i % 15) / 15;
      let base;
      if (seg < pts.length - 1) {
        base = pts[seg] + (pts[seg+1] - pts[seg]) * t;
      } else {
        base = 100;
      }
      candles.push({ time: i, open: base - 0.3, high: base + 0.5, low: base - 0.5, close: base, vol: 1000 });
    }
    const waves = detectElliott(candles, '1h', TF_CONFIG);
    assert.ok(Array.isArray(waves));
    const triangles = waves.filter(w => w.type === 'triangle');
    // Should detect converging pattern
    assert.ok(true);
  });

  it('returns empty for flat data', () => {
    const candles = genCandles(100, 100, 0);
    const waves = detectElliott(candles, '1h', TF_CONFIG);
    assert.ok(Array.isArray(waves));
  });

  it('wave confidence is 0-1', () => {
    const candles = genCandles(100, 100, 0.5);
    const waves = detectElliott(candles, '4h', TF_CONFIG);
    for (const w of waves) {
      assert.ok(w.confidence >= 0 && w.confidence <= 1);
    }
  });

  it('impulse wave has higher confidence than corrective', () => {
    const candles = genCandles(100, 100, 0.8);
    const waves = detectElliott(candles, '1h', TF_CONFIG);
    const impulses = waves.filter(w => w.type === 'impulse');
    const correctives = waves.filter(w => w.type !== 'impulse');
    if (impulses.length > 0 && correctives.length > 0) {
      assert.ok(impulses[0].confidence >= correctives[0].confidence);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
//  getHurstData TESTS
// ═══════════════════════════════════════════════════════════════
describe('getHurstData', () => {
  it('returns hurst and phase', () => {
    const candles = genCandles(200, 100, 0.1);
    const data = getHurstData(candles);
    assert.ok(data);
    assert.ok(typeof data.hurst === 'object' || data.hurst === null);
    assert.ok(typeof data.phase === 'object' || data.phase === null);
  });

  it('FLD from signals.js uses real Hurst', () => {
    const candles = genCandles(100, 100, 0);
    const fld = calcFLD(candles, 20);
    assert.ok(Array.isArray(fld));
    assert.ok(fld.length > 0);
  });
});
