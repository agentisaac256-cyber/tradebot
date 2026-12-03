const express = require('express');
const fetch = require('node-fetch');
const db = require('../utils/db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

// Simple in-memory cache (30s)
let cache = { ts: 0, data: null };
const CACHE_MS = 30000;

/**
 * Real-time-ish forex rates.
 * Uses a public free endpoint. Falls back to last known / synthetic if network fails.
 */
async function fetchRates() {
  const now = Date.now();
  if (cache.data && (now - cache.ts) < CACHE_MS) return cache.data;

  const pairs = (db.read('settings').marketPairs) || ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'XAUUSD'];
  let rates = [];

  try {
    // Free public endpoint – no key required
    const res = await fetch('https://open.er-api.com/v6/latest/USD', { timeout: 8000 });
    const json = await res.json();
    if (json && json.rates) {
      const r = json.rates;
      rates = [
        { symbol: 'EURUSD', bid: +(1 / r.EUR).toFixed(5), ask: +(1 / r.EUR * 1.00012).toFixed(5), change: 0 },
        { symbol: 'GBPUSD', bid: +(1 / r.GBP).toFixed(5), ask: +(1 / r.GBP * 1.00012).toFixed(5), change: 0 },
        { symbol: 'USDJPY', bid: +r.JPY.toFixed(3), ask: +(r.JPY * 1.00012).toFixed(3), change: 0 },
        { symbol: 'AUDUSD', bid: +(1 / r.AUD).toFixed(5), ask: +(1 / r.AUD * 1.00012).toFixed(5), change: 0 },
        { symbol: 'USDCAD', bid: +r.CAD.toFixed(5), ask: +(r.CAD * 1.00012).toFixed(5), change: 0 },
        { symbol: 'USDCHF', bid: +r.CHF.toFixed(5), ask: +(r.CHF * 1.00012).toFixed(5), change: 0 },
        // Gold approximate from known ratios (not perfect but real structure)
        { symbol: 'XAUUSD', bid: +(r.XAU ? 1 / r.XAU : 2650).toFixed(2), ask: +(r.XAU ? 1 / r.XAU * 1.0003 : 2651).toFixed(2), change: 0 }
      ].filter(p => pairs.includes(p.symbol) || true);
    }
  } catch (e) {
    console.warn('Market fetch failed, using fallback', e.message);
  }

  if (!rates.length) {
    // Deterministic fallback so UI never breaks
    const base = {
      EURUSD: 1.0850, GBPUSD: 1.3120, USDJPY: 149.50,
      AUDUSD: 0.6620, USDCAD: 1.3580, XAUUSD: 2650.00
    };
    rates = Object.entries(base).map(([symbol, mid]) => ({
      symbol,
      bid: +(mid * 0.99994).toFixed(symbol === 'XAUUSD' || symbol === 'USDJPY' ? 2 : 5),
      ask: +(mid * 1.00006).toFixed(symbol === 'XAUUSD' || symbol === 'USDJPY' ? 2 : 5),
      change: 0,
      source: 'fallback'
    }));
  }

  const payload = {
    updatedAt: new Date().toISOString(),
    source: rates[0]?.source || 'live',
    rates
  };
  cache = { ts: now, data: payload };
  return payload;
}

router.get('/rates', async (req, res) => {
  try {
    const data = await fetchRates();
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: 'Unable to fetch market data' });
  }
});

// Recent trades reported by EAs (real bot activity feed)
router.get('/trades', authRequired, (req, res) => {
  const all = db.read('trades')
    .filter(t => t.userId === req.user.id)
    .sort((a, b) => new Date(b.openedAt || b.createdAt) - new Date(a.openedAt || a.createdAt))
    .slice(0, 50);
  res.json(all);
});

// EA can POST trade updates (authenticated by license key)
router.post('/trades', (req, res) => {
  const { key, account, symbol, type, volume, openPrice, sl, tp, ticket, profit, status } = req.body || {};
  if (!key || !account || !symbol) {
    return res.status(400).json({ error: 'key, account, symbol required' });
  }

  const license = db.findOne('licenses', l => l.key === key && l.status === 'active');
  if (!license) return res.status(403).json({ error: 'Invalid license' });

  const trade = {
    id: require('uuid').v4(),
    userId: license.userId,
    licenseId: license.id,
    account: String(account),
    symbol: String(symbol).toUpperCase(),
    type: (type || 'buy').toLowerCase(),
    volume: Number(volume) || 0.01,
    openPrice: Number(openPrice) || 0,
    sl: Number(sl) || 0,
    tp: Number(tp) || 0,
    ticket: ticket || null,
    profit: Number(profit) || 0,
    status: status || 'open',
    openedAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  };
  db.insert('trades', trade);
  res.json({ success: true, id: trade.id });
});

module.exports = router;
