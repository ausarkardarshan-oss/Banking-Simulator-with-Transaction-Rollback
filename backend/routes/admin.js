/* ==========================================================
   VAULTRIX — Super Admin Routes
   Platform-wide SaaS tenant management and global metrics.
========================================================== */

const router       = require('express').Router();
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');

router.use(requireAuth, requireSuperAdmin);

/* ---------- GET /api/admin/overview ---------- */
router.get('/overview', asyncHandler(async (req, res) => {
  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    superAdmins,
    totalCustomers,
    totalAccounts,
    totalBalance,
    totalTransactions,
    successTransactions,
    failedTransactions,
    rollbackTransactions,
  ] = await Promise.all([
    db.get('SELECT COUNT(*) AS c FROM users'),
    db.get("SELECT COUNT(*) AS c FROM users WHERE status='Active'"),
    db.get("SELECT COUNT(*) AS c FROM users WHERE status='Suspended'"),
    db.get("SELECT COUNT(*) AS c FROM users WHERE role='super_admin'"),
    db.get('SELECT COUNT(*) AS c FROM customers'),
    db.get('SELECT COUNT(*) AS c FROM accounts'),
    db.get('SELECT COALESCE(SUM(balance), 0) AS s FROM accounts'),
    db.get('SELECT COUNT(*) AS c FROM transactions'),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE status='Success'"),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE status='Failed'"),
    db.get("SELECT COUNT(*) AS c FROM transactions WHERE status='Rolled Back'"),
  ]);

  res.json({
    totalUsers:           Number(totalUsers?.c || 0),
    activeUsers:          Number(activeUsers?.c || 0),
    suspendedUsers:       Number(suspendedUsers?.c || 0),
    superAdmins:          Number(superAdmins?.c || 0),
    totalCustomers:       Number(totalCustomers?.c || 0),
    totalAccounts:        Number(totalAccounts?.c || 0),
    totalBalance:         Number(totalBalance?.s || 0),
    totalTransactions:    Number(totalTransactions?.c || 0),
    successTransactions:  Number(successTransactions?.c || 0),
    failedTransactions:   Number(failedTransactions?.c || 0),
    rollbackTransactions: Number(rollbackTransactions?.c || 0),
  });
}));

/* ---------- GET /api/admin/users ---------- */
router.get('/users', asyncHandler(async (req, res) => {
  const users = await db.all(`
    SELECT
      u.id, u.name, u.username, u.email, u.mobile, u.role, u.status, u.created_at,
      (SELECT COUNT(*) FROM customers c WHERE c.user_id = u.id) AS customerCount,
      (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) AS accountCount,
      (SELECT COALESCE(SUM(a.balance), 0) FROM accounts a WHERE a.user_id = u.id) AS totalBalance,
      (SELECT COUNT(*) FROM transactions t WHERE t.user_id = u.id) AS transactionCount
    FROM users u
    ORDER BY u.created_at DESC, u.id DESC
  `);
  res.json(users);
}));

/* ---------- PATCH /api/admin/users/:id/status ---------- */
router.patch('/users/:id/status', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['Active', 'Suspended'].includes(status))
    return res.status(400).json({ error: "Status must be 'Active' or 'Suspended'." });
  if (id === req.session.userId)
    return res.status(400).json({ error: 'You cannot change your own status.' });

  const exists = await db.get('SELECT id FROM users WHERE id=?', [id]);
  if (!exists) return res.status(404).json({ error: 'User not found.' });

  await db.run('UPDATE users SET status=? WHERE id=?', [status, id]);
  await db.logAudit(req.session.userId, req.user.username, 'ADMIN_USER_STATUS', id, `Set status to ${status}`);
  res.json({ id, status, message: `User ${id} marked as ${status}.` });
}));

/* ---------- PATCH /api/admin/users/:id/role ---------- */
router.patch('/users/:id/role', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;

  if (!['user', 'super_admin'].includes(role))
    return res.status(400).json({ error: "Role must be 'user' or 'super_admin'." });
  if (id === req.session.userId && role !== 'super_admin')
    return res.status(400).json({ error: 'You cannot demote your own Super Admin role.' });

  const exists = await db.get('SELECT id FROM users WHERE id=?', [id]);
  if (!exists) return res.status(404).json({ error: 'User not found.' });

  await db.run('UPDATE users SET role=? WHERE id=?', [role, id]);
  await db.logAudit(req.session.userId, req.user.username, 'ADMIN_USER_ROLE', id, `Set role to ${role}`);
  res.json({ id, role, message: `User ${id} role updated to ${role}.` });
}));

/* ---------- DELETE /api/admin/users/:id ---------- */
router.delete('/users/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;

  if (id === req.session.userId)
    return res.status(400).json({ error: 'You cannot delete your own Super Admin account.' });

  const exists = await db.get('SELECT id FROM users WHERE id=?', [id]);
  if (!exists) return res.status(404).json({ error: 'User not found.' });

  await db.run('DELETE FROM users WHERE id=?', [id]);
  await db.logAudit(req.session.userId, req.user.username, 'ADMIN_USER_DELETE', id, `Deleted tenant user ${id}`);
  res.json({ message: `Tenant user ${id} and all associated data deleted.` });
}));

/* ---------- GET /api/admin/transactions ---------- */
router.get('/transactions', asyncHandler(async (req, res) => {
  const rows = await db.all(`
    SELECT
      t.*,
      u.username AS tenant_username,
      u.name     AS tenant_name
    FROM transactions t
    LEFT JOIN users u ON u.id = t.user_id
    ORDER BY t.created_at DESC
    LIMIT 200
  `);
  res.json(rows);
}));

/* ---------- GET /api/admin/audit-logs ---------- */
router.get('/audit-logs', asyncHandler(async (req, res) => {
  const rows = await db.all(`
    SELECT id, user_id, actor_name, action, target, details, created_at
    FROM audit_logs
    ORDER BY id DESC
    LIMIT 300
  `);
  res.json(rows);
}));

module.exports = router;
