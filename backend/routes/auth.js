/* ==========================================================
   VAULTRIX — Auth Routes
   POST /api/auth/login
   POST /api/auth/register
   POST /api/auth/logout
   POST /api/auth/forgot-password
   POST /api/auth/reset-password
   GET  /api/auth/me
========================================================== */

const crypto       = require('crypto');
const router       = require('express').Router();
const bcrypt       = require('bcryptjs');
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth } = require('../middleware/auth');

const SAFE_USER_COLS = 'id,name,username,email,mobile,avatar,role,status,created_at';
const RESET_TTL_MS   = 15 * 60 * 1000;
const MAX_RESET_ATTEMPTS = 5;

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
  const { identifier, password, rememberMe } = req.body;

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
  req.session.cookie.maxAge = rememberMe ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;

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

/* ---------- POST /api/auth/forgot-password ---------- */
router.post('/forgot-password', asyncHandler(async (req, res) => {
  const { username, email } = req.body;

  if (!username || !email)
    return res.status(400).json({ error: 'Both username and registered email are required.' });

  const user = await db.get(
    'SELECT * FROM users WHERE LOWER(username)=? AND LOWER(email)=?',
    [username.trim().toLowerCase(), email.trim().toLowerCase()]
  );

  if (!user)
    return res.status(404).json({ error: 'No account found matching both that username and email.' });

  if (user.status === 'Suspended')
    return res.status(403).json({ error: 'Your account is suspended. Contact the Super Admin.' });

  const code      = String(crypto.randomInt(100000, 1000000));
  const codeHash  = bcrypt.hashSync(code, 8);
  const resetId   = 'RST-' + crypto.randomBytes(6).toString('hex');
  const expiresAt = Date.now() + RESET_TTL_MS;

  await db.transaction(async tx => {
    await tx.run('UPDATE password_resets SET used=1 WHERE user_id=? AND used=0', [user.id]);
    await tx.run(
      'INSERT INTO password_resets (id, user_id, code_hash, expires_at) VALUES (?, ?, ?, ?)',
      [resetId, user.id, codeHash, expiresAt]
    );
    await db.logAudit(user.id, user.username, 'PASSWORD_RESET_REQUEST', user.id, 'Generated 6-digit password reset code', tx);
  });

  res.json({
    message: 'Verification code generated (valid for 15 minutes).',
    resetCode: code,
    expiresInMinutes: 15,
    username: user.username,
  });
}));

/* ---------- POST /api/auth/reset-password ---------- */
router.post('/reset-password', asyncHandler(async (req, res) => {
  const { username, email, code, newPassword } = req.body;

  if (!username || !email || !code || !newPassword)
    return res.status(400).json({ error: 'Username, email, verification code, and new password are required.' });
  if (!/^[0-9]{6}$/.test(String(code).trim()))
    return res.status(400).json({ error: 'Verification code must be 6 digits.' });
  if (String(newPassword).length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });

  const user = await db.get(
    'SELECT * FROM users WHERE LOWER(username)=? AND LOWER(email)=?',
    [username.trim().toLowerCase(), email.trim().toLowerCase()]
  );
  if (!user)
    return res.status(404).json({ error: 'Account not found.' });

  const resetRow = await db.get(
    'SELECT * FROM password_resets WHERE user_id=? AND used=0 ORDER BY created_at DESC LIMIT 1',
    [user.id]
  );

  if (!resetRow || Number(resetRow.expires_at) <= Date.now()) {
    if (resetRow) await db.run('UPDATE password_resets SET used=1 WHERE id=?', [resetRow.id]);
    return res.status(400).json({ error: 'Reset code is invalid or expired. Please request a new one.' });
  }

  if (Number(resetRow.attempts) >= MAX_RESET_ATTEMPTS) {
    await db.run('UPDATE password_resets SET used=1 WHERE id=?', [resetRow.id]);
    return res.status(429).json({ error: 'Too many invalid attempts. Please request a new reset code.' });
  }

  if (!bcrypt.compareSync(String(code).trim(), resetRow.code_hash)) {
    const nextAttempts = Number(resetRow.attempts) + 1;
    await db.run(
      'UPDATE password_resets SET attempts=?, used=? WHERE id=?',
      [nextAttempts, nextAttempts >= MAX_RESET_ATTEMPTS ? 1 : 0, resetRow.id]
    );
    await db.logAudit(user.id, user.username, 'PASSWORD_RESET_FAILED', user.id, `Invalid reset code (attempt ${nextAttempts})`);
    return res.status(400).json({ error: 'Invalid verification code.' });
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  await db.transaction(async tx => {
    await tx.run('UPDATE users SET password_hash=? WHERE id=?', [newHash, user.id]);
    await tx.run('UPDATE password_resets SET used=1 WHERE id=?', [resetRow.id]);
    await tx.run('DELETE FROM sessions WHERE sess LIKE ?', [`%"userId":"${user.id}"%`]);
    await db.logAudit(user.id, user.username, 'PASSWORD_RESET_SUCCESS', user.id, 'Password reset via verification code', tx);
  });

  res.json({ message: 'Password reset successfully. You can now log in.' });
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
