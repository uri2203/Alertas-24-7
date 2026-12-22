// ═══════════════════════════════════════════════════════════════
//  engine/sim-trading.js  —  Simulated Paper Trading v8.0
//  Cuenta virtual $10,000 — cada señal se ejecuta como trade real
// ═══════════════════════════════════════════════════════════════

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
// La misma funcion que usa el tracker para decidir el resultado: una sola.
import { recorrerCamino } from './tracker.js';

// El horizonte es el MISMO que el del tracker: 48 h. Medido, la mediana de
// resolucion son 40 horas, asi que 24 cerraba casi todo a mitad de vuelo.
const HORIZONTE_MS  = 48 * 60 * 60 * 1000;
const VELAS_CAMINO  = Math.ceil(HORIZONTE_MS / (5 * 60 * 1000)) + 24;

// Cada cuanto se puede mover la orden en la vida real, por marco de entrada.
const MS_POR_TF = {
  '15m': 15 * 60 * 1000, '30m': 30 * 60 * 1000, '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000, '1d': 24 * 60 * 60 * 1000,
};

// SIM_DATA_DIR permite apuntar a otra carpeta: sin eso, las pruebas escribirian
// sobre la cuenta de papel de verdad.
const DATA_DIR  = process.env.SIM_DATA_DIR || join(process.cwd(), 'data');
const ACCOUNT_FILE = join(DATA_DIR, 'sim-account.json');
const TRADES_FILE  = join(DATA_DIR, 'sim-trades.json');
// Tarifa publica de contado por lado (taker).
const COMISION_POR_LADO = 0.001;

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
  } catch (e) {
    // Que no exista es normal. Que exista y no se pueda leer es perder la
    // cuenta entera en silencio, y la validacion dura meses.
    console.error(`[PAPEL] ${ACCOUNT_FILE} existe pero no se pudo leer (${e.message}). Se empieza de cero: copia el archivo antes de que se sobreescriba.`);
  }
  return defaultAccount();
}

function saveAccount() {
  account.lastUpdated = new Date().toISOString();
  writeFileSync(ACCOUNT_FILE, JSON.stringify(account, null, 2), 'utf8');
}

function loadTrades() {
  try {
    if (existsSync(TRADES_FILE)) return JSON.parse(readFileSync(TRADES_FILE, 'utf8'));
  } catch (e) {
    console.error(`[PAPEL] ${TRADES_FILE} existe pero no se pudo leer (${e.message}). Se pierde el historial de operaciones: copia el archivo antes de que se sobreescriba.`);
  }
  return [];
}

function saveTrades() {
  writeFileSync(TRADES_FILE, JSON.stringify(trades, null, 2), 'utf8');
}

// ── ABRIR TRADE SIMULADO ────────────────────────────────────
export function openSimTrade({ sym, tf, direction, entryPrice, score, quality, reasons, agentConfidence, newsScore, regime, stopLoss, takeProfit, riskReward, atr }) {
  const id = `SIM-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;

  // Position sizing: 2% de riesgo por operacion.
  // ANTES: Math.floor(riskAmount / slDistance) en unidades ENTERAS. Con BTC a
  // 46.000 y el stop a 1.043 eso es floor(200/1043) = 0: tamaño CERO, pnl siempre
  // 0 y BREAKEVEN en TODAS las operaciones de BTC. En ETH daba 2 unidades, que
  // arriesgan 140 en vez de 200 (30% de error). Las criptomonedas se operan en
  // fracciones: el redondeo a entero no tenia sentido.
  const riskPct = 0.02;
  const riskAmount = account.balance * riskPct;
  const slDistance = Math.abs(entryPrice - (stopLoss || entryPrice * (direction === 'LONG' ? 0.97 : 1.03)));
  if (!(slDistance > 0) || !(entryPrice > 0)) return null;
  const positionSize = +(riskAmount / slDistance).toFixed(8);
  const notional = positionSize * entryPrice;

  // No abrir si el tamaño es ridiculo o no cabe en el balance.
  if (!(notional > 1)) return null;
  if (notional > account.balance * 0.95) return null;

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
    // Hace falta para el stop movil: sin ATR no hay trailing, y antes no se guardaba.
    atr: atr > 0 ? atr : null,
    stopActual: stopLoss || null,   // el stop VIGENTE, que el trailing va subiendo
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

  // P&L BRUTO
  const bruto = trade.direction === 'LONG'
    ? (exitPrice - trade.entryPrice) * trade.positionSize
    : (trade.entryPrice - exitPrice) * trade.positionSize;

  // COSTOS: 0,1% por lado sobre el nocional de cada extremo. Sin esto el papel
  // daria cifras brutas, que no sirven para decidir nada.
  const comisionEntrada = trade.notional * COMISION_POR_LADO;
  const comisionSalida  = Math.abs(exitPrice * trade.positionSize) * COMISION_POR_LADO;
  trade.costos   = +(comisionEntrada + comisionSalida).toFixed(2);
  trade.pnlBruto = +bruto.toFixed(2);

  trade.pnl    = +(bruto - trade.costos).toFixed(2);
  trade.pnlPct = trade.notional > 0 ? +((trade.pnl / trade.notional) * 100).toFixed(3) : 0;

  // El resultado lo decide el dinero NETO, con un umbral de empate proporcional
  // al tamaño en vez de medio dolar fijo.
  const umbralEmpate = Math.max(0.01, trade.notional * 0.0002);
  if (trade.pnl > umbralEmpate) trade.result = 'WIN';
  else if (trade.pnl < -umbralEmpate) trade.result = 'LOSS';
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
      // ANTES: se miraba SOLO el precio del momento, con 2 velas de 1m, una vez
      // por ciclo de 15 min. Se veian 2 minutos de cada 15: si el stop se tocaba
      // y el precio se recuperaba, no quedaba registrado. Y como el stop esta mas
      // cerca que el objetivo (R:R 1,5 / 2,0 / 2,5 segun el regimen, nunca por
      // debajo de 1), ese punto ciego inflaba los resultados,
      // igual que el fallo que tenia el tracker.
      // AHORA: se recorre el camino real desde la entrada con velas de 5m y se
      // cierra en lo que se toque primero (empate en la misma vela = stop).
      const inicio = new Date(trade.entryTime).getTime();
      const todas  = await fetchCandlesFn(trade.sym, '5m', VELAS_CAMINO);
      const camino = (todas || []).filter(c => c.time * 1000 >= inicio);
      if (!camino.length) continue;

      // MS_POR_TF da el ritmo al que se puede mover la orden de verdad.
      const ritmo = MS_POR_TF[trade.tf] || 4 * 60 * 60 * 1000;
      const salida = recorrerCamino(
        { signal: trade.direction, sl: trade.stopLoss, t1: trade.takeProfit,
          entry: trade.entryPrice, atr: trade.atr },
        camino,
        { trailing: trade.atr > 0, trailingCadaMs: ritmo },
      );

      if (salida) {
        closeSimTrade(trade.id, {
          exitPrice:  salida.precio,
          exitReason: salida.motivo === 'SL'       ? 'stop_loss'
                    : salida.motivo === 'TRAILING' ? 'trailing_stop'
                    : 'take_profit',
        });
        closedCount++;
        continue;
      }

      // Ni stop ni objetivo en 48 h (HORIZONTE_MS): cierre a mercado, declarado asi.
      if (Date.now() - inicio >= HORIZONTE_MS) {
        closeSimTrade(trade.id, {
          exitPrice:  camino[camino.length - 1].close,
          exitReason: 'time_exit_48h',
        });
        closedCount++;
      }
    } catch (e) {
      console.error(`[PAPEL] no se pudo evaluar ${trade.sym}: ${e.message}`);
    }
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
      // profitFactor es dinero ganado / dinero perdido. Antes dividia el NUMERO
      // de ganadoras entre el de perdedoras: con 3 ganancias de 1 dolar y 2
      // perdidas de 500 informaba 1,5 (rentable) con la cuenta a -997.
      profitFactor: +(() => {
        const ganado  = closed.filter(t => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
        const perdido = Math.abs(closed.filter(t => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
        return perdido > 0 ? ganado / perdido : 0;
      })().toFixed(2),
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
