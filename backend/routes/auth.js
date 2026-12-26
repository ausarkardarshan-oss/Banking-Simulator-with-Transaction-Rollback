/* ==========================================================
   VAULTRIX — Auth Routes
   POST /api/auth/login
   POST /api/auth/register
   POST /api/auth/logout
   GET  /api/auth/me
========================================================== */

const router       = require('express').Router();
const bcrypt       = require('bcryptjs');
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth } = require('../middleware/auth');

const SAFE_USER_COLS = 'id,name,username,email,mobile,avatar,role,status,created_at';

/* ---------- GET /api/auth/me ---------- */
router.get('/me', asyncHandler(async (req, res) => {
  if (!req.session.userId) return res.json(null);
  const user = await db.get(`SELECT ${SAFE_USER_COLS} FROM users WHERE id=?`, [req.session.userId]);
  if (!user || user.status === 'Suspended') {
    req.session.destroy(() => {});
    return res.json(null);
  }
  res.json(user);
}));

/* ---------- POST /api/auth/login ---------- */
router.post('/login', asyncHandler(async (req, res) => {
  const { identifier, password } = req.body;

  if (!identifier || !password)
    return res.status(400).json({ error: 'Username/email and password are required.' });

  const id = identifier.trim().toLowerCase();
  const user = await db.get(
    'SELECT * FROM users WHERE LOWER(username)=? OR LOWER(email)=?',
    [id, id]
  );

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    await db.logAudit(user ? user.id : null, identifier.trim(), 'LOGIN_FAILED', user ? user.id : '—', 'Incorrect credentials');
    return res.status(401).json({ error: 'Incorrect username/email or password.' });
  }

  if (user.status === 'Suspended') {
    await db.logAudit(user.id, user.username, 'LOGIN_BLOCKED_SUSPENDED', user.id, 'Suspended account attempted login');
    return res.status(403).json({ error: 'Your account is suspended. Contact the Super Admin.' });
  }

  req.session.userId = user.id;
  await db.logAudit(user.id, user.username, 'LOGIN_SUCCESS', user.id, `Role: ${user.role}`);
  const { password_hash, ...safeUser } = user;
  res.json({ message: 'Login successful', user: safeUser });
}));

/* ---------- POST /api/auth/register ---------- */
router.post('/register', asyncHandler(async (req, res) => {
  const { name, username, email, password } = req.body;

  if (!name || !username || !email || !password)
    return res.status(400).json({ error: 'All fields are required.' });
  if (username.trim().length < 4)
    return res.status(400).json({ error: 'Username must be at least 4 characters.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const existing = await db.get(
    'SELECT id FROM users WHERE LOWER(username)=? OR LOWER(email)=?',
    [username.toLowerCase(), email.toLowerCase()]
  );

  if (existing)
    return res.status(409).json({ error: 'That username or email is already registered.' });

  const id     = await db.nextId('users', 'USR-', 1000, 4);
  const hash   = bcrypt.hashSync(password, 10);
  const avatar = `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(username)}&backgroundColor=b6e3f4`;
  const saRow  = await db.get("SELECT COUNT(*) AS c FROM users WHERE role='super_admin'");
  const role   = Number(saRow?.c || 0) > 0 ? 'user' : 'super_admin';

  await db.run(
    "INSERT INTO users (id,name,username,email,mobile,password_hash,avatar,role,status) VALUES (?,?,?,?,?,?,?,?,'Active')",
    [id, name.trim(), username.trim(), email.trim(), '', hash, avatar, role]
  );

  const newUser = await db.get(`SELECT ${SAFE_USER_COLS} FROM users WHERE id=?`, [id]);
  req.session.userId = id;
  await db.logAudit(id, newUser.username, 'REGISTER', id, `Registered with role ${role}`);
  res.status(201).json({ message: 'Account created', user: newUser });
}));

/* ---------- POST /api/auth/logout ---------- */
router.post('/logout', asyncHandler(async (req, res) => {
  if (!req.session) return res.json({ message: 'Logged out' });
  const uid = req.session.userId;
  const u = uid ? await db.get('SELECT username FROM users WHERE id=?', [uid]) : null;
  req.session.destroy(async () => {
    if (uid) await db.logAudit(uid, u ? u.username : uid, 'LOGOUT', uid, 'User logged out');
    res.clearCookie('connect.sid');
    res.json({ message: 'Logged out' });
  });
}));

/* ---------- PUT /api/auth/profile ---------- */
router.put('/profile', requireAuth, asyncHandler(async (req, res) => {
  const { name, username, email, mobile } = req.body;

  const conflict = await db.get(
    'SELECT id FROM users WHERE (LOWER(username)=? OR LOWER(email)=?) AND id!=?',
    [username.toLowerCase(), email.toLowerCase(), req.session.userId]
  );
  if (conflict) return res.status(409).json({ error: 'Username or email already taken.' });

  await db.run(
    'UPDATE users SET name=?,username=?,email=?,mobile=? WHERE id=?',
    [name, username, email, mobile || '', req.session.userId]
  );

  const updated = await db.get(`SELECT ${SAFE_USER_COLS} FROM users WHERE id=?`, [req.session.userId]);
  res.json(updated);
}));

/* ---------- PUT /api/auth/avatar ---------- */
router.put('/avatar', requireAuth, asyncHandler(async (req, res) => {
  const { avatar } = req.body;

  await db.run('UPDATE users SET avatar=? WHERE id=?', [avatar, req.session.userId]);
  const updated = await db.get(`SELECT ${SAFE_USER_COLS} FROM users WHERE id=?`, [req.session.userId]);
  res.json(updated);
}));

/* ---------- PUT /api/auth/password ---------- */
router.put('/password', requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const user = await db.get('SELECT * FROM users WHERE id=?', [req.session.userId]);

  if (!bcrypt.compareSync(currentPassword, user.password_hash))
    return res.status(401).json({ error: 'Current password is incorrect.' });

  if (!newPassword || newPassword.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });

  const hash = bcrypt.hashSync(newPassword, 10);
  await db.run('UPDATE users SET password_hash=? WHERE id=?', [hash, req.session.userId]);
  await db.logAudit(req.session.userId, req.user.username, 'PASSWORD_CHANGE', req.session.userId, 'Password updated');
  res.json({ message: 'Password updated successfully.' });
}));

module.exports = router;
