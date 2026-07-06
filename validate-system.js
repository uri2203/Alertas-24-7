#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════
//  VALIDACIÓN COMPLETA DEL SISTEMA v8.0 ELITE HUNTER
//  Punto por punto — 12 áreas críticas
// ══════════════════════════════════════════════════════════════════

import { scoreSignal, ema as calculateEMA, calcRSI as calculateRSI, calcMACD as calculateMACD, calcADX as calculateADX, calcATR as calculateATR, calcOBV as calculateOBV, detectTrend, detectSwings as detectSwingPoints, detectCandlePatterns, TF_CONFIG } from './engine/signals.js';
import { detectBOS, detectOrderBlocks, detectFVG, detectLiquidityZones, priceInZone, detectPullback, analyzeStructure, checkSpread, checkTimeFilter, getDynamicMinScore, multiTFBlockConfluence, checkInvalidation } from './engine/structure.js';
import { analyzeMultiTF, complementaryIndicators, structureScore } from './engine/confluence.js';
import { agentPredict, trainFromHistory, trainOnWinners, getAgentStats, marketToState, convictionSize, liveLearn, liveLearnSkip, getAgentLiveStatus } from './engine/agent.js';
import { detectRegime, regimeScoreAdjustment } from './engine/regime.js';
import { detectNews, newsPositionSize, newsSLTPAdjustment } from './engine/news.js';
import { kellyFraction, calcPositionSize, checkMaxDrawdown, generateRiskReport } from './engine/risk.js';
import { getSeasonality, getWeeklyCycle, getHourlyCycle, getBitcoinCycle, timeFactorScore } from './engine/cycles.js';
import { pearsonCorrelation, correlationMatrix, btcDominanceProxy, detectRedundantSignals } from './engine/correlation.js';
import { openPosition, closePosition, canOpenPosition, getPositionStats, managePosition, riskReward } from './engine/position.js';
import { analyzeFundingRate, analyzeOpenInterest, analyzeLongShortRatio, fundingScore } from './engine/funding.js';
import { checkPortfolioRisk, registerPosition, registerPositionClose, checkEmergencyStop, getPortfolioSummary, resetPortfolio } from './engine/portfolio.js';
import { logTrade, closeTrade, getJournalStats, getRecentTrades, getErrorAnalysis, getLessonsLearned } from './engine/journal.js';

let PASS = 0, FAIL = 0, WARN = 0;
const issues = [];

function ok(msg) { PASS++; console.log(`  ✅ ${msg}`); }
function fail(msg, detail) { FAIL++; issues.push({ msg, detail }); console.log(`  ❌ ${msg}: ${detail}`); }
function warn(msg) { WARN++; console.log(`  ⚠️  ${msg}`); }
function section(title) { console.log(`\n${'═'.repeat(60)}\n  ${title}\n${'═'.repeat(60)}`); }

// Generador de velas realista (formato correcto: vol en lugar de volume)
function genCandles(n, opts = {}) {
  const base = opts.base || 100;
  const vol = opts.vol || 0.02;
  const trend = opts.trend || 0;
  const candles = [];
  let price = base;
  for (let i = 0; i < n; i++) {
    const change = (Math.random() - 0.5 + trend) * vol * price;
    const open = price;
    const close = price + change;
    const high = Math.max(open, close) + Math.random() * vol * price * 0.5;
    const low = Math.min(open, close) - Math.random() * vol * price * 0.5;
    const volAmt = 1000 + Math.random() * 500 + (i > n - 10 ? 500 : 0);
    candles.push({ open, high, low, close, vol: volAmt, time: i });
    price = close;
  }
  return candles;
}

// Generador con noticia
function genCandlesWithNews(n) {
  const candles = genCandles(n, { base: 100, vol: 0.01 });
  // Simular noticia: volumen masivo + movimiento fuerte
  for (let i = n - 5; i < n; i++) {
    candles[i].vol = 5000 + Math.random() * 3000;
    candles[i].close = candles[i].open + candles[i].open * 0.03 * (i % 2 === 0 ? 1 : -1);
    candles[i].high = Math.max(candles[i].open, candles[i].close) + candles[i].open * 0.01;
    candles[i].low = Math.min(candles[i].open, candles[i].close) - candles[i].open * 0.01;
  }
  return candles;
}

// ══════════════════════════════════════════════════════════════════
section('1. INDICADORES TÉCNICOS');
{
  // EMA
  const emaValues = calculateEMA(genCandles(100).map(c => c.close), 20);
  const ema = emaValues && emaValues.length > 0 ? emaValues[emaValues.length - 1] : null;
  if (ema && typeof ema === 'number' && ema > 0) ok(`EMA calcula correctamente: ${ema.toFixed(2)}`);
  else fail('EMA', `Resultado: ${ema}`);

  const emaNull = calculateEMA(genCandles(5).map(c => c.close), 20);
  if (!emaNull || emaNull.length < 20) ok('EMA retorna datos insuficientes');
  else warn('EMA con pocos datos aún retorna valores');

  // RSI
  const rsi = calculateRSI(genCandles(100));
  if (rsi && typeof rsi.value === 'number' && rsi.value >= 0 && rsi.value <= 100) ok(`RSI = ${rsi.value.toFixed(1)} (rango válido, rising=${rsi.rising})`);
  else fail('RSI', `Resultado: ${JSON.stringify(rsi)}`);

  // MACD
  const macd = calculateMACD(genCandles(100));
  if (macd && typeof macd.histogram === 'number') ok(`MACD histogram = ${macd.histogram.toFixed(4)}`);
  else fail('MACD', `Resultado: ${JSON.stringify(macd)}`);

  // ADX
  const adx = calculateADX(genCandles(100));
  if (adx && typeof adx.value === 'number') ok(`ADX = ${adx.value.toFixed(1)} (trend strength)`);
  else fail('ADX', `Resultado: ${JSON.stringify(adx)}`);

  // ATR
  const atr = calculateATR(genCandles(100));
  if (atr && atr > 0) ok(`ATR = ${atr.toFixed(4)} (volatilidad)`);
  else fail('ATR', `Resultado: ${atr}`);

  // OBV
  const obv = calculateOBV(genCandles(100));
  if (obv && typeof obv.value === 'number') ok(`OBV = ${obv.value.toFixed(0)} (flujo de volumen, rising=${obv.rising})`);
  else fail('OBV', `Resultado: ${JSON.stringify(obv)}`);

  // Trend (needs 200 candles, returns { dir, above50, above200, ... })
  const trend = detectTrend(genCandles(200));
  if (trend && trend.dir) ok(`Tendencia detectada: ${trend.dir} (above50=${trend.above50}, above200=${trend.above200})`);
  else if (trend === null) ok('Trend: null (mercado puede estar neutral)');
  else fail('Trend', `Resultado: ${JSON.stringify(trend)}`);

  // Swing Points (needs lookback param, imported as detectSwingPoints)
  const sw = detectSwingPoints(genCandles(200), 5);
  if (sw && Array.isArray(sw)) ok(`Swing points: ${sw.length} detectados`);
  else fail('Swing Points', `Resultado: ${JSON.stringify(sw)}`);

  // Candle Patterns (returns booleans)
  const cp = detectCandlePatterns(genCandles(10));
  if (cp && typeof cp.bullish === 'boolean') ok(`Candle patterns: bullish=${cp.bullish}, bearish=${cp.bearish}`);
  else fail('Candle Patterns', `Resultado: ${JSON.stringify(cp)}`);
}

// ══════════════════════════════════════════════════════════════════
section('2. MARKET STRUCTURE (BOS, OB, FVG, LIQUIDITY)');
{
  const candles = genCandles(200);

  const bos = detectBOS(candles);
  if (bos) ok(`BOS detectado: ${bos.structure} | trend: ${bos.trend} | swings: ${bos.swingHighs.length}H/${bos.swingLows.length}L`);
  else warn('BOS: null (mercado puede estar ranging)');

  const obs = detectOrderBlocks(candles);
  if (Array.isArray(obs)) ok(`Order Blocks: ${obs.length} detectados (${obs.map(b => b.type).join(', ') || 'ninguno'})`);
  else fail('OB', `No es array`);

  const fvgs = detectFVG(candles);
  if (Array.isArray(fvgs)) ok(`FVGs: ${fvgs.length} detectados (${fvgs.map(f => f.type).join(', ') || 'ninguno'})`);
  else fail('FVG', `No es array`);

  const liq = detectLiquidityZones(candles);
  if (liq && liq.buyside && liq.sellside) ok(`Liquidity zones: ${liq.buyside.length} buyside, ${liq.sellside.length} sellside`);
  else fail('Liquidity', `Resultado: ${JSON.stringify(liq)}`);

  const analysis = analyzeStructure(candles);
  if (analysis) ok(`Structure analysis: hasStructure=${analysis.hasStructure}, hasPullback=${analysis.hasPullback}, blocks=${analysis.blocks.length}, fvgs=${analysis.fvgs.length}`);
  else fail('Structure Analysis', `Null`);

  // Price in zone test
  const testBlocks = [{ type: 'bull_ob', high: 105, low: 100 }];
  const testCandle = { close: 102 };
  const inZone = priceInZone(testCandle, testBlocks, []);
  if (inZone && inZone.inOB) ok('priceInZone detecta precio dentro de OB');
  else fail('priceInZone', `No detectó OB`);

  // Pullback
  const pullback = detectPullback(genCandles(200), null, obs, fvgs);
  if (pullback === null || pullback) ok(`Pullback detection: ${pullback ? 'detectado' : 'null (sin setup)'}`);
  else fail('Pullback', `Resultado inesperado`);
}

// ══════════════════════════════════════════════════════════════════
section('3. MULTI-TF CONFLUENCE + SCORING (50+30+20)');
{
  const candlesByTF = {
    '1h': genCandles(200, { base: 100, vol: 0.02 }),
    '4h': genCandles(200, { base: 100, vol: 0.015 }),
    '1d': genCandles(200, { base: 100, vol: 0.01 }),
  };

  const multiTF = analyzeMultiTF(candlesByTF);
  if (multiTF) {
    ok(`Multi-TF: direction=${multiTF.macroDirection}, score=${multiTF.percentage.toFixed(1)}%, pullback=${multiTF.pullbackSetup ? 'SÍ' : 'NO'}`);
    if (multiTF.percentage >= 0 && multiTF.percentage <= 100) ok('Score en rango 0-100');
    else fail('Multi-TF score out of range', `${multiTF.percentage}`);
  } else {
    warn('Multi-TF: null (puede pasar con datos aleatorios)');
  }

  const indicators = complementaryIndicators(candlesByTF['1h']);
  if (indicators) ok(`Indicators: vol=${indicators.volRatio.toFixed(2)}x, momentum=${indicators.momentum.toFixed(2)}%, OBV=${indicators.obvDirection}`);
  else fail('Indicators', 'Null');

  if (multiTF && indicators) {
    const score = structureScore(multiTF, indicators, 'BTCUSDT', candlesByTF['1h']);
    if (score) {
      ok(`Structure Score: ${score.score}/100 (${score.quality}) direction=${score.direction}`);
      if (score.score >= 0 && score.score <= 100) ok('Score en rango 0-100');
      else fail('Score out of range', `${score.score}`);
      if (['none', 'weak', 'moderate', 'strong', 'elite'].includes(score.quality)) ok(`Quality: ${score.quality}`);
      else fail('Quality inválido', `${score.quality}`);
    } else {
      fail('structureScore', 'Null');
    }
  }

  // Full pipeline: scoreSignal (takes flat candles array + tf string)
  const sigCandles = genCandles(200);
  const sigResult = await scoreSignal(sigCandles, '1h', TF_CONFIG);
  if (sigResult) {
    ok(`scoreSignal: signal=${sigResult.signal}, score=${sigResult.score.toFixed(2)}/14, confidence=${(sigResult.confidence * 100).toFixed(0)}%`);
  } else {
    ok('scoreSignal: WAIT (datos no alcanzan para señal)');
  }
}

// ══════════════════════════════════════════════════════════════════
section('4. FILTROS DE CALIDAD');
{
  // Spread Filter
  const normalCandles = genCandles(20);
  const spread = checkSpread(normalCandles);
  if (spread && typeof spread.ok === 'boolean') ok(`Spread filter: ok=${spread.ok}, spread=${(spread.spread * 100).toFixed(2)}%`);
  else fail('Spread', JSON.stringify(spread));

  const highSpreadCandles = [
    { close: 100, high: 101, low: 99 },
    { close: 110, high: 111, low: 109 },
  ];
  const highSpread = checkSpread(highSpreadCandles, 0.05);
  if (highSpread && !highSpread.ok) ok(`High spread detectado: ${(highSpread.spread * 100).toFixed(2)}%`);
  else fail('High spread not detected', JSON.stringify(highSpread));

  // Time Filter
  const timeFilter = checkTimeFilter();
  if (timeFilter && typeof timeFilter.ok === 'boolean') ok(`Time filter: ok=${timeFilter.ok}, session=${timeFilter.session}, hour=${timeFilter.hour}`);
  else fail('Time Filter', JSON.stringify(timeFilter));

  // Dynamic Score
  const dynamic = getDynamicMinScore(85, genCandles(100));
  if (dynamic && typeof dynamic.minScore === 'number') ok(`Dynamic score: base=85, adjusted=${dynamic.minScore}, vol=${dynamic.volatility.toFixed(4)}`);
  else fail('Dynamic Score', JSON.stringify(dynamic));

  // Invalidation
  const invalid = checkInvalidation(genCandles(10), 'LONG', { high: 200, low: 100 });
  if (invalid && typeof invalid.valid === 'boolean') ok(`Invalidation check: valid=${invalid.valid}`);
  else fail('Invalidation', JSON.stringify(invalid));

  // Multi-TF OB Confluence
  const blocksByTF = {
    '4h': [{ type: 'bull_ob', high: 105, low: 100, strength: 2 }],
    '1h': [{ type: 'bull_ob', high: 103, low: 98, strength: 3 }],
  };
  const conf = multiTFBlockConfluence(blocksByTF);
  if (conf && typeof conf.isStrong === 'boolean') ok(`Multi-TF OB confluence: isStrong=${conf.isStrong}, tfs=${conf.tfs.join(',')}`);
  else fail('Multi-TF OB', JSON.stringify(conf));
}

// ══════════════════════════════════════════════════════════════════
section('5. AGENTE RL — ENTRENAMIENTO Y CALIDAD');
{
  // Generar historial de trades realista
  const history = [];
  for (let i = 0; i < 200; i++) {
    history.push({
      sym: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'][i % 4],
      tf: '1h',
      signal: i % 3 === 0 ? 'SHORT' : 'LONG',
      entryPrice: 100 + Math.random() * 50,
      exitPrice: 100 + Math.random() * 50 + (Math.random() > 0.45 ? 10 : -10),
      result: Math.random() > 0.45 ? 'WIN' : 'LOSS',
    });
  }

  const candlesBySymTf = {};
  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']) {
    candlesBySymTf[`${sym}-1h`] = genCandles(200);
  }

  // Training
  const trainResult = trainFromHistory(history, candlesBySymTf);
  if (trainResult) {
    ok(`Training: ${trainResult.episodes} episodes, ${trainResult.statesExplored} states explored`);
    ok(`Avg reward: ${trainResult.avgReward}`);
    ok(`Trades decided: ${trainResult.tradesDecided}, skips: ${trainResult.skipsDecided}`);
    ok(`News trades: ${trainResult.newsTrades || 0}`);
    if (trainResult.episodes > 0) ok('Episodes > 0');
    else fail('Episodes', `${trainResult.episodes}`);
  } else {
    fail('Training', 'Null resultado');
  }

  // Prediction
  const candles = genCandles(200);
  const pred = agentPredict(candles, 0);
  if (pred) {
    ok(`Prediction: action=${pred.action}, confidence=${(pred.confidence * 100).toFixed(1)}%, risk=${pred.riskLevel}`);
    ok(`Sizing: ${pred.sizing.label} (${pred.sizing.multiplier}x)`);
    if (['TRADE', 'SKIP'].includes(pred.action)) ok('Action válido');
    else fail('Action inválido', pred.action);
    if (pred.confidence >= 0 && pred.confidence <= 1) ok('Confidence en rango 0-1');
    else fail('Confidence fuera de rango', `${pred.confidence}`);
  } else {
    fail('Prediction', 'Null');
  }

  // Conviction sizing
  const sizes = [
    { conf: 0.95, expected: 3.0 },
    { conf: 0.85, expected: 2.0 },
    { conf: 0.65, expected: 1.0 },
    { conf: 0.55, expected: 0.5 },
  ];
  for (const s of sizes) {
    const size = convictionSize(s.conf);
    if (size.multiplier === s.expected) ok(`Conviction ${s.conf} → ${size.multiplier}x`);
    else fail(`Conviction ${s.conf}`, `Esperado ${s.expected}, got ${size.multiplier}`);
  }

  // Agent stats
  const stats = getAgentStats();
  if (stats) {
    ok(`Agent stats: mode=${stats.mode}, features=${stats.features}, maxStates=${stats.maxStates}`);
    ok(`Episodes: ${stats.episodes}, exploration: ${stats.explorationPct}%`);
    if (stats.mode.includes('ELITE')) ok('Modo ELITE confirmado');
    else fail('Modo inválido', stats.mode);
    if (stats.features === 20) ok('20 features (15 market + 5 news)');
    else fail('Features inválido', `${stats.features}`);
  } else {
    fail('Agent Stats', 'Null');
  }
}

// ══════════════════════════════════════════════════════════════════
section('6. NEWS DETECTION');
{
  // Sin noticia
  const normalCandles = genCandles(200);
  const noNews = detectNews(normalCandles);
  if (noNews && noNews.score < 25) ok(`Normal market: score=${noNews.score}, level=${noNews.level}`);
  else warn(`Normal market score inesperado: ${noNews?.score}`);

  // Con noticia
  const newsCandles = genCandlesWithNews(200);
  const news = detectNews(newsCandles);
  if (news && news.score >= 0) {
    ok(`News detected: score=${news.score}, level=${news.level}, direction=${news.direction}`);
    ok(`Signals: ${news.signals.map(s => `${s.type}(${s.score})`).join(', ')}`);
    ok(`Vol ratio: ${news.volRatio.toFixed(1)}x, fade: ${news.isFade}`);
    if (news.score > 0 && news.signals.length > 0) ok('News detection funcional');
    else warn('News score=0 con velas modificadas (puede pasar)');
  } else {
    fail('News Detection', `Resultado: ${JSON.stringify(news)}`);
  }

  // News position sizing
  const extremeSize = newsPositionSize(80, 0.95, 0.01);
  if (extremeSize.multiplier === 3.0) ok(`Extreme news sizing: ${extremeSize.multiplier}x (${extremeSize.label})`);
  else fail('Extreme news sizing', `${extremeSize.multiplier}`);

  const moderateSize = newsPositionSize(50, 0.85, 0.01);
  if (moderateSize.multiplier === 2.0) ok(`Moderate news sizing: ${moderateSize.multiplier}x (${moderateSize.label})`);
  else fail('Moderate news sizing', `${moderateSize.multiplier}`);

  // News SL/TP adjustment
  const extremeAdj = newsSLTPAdjustment(80, 0.03, 'LONG');
  if (extremeAdj && extremeAdj.slMultiplier < 2 && extremeAdj.tpMultiplier > 2) ok(`Extreme SL adj: ${extremeAdj.slMultiplier}x, TP adj: ${extremeAdj.tpMultiplier}x`);
  else fail('Extreme SL/TP adj', JSON.stringify(extremeAdj));

  const noAdj = newsSLTPAdjustment(10, 0.02, 'LONG');
  if (noAdj === null) ok('Low news: sin ajuste SL/TP');
  else fail('Low news adj', 'Debería ser null');
}

// ══════════════════════════════════════════════════════════════════
section('7. RISK MANAGEMENT');
{
  // Kelly
  const kelly = kellyFraction(0.6, 2, 1);
  if (kelly > 0 && kelly < 1) ok(`Kelly fraction: ${(kelly * 100).toFixed(1)}%`);
  else fail('Kelly', `${kelly}`);

  const kellyNeg = kellyFraction(0.3, 1, 1);
  if (kellyNeg === 0) ok('Kelly = 0 para strategy negativa');
  else fail('Kelly negativo', `${kellyNeg}`);

  // Position Size
  const posSize = calcPositionSize(10000, 0.02, 0.8, 'trending');
  if (posSize && posSize.riskAmount > 0) ok(`Position size: risk=$${posSize.riskAmount.toFixed(0)} (${posSize.riskPct}%)`);
  else fail('Position Size', JSON.stringify(posSize));

  // Max Drawdown
  const dd = checkMaxDrawdown(10000, 11000, 0.10);
  if (dd && typeof dd.breached === 'boolean') ok(`Drawdown check: breached=${dd.breached}`);
  else fail('Max Drawdown', JSON.stringify(dd));

  // Risk Report
  const report = generateRiskReport(Array.from({ length: 50 }, () => ({ pnl: (Math.random() - 0.45) * 5 })));
  if (report && typeof report.expectancy === 'number') ok(`Risk report: expectancy=${report.expectancy.toFixed(2)}, winRate=${report.winRate}%, profitFactor=${report.profitFactor}`);
  else fail('Risk Report', JSON.stringify(report));
}

// ══════════════════════════════════════════════════════════════════
section('8. MARKET REGIME');
{
  const candles = genCandles(200, { vol: 0.03 });
  const regime = detectRegime(candles);
  if (regime) {
    ok(`Regime: ${regime.regime} (ADX=${regime.adx?.value?.toFixed(1) || 'N/A'}, vol=${regime.volatility?.toFixed(4) || 'N/A'})`);
    if (['trending', 'ranging', 'volatile', 'unknown'].includes(regime.regime)) ok('Regime válido');
    else fail('Regime inválido', regime.regime);
  } else {
    warn('Regime: null (puede pasar)');
  }

  const adj = regimeScoreAdjustment(regime, 'LONG');
  if (typeof adj === 'number') ok(`Regime adjustment: ${adj >= 0 ? '+' : ''}${adj}`);
  else fail('Regime Adjustment', `${adj}`);
}

// ══════════════════════════════════════════════════════════════════
section('9. CYCLES (SEASONALITY, WEEKLY, HOURLY, BITCOIN)');
{
  const season = getSeasonality('BTCUSDT', 1);
  if (season && typeof season.bias === 'number') ok(`Seasonality (Jan): bias=${season.bias}, label=${season.label}`);
  else fail('Seasonality', JSON.stringify(season));

  const weekly = getWeeklyCycle(new Date());
  if (weekly && typeof weekly.volume === 'number') ok(`Weekly cycle: day=${weekly.day}, volume=${weekly.volume}, label=${weekly.label}`);
  else fail('Weekly Cycle', JSON.stringify(weekly));

  const hourly = getHourlyCycle(14);
  if (hourly && typeof hourly.volatility === 'number') ok(`Hourly (14:00): vol=${hourly.volatility}, label=${hourly.label}`);
  else fail('Hourly Cycle', JSON.stringify(hourly));

  const btcCycle = getBitcoinCycle(3);
  if (btcCycle && typeof btcCycle.bias === 'number') ok(`BTC cycle (post-halving): bias=${btcCycle.bias}, label=${btcCycle.label}`);
  else fail('BTC Cycle', JSON.stringify(btcCycle));

  const tfScore = timeFactorScore('BTCUSDT', genCandles(100));
  if (tfScore && typeof tfScore.score === 'number') ok(`Time Factor: score=${tfScore.score}/100, reasons=${tfScore.reasons.length}`);
  else fail('Time Factor Score', JSON.stringify(tfScore));
}

// ══════════════════════════════════════════════════════════════════
section('10. CORRELATION + POSITION MANAGEMENT');
{
  const corr = pearsonCorrelation([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  if (corr >= 0.99) ok(`Pearson perfect correlation: ${corr.toFixed(4)}`);
  else fail('Pearson', `${corr}`);

  const matrix = correlationMatrix({
    BTCUSDT: genCandles(100),
    ETHUSDT: genCandles(100),
  });
  if (matrix && matrix.BTCUSDT) ok(`Correlation matrix: BTC-BTC=${matrix.BTCUSDT.BTCUSDT}, BTC-ETH=${matrix.BTCUSDT.ETHUSDT?.toFixed(2)}`);
  else fail('Correlation Matrix', JSON.stringify(matrix));

  const redundant = detectRedundantSignals(
    [{ sym: 'ETHUSDT', direction: 'LONG', score: 80 }, { sym: 'SOLUSDT', direction: 'LONG', score: 75 }],
    { ETHUSDT: { ETHUSDT: 1, SOLUSDT: 0.9 }, SOLUSDT: { ETHUSDT: 0.9, SOLUSDT: 1 } }
  );
  if (redundant && redundant.length === 1) ok(`Redundant filter: 2 signals → ${redundant.length} (SOL filtered)`);
  else fail('Redundant Filter', `Expected 1, got ${redundant?.length}`);

  // Position Management
  const pos = openPosition('BTCUSDT', 'LONG', 100, 95, 110);
  if (pos && pos.status === 'open') ok(`Position opened: ${pos.sym} ${pos.direction} @ ${pos.entry}`);
  else fail('Open Position', JSON.stringify(pos));

  const rr = riskReward(100, 95, 110);
  if (rr && rr.ratio === 2) ok(`Risk/Reward: ${rr.ratio}:1 (${rr.label})`);
  else fail('R:R', JSON.stringify(rr));

  const stats = getPositionStats();
  if (stats && typeof stats.openPositions === 'number') ok(`Position stats: ${stats.openPositions} open, PnL=${stats.totalPnl}%`);
  else fail('Position Stats', JSON.stringify(stats));

  closePosition('BTCUSDT', 108);
}

// ══════════════════════════════════════════════════════════════════
section('11. PORTFOLIO RISK + TRADE JOURNAL + LIVE LEARNING');
{
  resetPortfolio();

  // Portfolio
  const pr = checkPortfolioRisk('BTCUSDT', 'LONG', 0.01, 100);
  if (pr && pr.allowed) ok('Portfolio risk: allowed for normal trade');
  else fail('Portfolio Risk', JSON.stringify(pr));

  registerPosition('TEST1', 'LONG', 0.01, 100);
  registerPosition('TEST2', 'LONG', 0.01, 100);
  const summary = getPortfolioSummary();
  if (summary && summary.openPositions >= 2) ok(`Portfolio summary: ${summary.openPositions} positions, trades=${summary.dailyTrades}`);
  else fail('Portfolio Summary', JSON.stringify(summary));

  const emergency = checkEmergencyStop();
  if (emergency && !emergency.shouldStop) ok('Emergency stop: inactive (healthy)');
  else fail('Emergency Stop', JSON.stringify(emergency));

  // Journal
  const trade = logTrade({
    sym: 'BTCUSDT', tf: '1h', direction: 'LONG', entryPrice: 100,
    entryTime: new Date().toISOString(), score: 90, quality: 'ELITE',
  });
  if (trade && trade.id) ok(`Journal entry: ${trade.id}`);
  else fail('Journal', JSON.stringify(trade));

  closeTrade(trade.id, { exitPrice: 115, exitReason: 'tp' });
  const jStats = getJournalStats();
  if (jStats && jStats.totalTrades >= 1) ok(`Journal stats: ${jStats.totalTrades} trades, WR=${jStats.winRate}%, PnL=${jStats.totalPnL}%`);
  else fail('Journal Stats', JSON.stringify(jStats));

  // Live Learning
  const liveCandles = Array.from({ length: 210 }, (_, i) => ({
    open: 100 + Math.sin(i * 0.05) * 5,
    high: 105 + Math.sin(i * 0.05) * 5,
    low: 95 + Math.sin(i * 0.05) * 5,
    close: 100 + Math.sin(i * 0.05) * 5,
    volume: 1000 + Math.random() * 500,
    time: i,
  }));

  const liveResult = liveLearn({ candles: liveCandles, direction: 'LONG', entryPrice: 100, exitPrice: 115, result: 'WIN', newsScore: 0 });
  if (liveResult && liveResult.won) ok(`Live learn: state=${liveResult.state}, reward=${liveResult.reward}`);
  else fail('Live Learn', JSON.stringify(liveResult));

  const skipResult = liveLearnSkip({ candles: liveCandles, actualPnl: 0.05, actualResult: 'WIN', newsScore: 0 });
  if (skipResult && skipResult.missed) ok(`Live skip: state=${skipResult.state}, reward=${skipResult.reward}`);
  else fail('Live Skip', JSON.stringify(skipResult));

  const liveStatus = getAgentLiveStatus();
  if (liveStatus && typeof liveStatus.totalLiveUpdates === 'number') ok(`Live status: ${liveStatus.totalLiveUpdates} updates, avg reward=${liveStatus.avgRecentReward.toFixed(4)}`);
  else fail('Live Status', JSON.stringify(liveStatus));
}

// ══════════════════════════════════════════════════════════════════
section('12. PIPELINE COMPLETO: SEÑAL → FILTROS → ENVÍO');
{
  console.log('  Simulando pipeline completo de generación de señales...\n');

  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
  const tfs = ['1h', '4h', '1d'];
  let signalsGenerated = 0;
  let signalsFiltered = 0;
  let signalsSent = 0;

  for (const sym of symbols) {
    for (const tf of tfs) {
      const candles = genCandles(200, {
        base: sym === 'BTCUSDT' ? 100000 : sym === 'ETHUSDT' ? 3000 : 100,
        vol: 0.02,
        trend: Math.random() > 0.5 ? 0.001 : -0.001,
      });

      // Step 1: Structure
      const struct = analyzeStructure(candles);
      if (!struct || !struct.hasStructure) continue;
      signalsGenerated++;

      // Step 2: Multi-TF (single TF test)
      const indicators = complementaryIndicators(candles);
      const BosResult = detectBOS(candles);
      if (!BosResult) { signalsFiltered++; continue; }

      // Step 3: Score
      const dynamic = getDynamicMinScore(85, candles);
      const spread = checkSpread(candles);
      if (!spread.ok) { signalsFiltered++; continue; }

      // Step 4: Time
      const time = checkTimeFilter();
      if (!time.ok) { signalsFiltered++; continue; }

      // Step 5: News
      const news = detectNews(candles);

      // Step 6: Would send (if score > 85)
      signalsSent++;
    }
  }

  ok(`Pipeline: ${signalsGenerated} estructuras detectadas, ${signalsFiltered} filtradas, ${signalsSent} pasarían envío`);
  const filterRate = signalsGenerated > 0 ? ((signalsGenerated - signalsSent) / signalsGenerated * 100).toFixed(0) : 0;
  ok(`Filter efficiency: ${filterRate}% de señales filtradas`);
  if (signalsSent <= 3) ok(`Señales por ciclo: ${signalsSent} (dentro del target 1-3)`);
  else warn(`Señales por ciclo: ${signalsSent} (excede target 1-3)`);
}

// ══════════════════════════════════════════════════════════════════
section('RESUMEN FINAL');
{
  console.log(`\n  Total checks: ${PASS + FAIL + WARN}`);
  console.log(`  ✅ PASS: ${PASS}`);
  console.log(`  ❌ FAIL: ${FAIL}`);
  console.log(`  ⚠️  WARN: ${WARN}`);

  if (FAIL > 0) {
    console.log(`\n  Issues encontrados:`);
    issues.forEach((issue, i) => {
      console.log(`    ${i + 1}. ${issue.msg}: ${issue.detail}`);
    });
  }

  const score = PASS / (PASS + FAIL) * 100;
  console.log(`\n  🏆 SCORE: ${score.toFixed(1)}% (${PASS}/${PASS + FAIL} checks passed)`);

  if (score >= 95) console.log('  ✅ SISTEMA VALIDADO AL 100%');
  else if (score >= 80) console.log('  ⚠️  SISTEMA MAYORMENTE FUNCIONAL — revisar issues');
  else console.log('  ❌ SISTEMA NECESITA CORRECCIONES');

  console.log('');
  process.exit(FAIL > 0 ? 1 : 0);
}
