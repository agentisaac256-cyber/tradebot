const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

/**
 * Generate a professional license key: MFX-XXXX-XXXX-XXXX-XXXX
 */
function generateLicenseKey() {
  const segments = [];
  for (let i = 0; i < 4; i++) {
    segments.push(crypto.randomBytes(2).toString('hex').toUpperCase());
  }
  return `MFX-${segments.join('-')}`;
}

/**
 * Create license record
 * plan: starter | pro | lifetime
 * mt5Accounts: array of account numbers (locked)
 */
function createLicense({ userId, plan, mt5Accounts = [], email, paymentId = null }) {
  const now = new Date();
  let expiresAt = null;
  let maxAccounts = 1;

  if (plan === 'starter') {
    expiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000); // 6 months
    maxAccounts = 1;
  } else if (plan === 'pro') {
    expiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000); // 12 months
    maxAccounts = 3;
  } else if (plan === 'lifetime') {
    expiresAt = null; // never
    maxAccounts = 999;
  }

  return {
    id: uuidv4(),
    key: generateLicenseKey(),
    userId,
    email,
    plan,
    paymentId,
    status: 'active', // active | expired | revoked | pending
    mt5Accounts: mt5Accounts.slice(0, maxAccounts),
    maxAccounts,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    activations: []
  };
}

function isLicenseValid(license) {
  if (!license || license.status !== 'active') return false;
  if (license.expiresAt && new Date(license.expiresAt) < new Date()) return false;
  return true;
}

module.exports = { generateLicenseKey, createLicense, isLicenseValid };
