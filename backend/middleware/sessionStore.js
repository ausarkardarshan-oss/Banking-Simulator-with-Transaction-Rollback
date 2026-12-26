/* ==========================================================
   VAULTRIX — LibSQL / SQLite Session Store for express-session
   Persists sessions in Turso (or local vaultrix.db) so logins
   survive serverless cold starts and server restarts.
========================================================== */

const session = require('express-session');

/**
 * Async express-session Store backed by @libsql/client.
 */
class SQLiteSessionStore extends session.Store {
  constructor(db, options = {}) {
    super();
    this.db = db;
    this.ttlMs = options.ttlMs || 24 * 60 * 60 * 1000;
    const cleanupMs = options.cleanupIntervalMs || 15 * 60 * 1000;

    if (!process.env.VERCEL) {
      db.ready
        .then(() => db.run('DELETE FROM sessions WHERE expired_at <= ?', [Date.now()]))
        .catch(() => {});

      this._timer = setInterval(() => {
        db.ready
          .then(() => db.run('DELETE FROM sessions WHERE expired_at <= ?', [Date.now()]))
          .catch(() => {});
      }, cleanupMs);
      if (this._timer.unref) this._timer.unref();
    }
  }

  _computeExpiry(sess) {
    const expires = sess && sess.cookie && sess.cookie.expires;
    if (expires) {
      const ts = new Date(expires).getTime();
      if (!Number.isNaN(ts)) return ts;
    }
    const maxAge = sess && sess.cookie && typeof sess.cookie.maxAge === 'number'
      ? sess.cookie.maxAge
      : this.ttlMs;
    return Date.now() + maxAge;
  }

  get(sid, cb) {
    this.db.ready
      .then(() => this.db.get('SELECT sess, expired_at FROM sessions WHERE sid=?', [sid]))
      .then(async row => {
        if (!row) return cb(null, null);
        if (Number(row.expired_at) <= Date.now()) {
          await this.db.run('DELETE FROM sessions WHERE sid=?', [sid]);
          return cb(null, null);
        }
        return cb(null, JSON.parse(row.sess));
      })
      .catch(err => cb(err));
  }

  set(sid, sess, cb) {
    this.db.ready
      .then(() =>
        this.db.run(
          'INSERT OR REPLACE INTO sessions (sid, sess, expired_at) VALUES (?, ?, ?)',
          [sid, JSON.stringify(sess), this._computeExpiry(sess)]
        )
      )
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }

  touch(sid, sess, cb) {
    return this.set(sid, sess, cb);
  }

  destroy(sid, cb) {
    this.db.ready
      .then(() => this.db.run('DELETE FROM sessions WHERE sid=?', [sid]))
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }

  length(cb) {
    this.db.ready
      .then(() => this.db.get('SELECT COUNT(*) AS c FROM sessions WHERE expired_at > ?', [Date.now()]))
      .then(row => cb(null, Number(row?.c || 0)))
      .catch(err => cb(err));
  }

  clear(cb) {
    this.db.ready
      .then(() => this.db.run('DELETE FROM sessions'))
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }
}

module.exports = SQLiteSessionStore;
