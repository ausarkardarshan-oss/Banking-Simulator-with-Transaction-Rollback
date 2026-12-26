/* ==========================================================
   VAULTRIX — Customer Routes
   GET    /api/customers
   POST   /api/customers
   PUT    /api/customers/:id
   DELETE /api/customers/:id
========================================================== */

const router       = require('express').Router();
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth } = require('../middleware/auth');

/* ---------- GET /api/customers ---------- */
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const customers = await db.all(
    'SELECT * FROM customers WHERE user_id=? ORDER BY created_at DESC',
    [req.session.userId]
  );
  res.json(customers);
}));

/* ---------- POST /api/customers ---------- */
router.post('/', requireAuth, asyncHandler(async (req, res) => {
  const { name, phone, email, address } = req.body;

  if (!name || !phone || !email || !address)
    return res.status(400).json({ error: 'All fields are required.' });
  if (!/^[0-9]{10}$/.test(phone))
    return res.status(400).json({ error: 'Phone must be exactly 10 digits.' });

  const id = await db.nextId('customers', 'CUS-', 1000, 4);

  await db.run(
    'INSERT INTO customers (id,user_id,name,phone,email,address) VALUES (?,?,?,?,?,?)',
    [id, req.session.userId, name.trim(), phone.trim(), email.trim(), address.trim()]
  );

  await db.logAudit(req.session.userId, req.user.username, 'CUSTOMER_CREATE', id, `Created customer ${name.trim()}`);
  const customer = await db.get('SELECT * FROM customers WHERE id=? AND user_id=?', [id, req.session.userId]);
  res.status(201).json(customer);
}));

/* ---------- PUT /api/customers/:id ---------- */
router.put('/:id', requireAuth, asyncHandler(async (req, res) => {
  const { name, phone, email, address } = req.body;
  const { id } = req.params;

  const exists = await db.get('SELECT id FROM customers WHERE id=? AND user_id=?', [id, req.session.userId]);
  if (!exists) return res.status(404).json({ error: 'Customer not found.' });

  if (phone && !/^[0-9]{10}$/.test(phone))
    return res.status(400).json({ error: 'Phone must be exactly 10 digits.' });

  await db.run(
    'UPDATE customers SET name=?,phone=?,email=?,address=? WHERE id=? AND user_id=?',
    [name, phone, email, address, id, req.session.userId]
  );

  // Sync customer_name in accounts table for this tenant
  await db.run(
    'UPDATE accounts SET customer_name=? WHERE customer_id=? AND user_id=?',
    [name, id, req.session.userId]
  );

  await db.logAudit(req.session.userId, req.user.username, 'CUSTOMER_UPDATE', id, `Updated customer ${name}`);
  const customer = await db.get('SELECT * FROM customers WHERE id=? AND user_id=?', [id, req.session.userId]);
  res.json(customer);
}));

/* ---------- DELETE /api/customers/:id ---------- */
router.delete('/:id', requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const exists = await db.get('SELECT id FROM customers WHERE id=? AND user_id=?', [id, req.session.userId]);
  if (!exists) return res.status(404).json({ error: 'Customer not found.' });

  await db.run('DELETE FROM customers WHERE id=? AND user_id=?', [id, req.session.userId]);
  await db.logAudit(req.session.userId, req.user.username, 'CUSTOMER_DELETE', id, 'Deleted customer');
  res.json({ message: `Customer ${id} deleted.` });
}));

module.exports = router;
