/* ==========================================================
   VAULTRIX — Account Routes
   GET    /api/accounts
   POST   /api/accounts
   PUT    /api/accounts/:id
   DELETE /api/accounts/:id
========================================================== */

const router       = require('express').Router();
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth } = require('../middleware/auth');

/* ---------- GET /api/accounts ---------- */
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const accounts = await db.all(
    'SELECT * FROM accounts WHERE user_id=? ORDER BY created_at DESC',
    [req.session.userId]
  );
  res.json(accounts);
}));

/* ---------- POST /api/accounts ---------- */
router.post('/', requireAuth, asyncHandler(async (req, res) => {
  const { customer_id, type, balance, status } = req.body;

  if (!customer_id || !type)
    return res.status(400).json({ error: 'Customer and account type are required.' });

  const customer = await db.get(
    'SELECT * FROM customers WHERE id=? AND user_id=?',
    [customer_id, req.session.userId]
  );
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });

  const id = await db.nextId('accounts', 'AC', 200000, 6);

  await db.run(
    'INSERT INTO accounts (id,user_id,customer_id,customer_name,type,balance,status) VALUES (?,?,?,?,?,?,?)',
    [id, req.session.userId, customer_id, customer.name, type, Number(balance) || 0, status || 'Active']
  );

  await db.logAudit(
    req.session.userId,
    req.user.username,
    'ACCOUNT_CREATE',
    id,
    `${type} account for ${customer.name} (₹${Number(balance) || 0})`
  );
  const account = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [id, req.session.userId]);
  res.status(201).json(account);
}));

/* ---------- PUT /api/accounts/:id ---------- */
router.put('/:id', requireAuth, asyncHandler(async (req, res) => {
  const { customer_id, type, balance, status } = req.body;
  const { id } = req.params;

  const exists = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [id, req.session.userId]);
  if (!exists) return res.status(404).json({ error: 'Account not found.' });

  const targetCustomerId = customer_id || exists.customer_id;
  let customerName = exists.customer_name;
  if (customer_id) {
    const cust = await db.get(
      'SELECT name FROM customers WHERE id=? AND user_id=?',
      [customer_id, req.session.userId]
    );
    if (!cust) return res.status(404).json({ error: 'Customer not found.' });
    customerName = cust.name;
  }

  await db.run(
    'UPDATE accounts SET customer_id=?,customer_name=?,type=?,balance=?,status=? WHERE id=? AND user_id=?',
    [targetCustomerId, customerName, type, Number(balance), status, id, req.session.userId]
  );

  await db.logAudit(req.session.userId, req.user.username, 'ACCOUNT_UPDATE', id, `${type} (${status}), balance ₹${Number(balance)}`);
  const account = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [id, req.session.userId]);
  res.json(account);
}));

/* ---------- DELETE /api/accounts/:id ---------- */
router.delete('/:id', requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const exists = await db.get('SELECT id FROM accounts WHERE id=? AND user_id=?', [id, req.session.userId]);
  if (!exists) return res.status(404).json({ error: 'Account not found.' });

  await db.run('DELETE FROM accounts WHERE id=? AND user_id=?', [id, req.session.userId]);
  await db.logAudit(req.session.userId, req.user.username, 'ACCOUNT_DELETE', id, 'Deleted account');
  res.json({ message: `Account ${id} deleted.` });
}));

module.exports = router;
