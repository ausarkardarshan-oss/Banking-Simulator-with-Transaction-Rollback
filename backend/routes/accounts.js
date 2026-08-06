/* ==========================================================
   VAULTRIX — Account Routes
   GET    /api/accounts
   POST   /api/accounts
   PUT    /api/accounts/:id
   DELETE /api/accounts/:id
========================================================== */

const router = require('express').Router();
const db     = require('../database/db');

function pad(n, len = 6) { return String(n).padStart(len, '0'); }

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  next();
}

/* ---------- GET /api/accounts ---------- */
router.get('/', requireAuth, (req, res) => {
  const accounts = db.prepare('SELECT * FROM accounts ORDER BY created_at DESC').all();
  res.json(accounts);
});

/* ---------- POST /api/accounts ---------- */
router.post('/', requireAuth, (req, res) => {
  const { customer_id, type, balance, status } = req.body;

  if (!customer_id || !type)
    return res.status(400).json({ error: 'Customer and account type are required.' });

  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(customer_id);
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  const count = db.prepare('SELECT COUNT(*) as c FROM accounts').get().c;
  const id    = 'AC' + pad(200001 + count);

  db.prepare('INSERT INTO accounts (id,customer_id,customer_name,type,balance,status) VALUES (?,?,?,?,?,?)')
    .run(id, customer_id, customer.name, type, Number(balance) || 0, status || 'Active');

  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
  res.status(201).json(account);
});

/* ---------- PUT /api/accounts/:id ---------- */
router.put('/:id', requireAuth, (req, res) => {
  const { customer_id, type, balance, status } = req.body;
  const { id } = req.params;

  const exists = db.prepare('SELECT id FROM accounts WHERE id=?').get(id);
  if (!exists) return res.status(404).json({ error: 'Account not found.' });

  let customerName = null;
  if (customer_id) {
    const cust = db.prepare('SELECT name FROM customers WHERE id=?').get(customer_id);
    if (!cust) return res.status(404).json({ error: 'Customer not found.' });
    customerName = cust.name;
  } else {
    customerName = db.prepare('SELECT customer_name FROM accounts WHERE id=?').get(id).customer_name;
  }

  db.prepare('UPDATE accounts SET customer_id=?,customer_name=?,type=?,balance=?,status=? WHERE id=?')
    .run(customer_id, customerName, type, Number(balance), status, id);

  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
  res.json(account);
});

/* ---------- DELETE /api/accounts/:id ---------- */
router.delete('/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const exists = db.prepare('SELECT id FROM accounts WHERE id=?').get(id);
  if (!exists) return res.status(404).json({ error: 'Account not found.' });

  db.prepare('DELETE FROM accounts WHERE id=?').run(id);
  res.json({ message: `Account ${id} deleted.` });
});

module.exports = router;
