require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('./utils/db');

// Optional security packages (install with: npm install helmet express-rate-limit)
let helmet, rateLimit;
try { helmet = require('helmet'); } catch (_) { helmet = null; }
try { rateLimit = require('express-rate-limit'); } catch (_) { rateLimit = null; }

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Ensure data + seed admin
db.ensureDir();
(async () => {
  const users = db.read('users');
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@megafxpro.com';
  if (!users.find(u => u.email === adminEmail)) {
    const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'Admin@MegaFX2026!', 12);
    db.insert('users', {
      id: uuidv4(),
      name: 'Administrator',
      email: adminEmail,
      password: hash,
      role: 'admin',
      mt5Accounts: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    console.log('Admin user seeded:', adminEmail);
  }
})();

// ========== SECURITY ==========
if (helmet) {
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  }));
} else {
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
}

app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

if (rateLimit) {
  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: isProd ? 300 : 2000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' }
  });
  app.use(globalLimiter);
  app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, message: { error: 'Too many auth attempts.' } }));
  app.use('/api/payments', rateLimit({ windowMs: 10 * 60 * 1000, max: 20, message: { error: 'Too many payment requests.' } }));
}

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser(process.env.SESSION_SECRET || 'change-me'));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: isProd ? '1d' : 0,
  etag: true
}));

app.disable('x-powered-by');

// ========== API ROUTES ==========
app.use('/api/auth', require('./routes/auth'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/licenses', require('./routes/licenses'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/market', require('./routes/market'));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'MegaFXPro',
    version: '1.2.0',
    time: new Date().toISOString()
  });
});

// Download EA (protected)
app.get('/download/ea', require('./middleware/auth').authRequired, (req, res) => {
  const licenses = db.read('licenses').filter(l => l.userId === req.user.id && l.status === 'active');
  if (licenses.length === 0) {
    return res.status(403).json({ error: 'Active license required to download' });
  }
  const settings = db.read('settings');
  const file = path.join(__dirname, 'uploads', settings.eaFilename || 'MegaFXPro.ex5');
  if (!require('fs').existsSync(file)) {
    return res.status(404).send('EA file not yet uploaded by admin. Contact support or compile the .mq5 from the mql5 folder.');
  }
  res.download(file, settings.eaFilename || 'MegaFXPro.ex5');
});

app.get('/download/source', require('./middleware/auth').authRequired, (req, res) => {
  const licenses = db.read('licenses').filter(l => l.userId === req.user.id && l.status === 'active');
  if (licenses.length === 0) {
    return res.status(403).json({ error: 'Active license required' });
  }
  const file = path.join(__dirname, 'mql5', 'MegaFXPro.mq5');
  if (!require('fs').existsSync(file)) {
    return res.status(404).send('Source not found');
  }
  res.download(file, 'MegaFXPro.mq5');
});

// Pages
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'public', 'register.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/pricing', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use('/api/*', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
  console.error('[ERROR]', err.message || err);
  res.status(err.status || 500).json({
    error: isProd ? 'Internal server error' : (err.message || 'Error')
  });
});

app.listen(PORT, () => {
  console.log(`MegaFXPro v1.2.0 running at http://localhost:${PORT}`);
  console.log(`Admin: ${process.env.ADMIN_EMAIL}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  if (!helmet) console.log('Note: run npm install helmet express-rate-limit for full security headers + rate limiting');
});
