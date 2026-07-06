// ═══════════════════════════════════════════════════════════════
//  routes/sim-trading.js  —  API para Trading Simulado
// ═══════════════════════════════════════════════════════════════

import { Router } from 'express';
import { getSimStatus, getAllSimTrades, resetSimAccount } from '../engine/sim-trading.js';

const r = Router();

// GET /api/sim-trading — Estado de la cuenta + trades recientes
r.get('/', (req, res) => {
  try {
    const status = getSimStatus();
    res.json(status);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/sim-trading/trades — Todos los trades
r.get('/trades', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 500;
    const allTrades = getAllSimTrades(limit);
    res.json({ trades: allTrades, total: allTrades.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/sim-trading/reset — Reiniciar cuenta a $10,000
r.post('/reset', (req, res) => {
  try {
    const account = resetSimAccount();
    res.json({ ok: true, account });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default r;
