/* ==========================================================
   VAULTRIX — Database Layer (Turso / libSQL)
   Uses @libsql/client:
   - On Vercel / production: connects via TURSO_DATABASE_URL + TURSO_AUTH_TOKEN
   - Locally (when env unset): uses file:backend/database/vaultrix.db
   On first run: creates all tables, indexes, and upgrades columns.
========================================================== */

const path = require('path');

const rawUrl   = process.env.TURSO_DATABASE_URL;
const isRemote = Boolean(rawUrl && !rawUrl.startsWith('file:'));

if (process.env.VERCEL && !isRemote) {
  throw new Error('TURSO_DATABASE_URL must be set to a remote Turso libsql:// or https:// URL on Vercel.');
}

const { createClient } = isRemote
  ? require('@libsql/client/web')
  : require('@libsql/client');

const localDbPath = path.join(__dirname, 'vaultrix.db').replace(/\\/g, '/');
const dbUrl       = rawUrl || `file:${localDbPath}`;

const client = createClient({
  url: dbUrl,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
  ...(isRemote ? {} : { timeout: 5000 }),
});

/**
 * Execute a query and return the first row or null.
 */
async function get(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return rs.rows[0] || null;
}

/**
 * Execute a query and return all matching rows.
 */
async function all(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return rs.rows;
}

/**
 * Execute a write or DDL statement.
 */
async function run(sql, args = []) {
  return client.execute({ sql, args });
}

/**
 * Run an interactive ACID write transaction with automatic rollback on error.
 */
async function transaction(fn) {
  const tx = await client.transaction('write');
  const txApi = {
    get: async (sql, args = []) => (await tx.execute({ sql, args })).rows[0] || null,
    all: async (sql, args = []) => (await tx.execute({ sql, args })).rows,
    run: async (sql, args = []) => tx.execute({ sql, args }),
  };
  try {
    const result = await fn(txApi);
    await tx.commit();
    return result;
  } catch (err) {
    try { await tx.rollback(); } catch { /* ignore rollback error */ }
    throw err;
  } finally {
    tx.close();
  }
}

/**
 * Ensure expected columns exist when upgrading an older SQLite/libSQL database.
 */
async function ensureColumn(table, column, definition) {
  const cols = await all(`PRAGMA table_info(${table})`);
  if (!cols.some(c => c.name === column)) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Initialize schema, indexes, column upgrades, and initial Super Admin promotion.
 */
async function initDb() {
  if (!isRemote) {
    await run('PRAGMA journal_mode = WAL');
  }
  await run('PRAGMA foreign_keys = ON');

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      username      TEXT UNIQUE NOT NULL,
      email         TEXT UNIQUE NOT NULL,
      mobile        TEXT DEFAULT '',
      password_hash TEXT NOT NULL,
      avatar        TEXT DEFAULT '',
      role          TEXT NOT NULL DEFAULT 'user',
      status        TEXT NOT NULL DEFAULT 'Active',
      created_at    TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      phone      TEXT NOT NULL,
      email      TEXT NOT NULL,
      address    TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      customer_id   TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL,
      type          TEXT NOT NULL,
      balance       REAL NOT NULL DEFAULT 0,
      status        TEXT NOT NULL DEFAULT 'Active',
      created_at    TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type            TEXT NOT NULL,
      amount          REAL NOT NULL,
      from_account    TEXT DEFAULT '—',
      to_account      TEXT DEFAULT '—',
      status          TEXT NOT NULL,
      rollback_status TEXT NOT NULL DEFAULT 'N/A',
      created_at      TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      sid        TEXT PRIMARY KEY,
      sess       TEXT NOT NULL,
      expired_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL DEFAULT 'System',
      action     TEXT NOT NULL,
      target     TEXT DEFAULT '—',
      details    TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash  TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts   INTEGER NOT NULL DEFAULT 0,
      used       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  await ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
  await ensureColumn('users', 'status', "TEXT NOT NULL DEFAULT 'Active'");
  for (const t of ['customers', 'accounts', 'transactions']) {
    await ensureColumn(t, 'user_id', 'TEXT REFERENCES users(id) ON DELETE CASCADE');
  }

  // Promote the earliest existing user to super_admin if none is assigned yet.
  const saRow = await get("SELECT COUNT(*) AS c FROM users WHERE role='super_admin'");
  if (Number(saRow?.c || 0) === 0) {
    const firstUser = await get('SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1');
    if (firstUser) {
      await run("UPDATE users SET role='super_admin' WHERE id=?", [firstUser.id]);
    }
  }

  await client.executeMultiple(`
    CREATE INDEX IF NOT EXISTS idx_customers_user_id     ON customers(user_id);
    CREATE INDEX IF NOT EXISTS idx_accounts_user_id      ON accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_user_id  ON transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expired_at   ON sessions(expired_at);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id      ON audit_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at   ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_password_resets_user_id ON password_resets(user_id);
  `);
}

let readyPromise = null;
function getReady() {
  if (!readyPromise) {
    readyPromise = initDb().catch(err => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

/**
 * Generate the next globally unique prefixed ID for a table.
 */
async function nextId(table, prefix, minBase, padLen) {
  const startPos = prefix.length + 1;
  const row = await get(
    `SELECT MAX(CAST(SUBSTR(id, ?) AS INTEGER)) AS maxNum FROM ${table} WHERE id LIKE ?`,
    [startPos, `${prefix}%`]
  );
  const maxVal = row && row.maxNum ? Number(row.maxNum) : minBase;
  const nextNum = Math.max(minBase, maxVal) + 1;
  return prefix + String(nextNum).padStart(padLen, '0');
}

/**
 * Append a structured event row to audit_logs.
 */
async function logAudit(userId, actorName, action, target = '—', details = '', executor = null) {
  try {
    const runner = executor || { run };
    await runner.run(
      'INSERT INTO audit_logs (user_id, actor_name, action, target, details) VALUES (?, ?, ?, ?, ?)',
      [userId || null, actorName || 'System', action, target || '—', details || '']
    );
  } catch {
    // Keep primary banking actions resilient even if audit write fails
  }
}

module.exports = {
  client,
  get ready() { return getReady(); },
  get,
  all,
  run,
  transaction,
  nextId,
  logAudit,
};
