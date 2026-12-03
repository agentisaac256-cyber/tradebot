const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../utils/db');
const { createLicense } = require('../utils/license');
const marz = require('../utils/marz');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

const PRICES = {
  starter: Number(process.env.PRICE_STARTER) || 30,
  pro: Number(process.env.PRICE_PRO) || 90,
  lifetime: Number(process.env.PRICE_LIFETIME) || 300
};

/**
 * Activate license immediately when payment is confirmed successful.
 * Idempotent – will not create duplicate licenses for the same payment.
 */
function activateLicenseForPayment(payment) {
  if (!payment || payment.status === 'completed') return null;

  // Prevent double activation
  const existing = db.read('licenses').find(l => l.paymentId === payment.id || (l.userId === payment.userId && l.plan === payment.plan && l.status === 'active' && !l.expiresAt));
  if (existing && payment.plan === 'lifetime') {
    db.update('payments', payment.id, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      licenseId: existing.id
    });
    return existing;
  }

  const license = createLicense({
    userId: payment.userId,
    plan: payment.plan,
    email: payment.email,
    mt5Accounts: [],
    paymentId: payment.id
  });
  db.insert('licenses', license);
  db.update('payments', payment.id, {
    status: 'completed',
    completedAt: new Date().toISOString(),
    licenseId: license.id
  });
  console.log(`[ACTIVATION] License ${license.key} activated immediately for payment ${payment.id} (user ${payment.userId})`);
  return license;
}

// Initiate payment (Marz card / mobile money)
router.post('/initiate', authRequired, async (req, res) => {
  try {
    const { plan, method = 'card', phone_number, country = 'UG' } = req.body;
    if (!['starter', 'pro', 'lifetime'].includes(plan)) {
      return res.status(400).json({ error: 'Invalid plan' });
    }

    const amountUSD = PRICES[plan];
    // Rough local conversion for mobile money (UGX / KES). Card can use local or USD depending on Marz account.
    const rate = country === 'KE' ? 130 : 3700;
    const amountLocal = Math.round(amountUSD * rate);

    const reference = uuidv4();
    const payment = {
      id: uuidv4(),
      userId: req.user.id,
      email: req.user.email,
      plan,
      amountUSD,
      amountLocal,
      currency: country === 'KE' ? 'KES' : 'UGX',
      method,
      reference,
      status: 'pending',
      provider: 'marz',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    db.insert('payments', payment);

    // Call Marz
    let marzResult = null;
    try {
      marzResult = await marz.collectMoney({
        amount: amountLocal,
        reference,
        country,
        method,
        phone_number: method !== 'card' ? phone_number : undefined,
        description: `MegaFXPro ${plan} license`,
        callback_url: process.env.MARZ_CALLBACK_URL
      });
    } catch (e) {
      console.error('Marz error', e.message || e);
    }

    db.update('payments', payment.id, {
      providerResponse: marzResult,
      status: marzResult?.ok ? 'processing' : 'pending'
    });

    const binanceUid = process.env.BINANCE_UID || '1200097077';

    res.json({
      success: true,
      paymentId: payment.id,
      reference,
      amountUSD,
      plan,
      marz: marzResult?.data || null,
      redirect_url: marzResult?.data?.data?.redirect_url || marzResult?.data?.redirect_url || null,
      binance: {
        uid: binanceUid,
        note: `Alternatively pay ${amountUSD} USDT via Binance Pay / internal transfer to UID ${binanceUid}. Include reference ${reference} in the memo.`
      },
      message: marzResult?.ok
        ? 'Payment initiated. Complete on Marz. Your subscription activates automatically the moment payment succeeds.'
        : 'Payment record created. Use the redirect or Binance. License activates immediately on confirmed payment.'
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to initiate payment' });
  }
});

// Marz webhook / callback – IMMEDIATE activation
router.post('/marz/callback', express.json(), express.urlencoded({ extended: true }), (req, res) => {
  try {
    console.log('Marz callback received:', JSON.stringify(req.body));
    const body = req.body;
    const reference = body.reference || body.data?.transaction?.reference || body.data?.collection?.reference || body.data?.reference;
    const status = (body.status || body.data?.transaction?.status || body.data?.status || '').toLowerCase();
    const event = (body.event || body.type || '').toLowerCase();

    if (!reference) {
      return res.status(200).send('OK');
    }

    const payment = db.findOne('payments', p => p.reference === reference);
    if (!payment) {
      console.log('Callback: payment not found for reference', reference);
      return res.status(200).send('OK');
    }

    const successStatuses = ['success', 'completed', 'successful', 'paid', 'confirmed'];
    const isSuccess = successStatuses.includes(status) || event.includes('successful') || event.includes('success') || event.includes('completed');

    if (isSuccess) {
      const license = activateLicenseForPayment(payment);
      if (license) {
        console.log(`Immediate activation done: ${license.key}`);
      }
    } else if (['failed', 'cancelled', 'canceled', 'rejected'].includes(status)) {
      db.update('payments', payment.id, { status: 'failed' });
    }

    res.status(200).send('OK');
  } catch (e) {
    console.error('Callback error', e);
    res.status(200).send('OK'); // Always 200 so Marz does not retry forever
  }
});

/**
 * Poll / check payment status.
 * Frontend calls this after initiate so subscription becomes active as soon as
 * Marz confirms (or admin marks paid). Also tries to re-check with Marz if still processing.
 */
router.get('/status/:idOrRef', authRequired, async (req, res) => {
  try {
    const key = req.params.idOrRef;
    let payment = db.findById('payments', key) || db.findOne('payments', p => p.reference === key);
    if (!payment || payment.userId !== req.user.id) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    // If already completed, return immediately
    if (payment.status === 'completed') {
      const license = payment.licenseId ? db.findById('licenses', payment.licenseId) : null;
      return res.json({
        status: 'completed',
        payment,
        license: license ? { id: license.id, key: license.key, plan: license.plan, expiresAt: license.expiresAt } : null,
        activated: true
      });
    }

    // Optional: try to refresh status from Marz if we have a transaction id
    if (payment.status === 'processing' && payment.providerResponse?.data) {
      try {
        const txId = payment.providerResponse.data?.data?.transaction?.uuid
          || payment.providerResponse.data?.transaction?.uuid
          || payment.providerResponse.data?.uuid;
        if (txId && marz.getTransaction) {
          const tx = await marz.getTransaction(txId);
          const st = (tx?.data?.status || tx?.status || '').toLowerCase();
          if (['success', 'completed', 'successful', 'paid'].includes(st)) {
            const license = activateLicenseForPayment(payment);
            payment = db.findById('payments', payment.id);
            return res.json({
              status: 'completed',
              payment,
              license: license ? { id: license.id, key: license.key, plan: license.plan, expiresAt: license.expiresAt } : null,
              activated: true
            });
          }
        }
      } catch (e) {
        // ignore Marz lookup errors
      }
    }

    res.json({
      status: payment.status,
      payment,
      activated: false
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Status check failed' });
  }
});

// Manual confirm (admin or user after Binance)
router.post('/confirm-binance', authRequired, (req, res) => {
  const { paymentId, txId } = req.body;
  const payment = db.findById('payments', paymentId);
  if (!payment || payment.userId !== req.user.id) {
    return res.status(404).json({ error: 'Payment not found' });
  }
  if (payment.status === 'completed') {
    return res.json({ success: true, message: 'Already completed', activated: true });
  }
  db.update('payments', paymentId, {
    status: 'awaiting_verification',
    binanceTxId: txId || null,
    updatedAt: new Date().toISOString()
  });
  res.json({
    success: true,
    message: 'Submitted for verification. Admin will activate your license shortly after confirming the transfer.'
  });
});

// User payment history
router.get('/my', authRequired, (req, res) => {
  const payments = db.read('payments').filter(p => p.userId === req.user.id);
  res.json(payments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
});

module.exports = router;
