/* ==========================================================
   VAULTRIX — Customer Routes
   GET    /api/customers
   POST   /api/customers
   PUT    /api/customers/:id
   DELETE /api/customers/:id
========================================================== */

const router = require('express').Router();
const db     = require('../database/db');

function pad(n, len = 4) { return String(n).padStart(len, '0'); }

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  next();
}

/* ---------- GET /api/customers ---------- */
router.get('/', requireAuth, (req, res) => {
  const customers = db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all();
  res.json(customers);
});

/* ---------- POST /api/customers ---------- */
router.post('/', requireAuth, (req, res) => {
  const { name, phone, email, address } = req.body;

  if (!name || !phone || !email || !address)
    return res.status(400).json({ error: 'All fields are required.' });
  if (!/^[0-9]{10}$/.test(phone))
    return res.status(400).json({ error: 'Phone must be exactly 10 digits.' });

  const count = db.prepare('SELECT COUNT(*) as c FROM customers').get().c;
  const id    = 'CUS-' + pad(1001 + count);

  db.prepare('INSERT INTO customers (id,name,phone,email,address) VALUES (?,?,?,?,?)')
    .run(id, name.trim(), phone.trim(), email.trim(), address.trim());

  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(id);
  res.status(201).json(customer);
});

/* ---------- PUT /api/customers/:id ---------- */
router.put('/:id', requireAuth, (req, res) => {
  const { name, phone, email, address } = req.body;
  const { id } = req.params;

  const exists = db.prepare('SELECT id FROM customers WHERE id=?').get(id);
  if (!exists) return res.status(404).json({ error: 'Customer not found.' });

  if (phone && !/^[0-9]{10}$/.test(phone))
    return res.status(400).json({ error: 'Phone must be exactly 10 digits.' });

  db.prepare('UPDATE customers SET name=?,phone=?,email=?,address=? WHERE id=?')
    .run(name, phone, email, address, id);

  // Sync customer_name in accounts table
  db.prepare('UPDATE accounts SET customer_name=? WHERE customer_id=?').run(name, id);

  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(id);
  res.json(customer);
});

/* ---------- DELETE /api/customers/:id ---------- */
router.delete('/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const exists = db.prepare('SELECT id FROM customers WHERE id=?').get(id);
  if (!exists) return res.status(404).json({ error: 'Customer not found.' });

  db.prepare('DELETE FROM customers WHERE id=?').run(id);
  res.json({ message: `Customer ${id} deleted.` });
});

module.exports = router;
