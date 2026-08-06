/* ==========================================================
   VAULTRIX — Transaction Routes
   GET  /api/transactions           — paginated list
   POST /api/transactions/deposit   — credit account
   POST /api/transactions/withdraw  — debit with balance check
   POST /api/transactions/transfer  — atomic debit + credit
   POST /api/transactions/:id/rollback — reverse atomically
========================================================== */

const router = require('express').Router();
const db     = require('../database/db');

let txnSeq = 9200; // Runtime sequence counter (seeds start at 9000-9007)

function pad(n, len = 4) { return String(n).padStart(len, '0'); }
function nextTxnId() {
  // find max existing id to avoid collision after restart
  const maxRow = db.prepare("SELECT id FROM transactions ORDER BY id DESC LIMIT 1").get();
  if (maxRow) {
    const existing = parseInt(maxRow.id.replace('TXN-', ''), 10);
    if (existing >= txnSeq) txnSeq = existing + 1;
  }
  return 'TXN-' + pad(txnSeq++);
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  next();
}

/* ---------- GET /api/transactions ---------- */
router.get('/', requireAuth, (req, res) => {
  const { type, search, sort = 'desc', page = 1, limit = 200 } = req.query;

  let sql = 'SELECT * FROM transactions WHERE 1=1';
  const params = [];

  if (type && type !== 'all') {
    sql += ' AND type=?';
    params.push(type);
  }
  if (search) {
    sql += ' AND (id LIKE ? OR from_account LIKE ? OR to_account LIKE ?)';
    const s = `%${search}%`;
    params.push(s, s, s);
  }

  const orderMap = {
    desc:        'created_at DESC',
    asc:         'created_at ASC',
    amount_desc: 'amount DESC',
    amount_asc:  'amount ASC',
  };
  sql += ` ORDER BY ${orderMap[sort] || 'created_at DESC'}`;
  sql += ` LIMIT ${Number(limit)} OFFSET ${(Number(page) - 1) * Number(limit)}`;

  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

/* ---------- POST /api/transactions/deposit ---------- */
router.post('/deposit', requireAuth, (req, res) => {
  const { account_id, amount } = req.body;
  const amt = Number(amount);

  if (!account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Valid account and positive amount are required.' });

  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(account_id);
  if (!account)      return res.status(404).json({ error: 'Account not found.' });
  if (account.status !== 'Active')
    return res.status(400).json({ error: `Account is ${account.status}. Transactions not allowed.` });

  const id = nextTxnId();

  // Atomic DB transaction
  const doDeposit = db.transaction(() => {
    db.prepare('UPDATE accounts SET balance=balance+? WHERE id=?').run(amt, account_id);
    db.prepare(`INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status)
                VALUES (?,?,?,?,?,?,?)`)
      .run(id, 'Deposit', amt, '—', account_id, 'Success', 'Eligible');
  });
  doDeposit();

  const txn     = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
  const updated = db.prepare('SELECT * FROM accounts WHERE id=?').get(account_id);
  res.status(201).json({ transaction: txn, account: updated });
});

/* ---------- POST /api/transactions/withdraw ---------- */
router.post('/withdraw', requireAuth, (req, res) => {
  const { account_id, amount } = req.body;
  const amt = Number(amount);

  if (!account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Valid account and positive amount are required.' });

  const account = db.prepare('SELECT * FROM accounts WHERE id=?').get(account_id);
  if (!account)      return res.status(404).json({ error: 'Account not found.' });
  if (account.status !== 'Active')
    return res.status(400).json({ error: `Account is ${account.status}. Transactions not allowed.` });

  if (amt > account.balance) {
    // Log the failed transaction
    const id = nextTxnId();
    db.prepare(`INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status)
                VALUES (?,?,?,?,?,?,?)`)
      .run(id, 'Withdraw', amt, account_id, '—', 'Failed', 'N/A');

    const txn = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
    return res.status(400).json({
      error: `Insufficient balance. Available: ₹${account.balance.toLocaleString('en-IN')}`,
      transaction: txn,
      account
    });
  }

  const id = nextTxnId();
  const doWithdraw = db.transaction(() => {
    db.prepare('UPDATE accounts SET balance=balance-? WHERE id=?').run(amt, account_id);
    db.prepare(`INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status)
                VALUES (?,?,?,?,?,?,?)`)
      .run(id, 'Withdraw', amt, account_id, '—', 'Success', 'Eligible');
  });
  doWithdraw();

  const txn     = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
  const updated = db.prepare('SELECT * FROM accounts WHERE id=?').get(account_id);
  res.status(201).json({ transaction: txn, account: updated });
});

/* ---------- POST /api/transactions/transfer ---------- */
router.post('/transfer', requireAuth, (req, res) => {
  const { from_account_id, to_account_id, amount } = req.body;
  const amt = Number(amount);

  if (!from_account_id || !to_account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Both accounts and a positive amount are required.' });
  if (from_account_id === to_account_id)
    return res.status(400).json({ error: 'Source and destination accounts must differ.' });

  const fromAcc = db.prepare('SELECT * FROM accounts WHERE id=?').get(from_account_id);
  const toAcc   = db.prepare('SELECT * FROM accounts WHERE id=?').get(to_account_id);

  if (!fromAcc) return res.status(404).json({ error: 'Source account not found.' });
  if (!toAcc)   return res.status(404).json({ error: 'Destination account not found.' });
  if (fromAcc.status !== 'Active')
    return res.status(400).json({ error: `Source account is ${fromAcc.status}.` });
  if (toAcc.status !== 'Active')
    return res.status(400).json({ error: `Destination account is ${toAcc.status}.` });

  if (amt > fromAcc.balance) {
    const id = nextTxnId();
    db.prepare(`INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status)
                VALUES (?,?,?,?,?,?,?)`)
      .run(id, 'Transfer', amt, from_account_id, to_account_id, 'Failed', 'N/A');

    const txn = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
    return res.status(400).json({
      error: `Insufficient balance. Available: ₹${fromAcc.balance.toLocaleString('en-IN')}`,
      transaction: txn
    });
  }

  const id = nextTxnId();

  // Atomic: debit from + credit to + log
  const doTransfer = db.transaction(() => {
    db.prepare('UPDATE accounts SET balance=balance-? WHERE id=?').run(amt, from_account_id);
    db.prepare('UPDATE accounts SET balance=balance+? WHERE id=?').run(amt, to_account_id);
    db.prepare(`INSERT INTO transactions (id,type,amount,from_account,to_account,status,rollback_status)
                VALUES (?,?,?,?,?,?,?)`)
      .run(id, 'Transfer', amt, from_account_id, to_account_id, 'Success', 'Eligible');
  });
  doTransfer();

  const txn         = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
  const updatedFrom = db.prepare('SELECT * FROM accounts WHERE id=?').get(from_account_id);
  const updatedTo   = db.prepare('SELECT * FROM accounts WHERE id=?').get(to_account_id);

  res.status(201).json({ transaction: txn, from: updatedFrom, to: updatedTo });
});

/* ---------- POST /api/transactions/:id/rollback ---------- */
router.post('/:id/rollback', requireAuth, (req, res) => {
  const { id } = req.params;
  const txn = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);

  if (!txn) return res.status(404).json({ error: 'Transaction not found.' });
  if (txn.rollback_status !== 'Eligible')
    return res.status(400).json({ error: `Transaction is not eligible for rollback (status: ${txn.rollback_status}).` });

  // Atomic rollback: reverse balances + update status
  const doRollback = db.transaction(() => {
    if (txn.type === 'Deposit') {
      const acc = db.prepare('SELECT balance FROM accounts WHERE id=?').get(txn.to_account);
      if (acc && acc.balance < txn.amount)
        throw new Error('Cannot roll back: account has insufficient balance to reverse the deposit.');
      db.prepare('UPDATE accounts SET balance=balance-? WHERE id=?').run(txn.amount, txn.to_account);
    }
    if (txn.type === 'Withdraw') {
      db.prepare('UPDATE accounts SET balance=balance+? WHERE id=?').run(txn.amount, txn.from_account);
    }
    if (txn.type === 'Transfer') {
      db.prepare('UPDATE accounts SET balance=balance+? WHERE id=?').run(txn.amount, txn.from_account);
      db.prepare('UPDATE accounts SET balance=balance-? WHERE id=?').run(txn.amount, txn.to_account);
    }
    db.prepare("UPDATE transactions SET status='Rolled Back', rollback_status='Rolled Back' WHERE id=?").run(id);
  });

  try {
    doRollback();
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const updated = db.prepare('SELECT * FROM transactions WHERE id=?').get(id);
  res.json({ message: `Transaction ${id} rolled back successfully.`, transaction: updated });
});

module.exports = router;
