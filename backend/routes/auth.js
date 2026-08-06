/* ==========================================================
   VAULTRIX — Auth Routes
   POST /api/auth/login
   POST /api/auth/register
   POST /api/auth/logout
   GET  /api/auth/me
========================================================== */

const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db     = require('../database/db');

/* ---------- helpers ---------- */
function pad(n, len = 4) { return String(n).padStart(len, '0'); }

/* ---------- GET /api/auth/me ---------- */
router.get('/me', (req, res) => {
  if (!req.session.userId) return res.json(null);
  const user = db.prepare('SELECT id,name,username,email,mobile,avatar,created_at FROM users WHERE id=?').get(req.session.userId);
  res.json(user || null);
});

/* ---------- POST /api/auth/login ---------- */
router.post('/login', (req, res) => {
  const { identifier, password } = req.body;

  if (!identifier || !password)
    return res.status(400).json({ error: 'Username/email and password are required.' });

  const id = identifier.trim().toLowerCase();
  const user = db.prepare(
    'SELECT * FROM users WHERE LOWER(username)=? OR LOWER(email)=?'
  ).get(id, id);

  if (!user || !bcrypt.compareSync(password, user.password_hash))
    return res.status(401).json({ error: 'Incorrect username/email or password.' });

  req.session.userId = user.id;
  const { password_hash, ...safeUser } = user;
  res.json({ message: 'Login successful', user: safeUser });
});

/* ---------- POST /api/auth/register ---------- */
router.post('/register', (req, res) => {
  const { name, username, email, password } = req.body;

  if (!name || !username || !email || !password)
    return res.status(400).json({ error: 'All fields are required.' });
  if (username.trim().length < 4)
    return res.status(400).json({ error: 'Username must be at least 4 characters.' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const existing = db.prepare(
    'SELECT id FROM users WHERE LOWER(username)=? OR LOWER(email)=?'
  ).get(username.toLowerCase(), email.toLowerCase());

  if (existing)
    return res.status(409).json({ error: 'That username or email is already registered.' });

  const count  = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  const id     = 'USR-' + pad(1000 + count + 1);
  const hash   = bcrypt.hashSync(password, 10);
  const avatar = `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(username)}&backgroundColor=b6e3f4`;

  db.prepare(
    'INSERT INTO users (id,name,username,email,mobile,password_hash,avatar) VALUES (?,?,?,?,?,?,?)'
  ).run(id, name.trim(), username.trim(), email.trim(), '', hash, avatar);

  const newUser = db.prepare('SELECT id,name,username,email,mobile,avatar,created_at FROM users WHERE id=?').get(id);
  req.session.userId = id;
  res.status(201).json({ message: 'Account created', user: newUser });
});

/* ---------- POST /api/auth/logout ---------- */
router.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ message: 'Logged out' });
});

/* ---------- PUT /api/auth/profile ---------- */
router.put('/profile', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { name, username, email, mobile } = req.body;

  const conflict = db.prepare(
    'SELECT id FROM users WHERE (LOWER(username)=? OR LOWER(email)=?) AND id!=?'
  ).get(username.toLowerCase(), email.toLowerCase(), req.session.userId);
  if (conflict) return res.status(409).json({ error: 'Username or email already taken.' });

  db.prepare('UPDATE users SET name=?,username=?,email=?,mobile=? WHERE id=?')
    .run(name, username, email, mobile || '', req.session.userId);

  const updated = db.prepare('SELECT id,name,username,email,mobile,avatar,created_at FROM users WHERE id=?').get(req.session.userId);
  res.json(updated);
});

/* ---------- PUT /api/auth/avatar ---------- */
router.put('/avatar', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { avatar } = req.body;
  
  db.prepare('UPDATE users SET avatar=? WHERE id=?').run(avatar, req.session.userId);
  const updated = db.prepare('SELECT id,name,username,email,mobile,avatar,created_at FROM users WHERE id=?').get(req.session.userId);
  res.json(updated);
});

/* ---------- PUT /api/auth/password ---------- */
router.put('/password', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { currentPassword, newPassword } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.session.userId);

  if (!bcrypt.compareSync(currentPassword, user.password_hash))
    return res.status(401).json({ error: 'Current password is incorrect.' });

  if (!newPassword || newPassword.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash, req.session.userId);
  res.json({ message: 'Password updated successfully.' });
});

module.exports = router;
