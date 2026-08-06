/* ==========================================================
   VAULTRIX — Express Server Entry Point
   Serves the frontend as static files and mounts all REST routes.
   Run: node server.js
   Default: http://localhost:3000
========================================================== */

const express = require('express');
const session = require('express-session');
const cors    = require('cors');
const path    = require('path');

// Initialize DB (creates tables + seeds on first run)
require('./database/db');

const app  = express();
const PORT = process.env.PORT || 3000;

/* ----------------------------------------------------------
   MIDDLEWARE
---------------------------------------------------------- */
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// Session (in-memory store — suitable for case study demos)
app.use(session({
  secret: 'vaultrix-secret-key-2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 24 hours
}));

// CORS (allows same-origin and local dev)
app.use(cors({ origin: true, credentials: true }));

/* ----------------------------------------------------------
   API ROUTES
---------------------------------------------------------- */
app.use('/api/auth',         require('./routes/auth'));
app.use('/api/customers',    require('./routes/customers'));
app.use('/api/accounts',     require('./routes/accounts'));
app.use('/api/transactions', require('./routes/transactions'));

// Live dynamic stats endpoint
app.get('/api/stats', (req, res) => {
  const db = require('./database/db');
  const totalCustomers = db.prepare('SELECT COUNT(*) as c FROM customers').get().c;
  const totalAccounts  = db.prepare('SELECT COUNT(*) as c FROM accounts').get().c;
  const totalBalance   = db.prepare('SELECT COALESCE(SUM(balance), 0) as s FROM accounts').get().s;
  const totalTxns      = db.prepare('SELECT COUNT(*) as c FROM transactions').get().c;
  const successTxns    = db.prepare("SELECT COUNT(*) as c FROM transactions WHERE status='Success'").get().c;
  const failedTxns     = db.prepare("SELECT COUNT(*) as c FROM transactions WHERE status='Failed'").get().c;
  const rollbackTxns   = db.prepare("SELECT COUNT(*) as c FROM transactions WHERE status='Rolled Back'").get().c;
  const primaryAccount = db.prepare("SELECT * FROM accounts ORDER BY balance DESC LIMIT 1").get();

  res.json({
    totalCustomers,
    totalAccounts,
    totalBalance,
    totalTransactions: totalTxns,
    successfulTransactions: successTxns,
    failedTransactions: failedTxns,
    rollbackCount: rollbackTxns,
    primaryAccount: primaryAccount || null
  });
});

/* ----------------------------------------------------------
   SERVE FRONTEND (static files from /frontend)
---------------------------------------------------------- */
const FRONTEND = path.join(__dirname, '..', 'frontend');
app.use(express.static(FRONTEND));

// SPA fallback — serve index.html for all non-API routes
app.get('*', (req, res) => {
  res.sendFile(path.join(FRONTEND, 'index.html'));
});

/* ----------------------------------------------------------
   ERROR HANDLER
---------------------------------------------------------- */
app.use((err, req, res, next) => {
  console.error('Server error:', err.message);
  res.status(500).json({ error: err.message || 'Internal Server Error' });
});

/* ----------------------------------------------------------
   START
---------------------------------------------------------- */
app.listen(PORT, () => {
  console.log(`\n🏦  Vaultrix is running at http://localhost:${PORT}`);
  console.log(`    Frontend : http://localhost:${PORT}`);
  console.log(`    API base : http://localhost:${PORT}/api`);
  console.log(`    Demo creds: demo / demo123\n`);
});
