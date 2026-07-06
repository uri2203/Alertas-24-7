// ═══════════════════════════════════════════════════════════════
//  engine/sim-trading.js  —  Simulated Paper Trading v8.0
//  Cuenta virtual $10,000 — cada señal se ejecuta como trade real
// ═══════════════════════════════════════════════════════════════

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const DATA_DIR  = join(process.cwd(), 'data');
const ACCOUNT_FILE = join(DATA_DIR, 'sim-account.json');
const TRADES_FILE  = join(DATA_DIR, 'sim-trades.json');

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

// ── ESTADO DE LA CUENTA ─────────────────────────────────────
let account = loadAccount();
let trades  = loadTrades();

function defaultAccount() {
  return {
    initialBalance: 10000,
    balance: 10000,
    equity: 10000,
    peakEquity: 10000,
    maxDrawdown: 0,
    totalTrades: 0,
    totalWins: 0,
    totalLosses: 0,
    totalBreakeven: 0,
    totalPnL: 0,
    openPositions: [],
    createdAt: new Date().toISOString(),
    lastUpdated: new Date().toISOString(),
  };
}

function loadAccount() {
  try {
    if (existsSync(ACCOUNT_FILE)) return JSON.parse(readFileSync(ACCOUNT_FILE, 'utf8'));
  } catch (_) {}
  return defaultAccount();
}

function saveAccount() {
  account.lastUpdated = new Date().toISOString();
  writeFileSync(ACCOUNT_FILE, JSON.stringify(account, null, 2), 'utf8');
}

function loadTrades() {
  try {
    if (existsSync(TRADES_FILE)) return JSON.parse(readFileSync(TRADES_FILE, 'utf8'));
  } catch (_) {}
  return [];
}

function saveTrades() {
  writeFileSync(TRADES_FILE, JSON.stringify(trades, null, 2), 'utf8');
}

// ── ABRIR TRADE SIMULADO ────────────────────────────────────
export function openSimTrade({ sym, tf, direction, entryPrice, score, quality, reasons, agentConfidence, newsScore, regime, stopLoss, takeProfit, riskReward }) {
  const id = `SIM-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;

  // Position sizing: 2% risk per trade
  const riskPct = 0.02;
  const riskAmount = account.balance * riskPct;
  const slDistance = Math.abs(entryPrice - (stopLoss || entryPrice * (direction === 'LONG' ? 0.97 : 1.03)));
  const positionSize = slDistance > 0 ? Math.floor(riskAmount / slDistance) : 1;
  const notional = positionSize * entryPrice;

  // No abrir si no hay suficiente balance
  if (notional > account.balance * 0.95) {
    return null;
  }

  const trade = {
    id,
    sym,
    tf,
    direction,
    entryPrice,
    entryTime: new Date().toISOString(),
    positionSize,
    notional: +notional.toFixed(2),
    score,
    quality,
    reasons: reasons || [],
    agentConfidence: agentConfidence || 0,
    newsScore: newsScore || 0,
    regime: regime || 'unknown',
    stopLoss: stopLoss || null,
    takeProfit: takeProfit || null,
    riskReward: riskReward || null,
    // Se llena al cerrar
    exitPrice: null,
    exitTime: null,
    exitReason: null,
    pnl: null,
    pnlPct: null,
    result: null,
    grade: null,
    status: 'OPEN',
  };

  trades.unshift(trade);
  account.totalTrades++;
  account.openPositions.push(id);
  account.balance -= 0; // No se descuenta, se usa el concepto de notional
  saveAccount();
  saveTrades();

  console.log(`[SIM] ✅ Trade abierto: ${direction} ${sym} @ $${entryPrice} | Size: ${positionSize} | Notional: $${notional.toFixed(2)} | Score: ${score}`);
  return trade;
}

// ── CERRAR TRADE SIMULADO ───────────────────────────────────
export function closeSimTrade(tradeId, { exitPrice, exitReason = 'signal' }) {
  const trade = trades.find(t => t.id === tradeId);
  if (!trade || trade.status !== 'OPEN') return null;

  trade.exitPrice = exitPrice;
  trade.exitTime = new Date().toISOString();
  trade.exitReason = exitReason;

  // Calcular P&L
  if (trade.direction === 'LONG') {
    trade.pnl = (exitPrice - trade.entryPrice) * trade.positionSize;
    trade.pnlPct = ((exitPrice - trade.entryPrice) / trade.entryPrice * 100);
  } else {
    trade.pnl = (trade.entryPrice - exitPrice) * trade.positionSize;
    trade.pnlPct = ((trade.entryPrice - exitPrice) / trade.entryPrice * 100);
  }
  trade.pnl = +trade.pnl.toFixed(2);
  trade.pnlPct = +trade.pnlPct.toFixed(2);

  // Resultado
  if (trade.pnl > 0.5) trade.result = 'WIN';
  else if (trade.pnl < -0.5) trade.result = 'LOSS';
  else trade.result = 'BREAKEVEN';

  // Grade
  trade.grade = autoGrade(trade.pnlPct, trade.riskReward);

  // Actualizar cuenta
  account.balance += trade.pnl;
  account.totalPnL += trade.pnl;
  if (trade.result === 'WIN') account.totalWins++;
  else if (trade.result === 'LOSS') account.totalLosses++;
  else account.totalBreakeven++;

  if (account.balance > account.peakEquity) account.peakEquity = account.balance;
  const dd = (account.peakEquity - account.balance) / account.peakEquity * 100;
  if (dd > account.maxDrawdown) account.maxDrawdown = +dd.toFixed(2);

  account.equity = account.balance;
  account.openPositions = account.openPositions.filter(id => id !== tradeId);
  trade.status = 'CLOSED';

  saveAccount();
  saveTrades();

  console.log(`[SIM] ${trade.result === 'WIN' ? '🟢' : trade.result === 'LOSS' ? '🔴' : '⚪'} Trade cerrado: ${trade.direction} ${trade.sym} | Entry: $${trade.entryPrice} → Exit: $${exitPrice} | PnL: $${trade.pnl} (${trade.pnlPct}%) | Grade: ${trade.grade}`);
  return trade;
}

// ── AUTO EVALUAR TRADES PENDIENTES ──────────────────────────
export async function evaluateSimTrades(fetchCandlesFn) {
  const openTrades = trades.filter(t => t.status === 'OPEN');
  if (!openTrades.length) return 0;

  let closedCount = 0;

  for (const trade of openTrades) {
    try {
      const candles = await fetchCandlesFn(trade.sym, '1m', 2);
      const currentPrice = candles?.[candles.length - 1]?.close;
      if (!currentPrice) continue;

      const now = Date.now();
      const entryTime = new Date(trade.entryTime).getTime();
      const elapsed = now - entryTime;

      // Cierre por SL/TP
      if (trade.direction === 'LONG') {
        if (trade.stopLoss && currentPrice <= trade.stopLoss) {
          closeSimTrade(trade.id, { exitPrice: trade.stopLoss, exitReason: 'stop_loss' });
          closedCount++;
          continue;
        }
        if (trade.takeProfit && currentPrice >= trade.takeProfit) {
          closeSimTrade(trade.id, { exitPrice: trade.takeProfit, exitReason: 'take_profit' });
          closedCount++;
          continue;
        }
      } else {
        if (trade.stopLoss && currentPrice >= trade.stopLoss) {
          closeSimTrade(trade.id, { exitPrice: trade.stopLoss, exitReason: 'stop_loss' });
          closedCount++;
          continue;
        }
        if (trade.takeProfit && currentPrice <= trade.takeProfit) {
          closeSimTrade(trade.id, { exitPrice: trade.takeProfit, exitReason: 'take_profit' });
          closedCount++;
          continue;
        }
      }

      // Cierre por tiempo: 24h max
      if (elapsed >= 24 * 60 * 60 * 1000) {
        closeSimTrade(trade.id, { exitPrice: currentPrice, exitReason: 'time_exit_24h' });
        closedCount++;
      }
    } catch (_) {}
  }

  return closedCount;
}

// ── GRADING ─────────────────────────────────────────────────
function autoGrade(pnlPct, rr) {
  if (pnlPct >= 5 && rr >= 3) return 'A';
  if (pnlPct >= 3 && rr >= 2) return 'B';
  if (pnlPct >= 1) return 'C';
  if (pnlPct >= -1) return 'D';
  return 'F';
}

// ── OBTENER ESTADO COMPLETO ─────────────────────────────────
export function getSimStatus() {
  const closed = trades.filter(t => t.status === 'CLOSED');
  const open   = trades.filter(t => t.status === 'OPEN');

  // Calcular equity = balance + unrealized P&L de posiciones abiertas
  // (sin precio actual, usamos entry como approx)
  const unrealizedPnL = 0;

  return {
    account: {
      initialBalance: account.initialBalance,
      balance: +account.balance.toFixed(2),
      equity: +account.equity.toFixed(2),
      peakEquity: +account.peakEquity.toFixed(2),
      maxDrawdown: account.maxDrawdown,
      totalPnL: +account.totalPnL.toFixed(2),
      totalPnLPct: +((account.totalPnL / account.initialBalance) * 100).toFixed(2),
      roi: +((account.balance / account.initialBalance - 1) * 100).toFixed(2),
    },
    stats: {
      totalTrades: account.totalTrades,
      wins: account.totalWins,
      losses: account.totalLosses,
      breakeven: account.totalBreakeven,
      winRate: account.totalTrades > 0 ? +((account.totalWins / account.totalTrades) * 100).toFixed(1) : 0,
      profitFactor: account.totalLosses > 0 ? +(account.totalWins / Math.max(1, account.totalLosses)).toFixed(2) : 0,
      avgWin: account.totalWins > 0 ? +(closed.filter(t => t.result === 'WIN').reduce((s, t) => s + t.pnl, 0) / account.totalWins).toFixed(2) : 0,
      avgLoss: account.totalLosses > 0 ? +(closed.filter(t => t.result === 'LOSS').reduce((s, t) => s + t.pnl, 0) / account.totalLosses).toFixed(2) : 0,
    },
    openPositions: open.length,
    recentTrades: trades.slice(0, 100), // Últimos 100
  };
}

// ── OBTENER TODOS LOS TRADES ────────────────────────────────
export function getAllSimTrades(limit = 500) {
  return trades.slice(0, limit);
}

// ── RESET ───────────────────────────────────────────────────
export function resetSimAccount() {
  account = defaultAccount();
  trades = [];
  saveAccount();
  saveTrades();
  console.log('[SIM] 🔄 Cuenta simulada reiniciada: $10,000');
  return account;
}
