const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../utils/db');
const { createLicense } = require('../utils/license');
const marz = require('../utils/marz');
const { adminRequired } = require('../middleware/auth');

const router = express.Router();

router.use(adminRequired);

// Dashboard stats
router.get('/stats', (req, res) => {
  const users = db.read('users');
  const licenses = db.read('licenses');
  const payments = db.read('payments');
  const completed = payments.filter(p => p.status === 'completed');
  const revenue = completed.reduce((s, p) => s + (p.amountUSD || 0), 0);

  res.json({
    totalUsers: users.filter(u => u.role === 'member').length,
    totalLicenses: licenses.length,
    activeLicenses: licenses.filter(l => l.status === 'active').length,
    totalPayments: payments.length,
    completedPayments: completed.length,
    revenueUSD: revenue,
    pendingVerification: payments.filter(p => p.status === 'awaiting_verification').length
  });
});

// Users
router.get('/users', (req, res) => {
  const users = db.read('users').map(u => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    mt5Accounts: u.mt5Accounts,
    createdAt: u.createdAt
  }));
  res.json(users);
});

// Payments
router.get('/payments', (req, res) => {
  res.json(db.read('payments').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
});

// Manually mark payment completed + issue license
router.post('/payments/:id/complete', (req, res) => {
  const payment = db.findById('payments', req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (payment.status === 'completed') {
    return res.json({ success: true, message: 'Already completed' });
  }

  const license = createLicense({
    userId: payment.userId,
    plan: payment.plan,
    email: payment.email,
    mt5Accounts: []
  });
  db.insert('licenses', license);
  db.update('payments', payment.id, {
    status: 'completed',
    completedAt: new Date().toISOString(),
    licenseId: license.id,
    completedBy: req.user.email
  });

  res.json({ success: true, license, message: 'License issued' });
});

// Issue license manually
router.post('/licenses/issue', (req, res) => {
  const { userId, plan, mt5Accounts, email } = req.body;
  if (!userId || !plan) return res.status(400).json({ error: 'userId and plan required' });
  const user = db.findById('users', userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const license = createLicense({
    userId,
    plan,
    email: email || user.email,
    mt5Accounts: mt5Accounts || []
  });
  db.insert('licenses', license);
  res.json({ success: true, license });
});

// Settings
router.get('/settings', (req, res) => {
  res.json(db.read('settings'));
});

router.post('/settings', (req, res) => {
  const current = db.read('settings');
  const updated = { ...current, ...req.body };
  db.write('settings', updated);
  res.json(updated);
});

// Marz balance (live)
router.get('/marz/balance', async (req, res) => {
  try {
    const data = await marz.getBalance(req.query.country || 'UG');
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
