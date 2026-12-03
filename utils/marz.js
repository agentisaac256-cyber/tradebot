/**
 * MarzPay client – Collect money (mobile money / card)
 * Docs: https://wallet.wearemarz.com/documentation
 */
const fetch = require('node-fetch');

const MARZ_API_KEY = process.env.MARZ_API_KEY || '';
const MARZ_API_SECRET = process.env.MARZ_API_SECRET || '';
const MARZ_BASE = process.env.MARZ_BASE || 'https://wallet.wearemarz.com/api/v1';

function getAuthHeader() {
  const credentials = Buffer.from(`${MARZ_API_KEY}:${MARZ_API_SECRET}`).toString('base64');
  return `Basic ${credentials}`;
}

/**
 * Initiate collection (card or mobile money)
 * For card: method = 'card', no phone_number
 * For mobile: phone_number required, country e.g. UG, KE
 */
async function collectMoney({
  amount,
  reference,
  country = 'UG',
  method = 'card', // 'card' | mobile money (omit or use phone)
  phone_number,
  description = 'MegaFXPro License',
  callback_url,
  currency
}) {
  const body = {
    amount: String(Math.round(amount)), // integer in local currency for most markets
    reference,
    country,
    description,
    callback_url: callback_url || process.env.MARZ_CALLBACK_URL
  };

  if (method === 'card') {
    body.method = 'card';
  } else if (phone_number) {
    body.phone_number = phone_number;
  }

  if (currency) body.currency = currency;

  const res = await fetch(`${MARZ_BASE}/collect-money`, {
    method: 'POST',
    headers: {
      Authorization: getAuthHeader(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function getBalance(country = 'UG') {
  const res = await fetch(`${MARZ_BASE}/balance?country=${country}`, {
    headers: { Authorization: getAuthHeader() }
  });
  return res.json().catch(() => ({}));
}

async function getTransaction(uuid) {
  const res = await fetch(`${MARZ_BASE}/transactions/${uuid}`, {
    headers: { Authorization: getAuthHeader() }
  });
  return res.json().catch(() => ({}));
}

module.exports = { collectMoney, getBalance, getTransaction, getAuthHeader };
