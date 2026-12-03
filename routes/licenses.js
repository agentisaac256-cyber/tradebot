const express = require('express');
const db = require('../utils/db');
const { isLicenseValid } = require('../utils/license');
const { authRequired, adminRequired } = require('../middleware/auth');

const router = express.Router();

router.get('/my', authRequired, (req, res) => {
  const licenses = db.read('licenses').filter(l => l.userId === req.user.id);
  res.json(licenses.map(l => ({ ...l, valid: isLicenseValid(l) })));
});

router.post('/:id/bind-account', authRequired, (req, res) => {
  const { mt5Account } = req.body;
  const account = String(mt5Account || '').trim();
  if (!account || !/^\d{5,12}$/.test(account)) {
    return res.status(400).json({ error: 'Enter a valid MT5 account number (5–12 digits)' });
  }

  const license = db.findById('licenses', req.params.id);
  if (!license || license.userId !== req.user.id) {
    return res.status(404).json({ error: 'License not found' });
  }
  if (!isLicenseValid(license)) {
    return res.status(400).json({ error: 'License is not active or has expired' });
  }

  const all = db.read('licenses');
  const taken = all.find(
    l => l.id !== license.id && l.status === 'active' && (l.mt5Accounts || []).includes(account)
  );
  if (taken) {
    return res.status(400).json({ error: 'This MT5 account is already linked to another license' });
  }

  if ((license.mt5Accounts || []).includes(account)) {
    return res.json({ success: true, license, message: 'Account already linked' });
  }
  if ((license.mt5Accounts || []).length >= license.maxAccounts) {
    return res.status(400).json({
      error: `This plan allows max ${license.maxAccounts} MT5 account(s). Upgrade or unlink one first.`
    });
  }

  const mt5Accounts = [...(license.mt5Accounts || []), account];
  const activations = [
    ...(license.activations || []),
    { account, at: new Date().toISOString(), ip: req.ip }
  ];

  const user = db.findById('users', req.user.id);
  if (user) {
    const userAccounts = new Set([...(user.mt5Accounts || []), account]);
    db.update('users', user.id, { mt5Accounts: [...userAccounts] });
  }

  const updated = db.update('licenses', license.id, { mt5Accounts, activations });
  res.json({
    success: true,
    license: updated,
    message: `MT5 account ${account} linked. Attach MegaFXPro on that account and enable AutoTrading.`
  });
});

router.post('/:id/unlink-account', authRequired, (req, res) => {
  const { mt5Account } = req.body;
  const account = String(mt5Account || '').trim();
  const license = db.findById('licenses', req.params.id);
  if (!license || license.userId !== req.user.id) {
    return res.status(404).json({ error: 'License not found' });
  }
  const mt5Accounts = (license.mt5Accounts || []).filter(a => a !== account);
  const updated = db.update('licenses', license.id, { mt5Accounts });
  res.json({ success: true, license: updated });
});

router.post('/validate', (req, res) => {
  const key = String(req.body.key || '').trim();
  const account = String(req.body.account || '').trim();

  if (!key) return res.json({ valid: false, error: 'License key required' });

  const license = db.findOne('licenses', l => l.key === key);
  if (!license || !isLicenseValid(license)) {
    return res.json({ valid: false, error: 'Invalid or expired license' });
  }

  if (license.mt5Accounts && license.mt5Accounts.length > 0) {
    if (!account || !license.mt5Accounts.includes(account)) {
      return res.json({
        valid: false,
        error: 'This MT5 account is not linked to the license. Link it in the Member Dashboard first.'
      });
    }
  } else if (account) {
    db.update('licenses', license.id, {
      mt5Accounts: [account],
      activations: [
        ...(license.activations || []),
        { account, at: new Date().toISOString(), source: 'ea_soft_bind' }
      ]
    });
  }

  res.json({
    valid: true,
    plan: license.plan,
    expiresAt: license.expiresAt,
    maxAccounts: license.maxAccounts,
    accounts: license.mt5Accounts || (account ? [account] : [])
  });
});

router.get('/', adminRequired, (req, res) => {
  res.json(db.read('licenses'));
});

router.post('/:id/revoke', adminRequired, (req, res) => {
  const updated = db.update('licenses', req.params.id, { status: 'revoked' });
  if (!updated) return res.status(404).json({ error: 'Not found' });
  res.json({ success: true, license: updated });
});

module.exports = router;
