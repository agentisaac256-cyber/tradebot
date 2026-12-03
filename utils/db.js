const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILES = {
  users: path.join(DATA_DIR, 'users.json'),
  licenses: path.join(DATA_DIR, 'licenses.json'),
  payments: path.join(DATA_DIR, 'payments.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
  trades: path.join(DATA_DIR, 'trades.json')
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const [key, f] of Object.entries(FILES)) {
    if (!fs.existsSync(f)) {
      if (key === 'settings') {
        fs.writeFileSync(f, JSON.stringify({
          siteName: 'MegaFXPro',
          maintenance: false,
          allowRegistrations: true,
          eaVersion: '1.2.0',
          eaFilename: 'MegaFXPro.ex5',
          marketPairs: ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'XAUUSD']
        }, null, 2));
      } else {
        fs.writeFileSync(f, '[]');
      }
    }
  }
}

function read(collection) {
  ensureDir();
  const raw = fs.readFileSync(FILES[collection], 'utf8');
  try {
    return JSON.parse(raw);
  } catch {
    return collection === 'settings' ? {} : [];
  }
}

function write(collection, data) {
  ensureDir();
  // Atomic write for better data integrity
  const tmp = FILES[collection] + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILES[collection]);
}

function findById(collection, id) {
  const items = read(collection);
  return items.find(i => i.id === id);
}

function findOne(collection, predicate) {
  const items = read(collection);
  return items.find(predicate);
}

function insert(collection, item) {
  const items = read(collection);
  items.push(item);
  write(collection, items);
  return item;
}

function update(collection, id, updates) {
  const items = read(collection);
  const idx = items.findIndex(i => i.id === id);
  if (idx === -1) return null;
  items[idx] = { ...items[idx], ...updates, updatedAt: new Date().toISOString() };
  write(collection, items);
  return items[idx];
}

function remove(collection, id) {
  let items = read(collection);
  const before = items.length;
  items = items.filter(i => i.id !== id);
  write(collection, items);
  return before !== items.length;
}

// Simple integrity helper
function dataFingerprint() {
  ensureDir();
  const hashes = {};
  for (const [k, f] of Object.entries(FILES)) {
    if (fs.existsSync(f)) {
      hashes[k] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
    }
  }
  return hashes;
}

module.exports = { read, write, findById, findOne, insert, update, remove, ensureDir, dataFingerprint };
