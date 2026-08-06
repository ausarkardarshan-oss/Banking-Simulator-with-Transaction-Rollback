/* ==========================================================
   VAULTRIX — Database Layer
   Uses better-sqlite3 (synchronous SQLite driver).
   On first run: creates all tables and seeds demo data.
========================================================== */

const Database = require('better-sqlite3');
const bcrypt   = require('bcryptjs');
const path     = require('path');

const DB_PATH = path.join(__dirname, 'vaultrix.db');
const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/* ----------------------------------------------------------
   SCHEMA — create tables if they don't exist
---------------------------------------------------------- */
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    username    TEXT UNIQUE NOT NULL,
    email       TEXT UNIQUE NOT NULL,
    mobile      TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    avatar      TEXT DEFAULT '',
    created_at  TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS customers (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    phone      TEXT NOT NULL,
    email      TEXT NOT NULL,
    address    TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id            TEXT PRIMARY KEY,
    customer_id   TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    customer_name TEXT NOT NULL,
    type          TEXT NOT NULL,
    balance       REAL NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'Active',
    created_at    TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id              TEXT PRIMARY KEY,
    type            TEXT NOT NULL,
    amount          REAL NOT NULL,
    from_account    TEXT DEFAULT '—',
    to_account      TEXT DEFAULT '—',
    status          TEXT NOT NULL,
    rollback_status TEXT NOT NULL DEFAULT 'N/A',
    created_at      TEXT DEFAULT (datetime('now','localtime'))
  );
`);

/* ----------------------------------------------------------
   SEED — only runs when tables are empty
---------------------------------------------------------- */
function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (userCount > 0) return; // already seeded

  console.log('🌱  Seeding demo data…');

  const hash = bcrypt.hashSync('demo123', 10);

  // Demo user
  db.prepare(`INSERT INTO users (id,name,username,email,mobile,password_hash,avatar) VALUES (?,?,?,?,?,?,?)`)
    .run(
      'USR-0001', 'Aditi Rao', 'demo', 'demo@vaultrix.dev', '9876543210', hash,
      'https://api.dicebear.com/7.x/notionists/svg?seed=Admin&backgroundColor=b6e3f4'
    );

  // Demo customers
  const customers = [
    { id: 'CUS-1001', name: 'Rahul Mehta',      phone: '9812345678', email: 'rahul.mehta@mail.com',      address: '42, Pune' },
    { id: 'CUS-1002', name: 'Sneha Kulkarni',   phone: '9823456789', email: 'sneha.kulkarni@mail.com',   address: '17, Mumbai' },
    { id: 'CUS-1003', name: 'Aditya Sharma',    phone: '9834567890', email: 'aditya.sharma@mail.com',    address: '89, Bengaluru' },
    { id: 'CUS-1004', name: 'Priya Nair',        phone: '9845678901', email: 'priya.nair@mail.com',       address: '5, Delhi' },
  ];
  const insertCust = db.prepare('INSERT INTO customers (id,name,phone,email,address) VALUES (?,?,?,?,?)');
  customers.forEach(c => insertCust.run(c.id, c.name, c.phone, c.email, c.address));

  // One account per customer
  const accounts = [
    { id: 'AC200001', customer_id: 'CUS-1001', customer_name: 'Rahul Mehta',    type: 'Savings',       balance: 184500, status: 'Active' },
    { id: 'AC200002', customer_id: 'CUS-1002', customer_name: 'Sneha Kulkarni', type: 'Current',       balance: 237800, status: 'Active' },
    { id: 'AC200003', customer_id: 'CUS-1003', customer_name: 'Aditya Sharma',  type: 'Fixed Deposit', balance: 500000, status: 'Active' },
    { id: 'AC200004', customer_id: 'CUS-1004', customer_name: 'Priya Nair',     type: 'Savings',       balance: 92300,  status: 'Active' },
  ];
  const insertAcc = db.prepare('INSERT INTO accounts (id,customer_id,customer_name,type,balance,status) VALUES (?,?,?,?,?,?)');
  accounts.forEach(a => insertAcc.run(a.id, a.customer_id, a.customer_name, a.type, a.balance, a.status));

  // Sample transactions
  const txns = [
    { id: 'TXN-9000', type: 'Deposit',  amount: 15000, from: '—',        to: 'AC200001', status: 'Success',     rb: 'Eligible' },
    { id: 'TXN-9001', type: 'Withdraw', amount: 5200,  from: 'AC200002', to: '—',        status: 'Success',     rb: 'Eligible' },
    { id: 'TXN-9002', type: 'Transfer', amount: 10000, from: 'AC200001', to: 'AC200003', status: 'Success',     rb: 'Eligible' },
    { id: 'TXN-9003', type: 'Deposit',  amount: 8000,  from: '—',        to: 'AC200004', status: 'Success',     rb: 'Eligible' },
    { id: 'TXN-9004', type: 'Withdraw', amount: 100000,from: 'AC200003', to: '—',        status: 'Failed',      rb: 'N/A'      },
    { id: 'TXN-9005', type: 'Transfer', amount: 3000,  from: 'AC200002', to: 'AC200004', status: 'Success',     rb: 'Eligible' },
    { id: 'TXN-9006', type: 'Deposit',  amount: 22000, from: '—',        to: 'AC200002', status: 'Rolled Back', rb: 'Rolled Back' },
    { id: 'TXN-9007', type: 'Withdraw', amount: 4500,  from: 'AC200001', to: '—',        status: 'Success',     rb: 'Eligible' },
  ];
  const insertTxn = db.prepare(`
    INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status,created_at)
    VALUES (?,?,?,?,?,?,?,datetime('now','localtime',? || ' days'))
  `);
  txns.forEach((t, i) => insertTxn.run(t.id, t.type, t.amount, t.from, t.to, t.status, t.rb, `-${i}`));

  console.log('✅  Seed complete. Demo login → username: demo | password: demo123');
}

seedIfEmpty();

module.exports = db;
