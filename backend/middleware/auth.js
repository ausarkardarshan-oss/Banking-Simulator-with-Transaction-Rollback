/* ==========================================================
   VAULTRIX — Auth & Role Middleware
   Ensures routes are accessed only by authenticated, active
   tenants or by a Super Admin.
========================================================== */

const db = require('../database/db');
const asyncHandler = require('./asyncHandler');

/**
 * Rejects unauthenticated or suspended users and attaches req.user.
 */
const requireAuth = asyncHandler(async (req, res, next) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const user = await db.get('SELECT id, username, role, status FROM users WHERE id=?', [req.session.userId]);
  if (!user) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (user.status === 'Suspended') {
    return res.status(403).json({ error: 'Your account is suspended. Contact the Super Admin.' });
  }
  req.user = user;
  next();
});

/**
 * Restricts route access to users with role === 'super_admin'.
 */
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Super Admin access required.' });
  }
  next();
}

module.exports = { requireAuth, requireSuperAdmin };
