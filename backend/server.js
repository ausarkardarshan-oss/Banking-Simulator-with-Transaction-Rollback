/* ==========================================================
   VAULTRIX — Express Server Entry Point
   Serves the frontend as static files and mounts all REST routes.
   Local run: node server.js  (http://localhost:3000)
   Vercel:    exported via api/index.js
========================================================== */

const express = require('express');
const session = require('express-session');
const cors    = require('cors');
const path    = require('path');

const db                 = require('./database/db');
const asyncHandler       = require('./middleware/asyncHandler');
const { requireAuth }    = require('./middleware/auth');
const SQLiteSessionStore = require('./middleware/sessionStore');

const app  = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);

/* ----------------------------------------------------------
   MIDDLEWARE
---------------------------------------------------------- */
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// Wait for DB schema/migration initialization before handling API calls
app.use('/api', asyncHandler(async (req, res, next) => {
  await db.ready;
  next();
}));

// Persistent Turso / SQLite-backed session store
app.use(session({
  store: new SQLiteSessionStore(db),
  secret: process.env.SESSION_SECRET || 'vaultrix-secret-key-2026',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(process.env.VERCEL),
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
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
app.use('/api/admin',        require('./routes/admin'));

// Live dynamic stats endpoint (tenant-scoped)
app.get('/api/stats', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.session.userId;
  const [
    totalCustomers,
    totalAccounts,
    totalBalance,
    totalTxns,
    successTxns,
    failedTxns,
    rollbackTxns,
    primaryAccount,
  ] = await Promise.all([
    db.get('SELECT COUNT(*) AS c FROM customers WHERE user_id=?', [userId]),
    db.get('SELECT COUNT(*) AS c FROM accounts WHERE user_id=?', [userId]),
    db.get('SELECT COALESCE(SUM(balance), 0) AS s FROM accounts WHERE user_id=?', [userId]),
    db.get('SELECT COUNT(*) AS c FROM transactions WHERE user_id=?', [userId]),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE user_id=? AND status='Success'", [userId]),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE user_id=? AND status='Failed'", [userId]),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE user_id=? AND status='Rolled Back'", [userId]),
    db.get('SELECT * FROM accounts WHERE user_id=? ORDER BY balance DESC LIMIT 1', [userId]),
  ]);

  res.json({
    totalCustomers:         Number(totalCustomers?.c || 0),
    totalAccounts:          Number(totalAccounts?.c || 0),
    totalBalance:           Number(totalBalance?.s || 0),
    totalTransactions:      Number(totalTxns?.c || 0),
    successfulTransactions: Number(successTxns?.c || 0),
    failedTransactions:     Number(failedTxns?.c || 0),
    rollbackCount:          Number(rollbackTxns?.c || 0),
    primaryAccount:         primaryAccount || null
  });
}));

// Tenant-scoped audit logs endpoint
app.get('/api/audit-logs', requireAuth, asyncHandler(async (req, res) => {
  const rows = await db.all(`
    SELECT id, user_id, actor_name, action, target, details, created_at
    FROM audit_logs
    WHERE user_id=?
    ORDER BY id DESC
    LIMIT 200
  `, [req.session.userId]);
  res.json(rows);
}));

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
   START (local server only; Vercel imports the exported app)
---------------------------------------------------------- */
if (require.main === module) {
  db.ready
    .then(() => {
      app.listen(PORT, () => {
        console.log(`\n🏦  Vaultrix is running at http://localhost:${PORT}`);
        console.log(`    Frontend : http://localhost:${PORT}`);
        console.log(`    API base : http://localhost:${PORT}/api\n`);
      });
    })
    .catch(err => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = app;
