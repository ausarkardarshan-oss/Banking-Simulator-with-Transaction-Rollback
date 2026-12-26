/* ==========================================================
   VAULTRIX — Transaction Routes
   GET  /api/transactions              — paginated list
   POST /api/transactions/deposit      — credit account
   POST /api/transactions/withdraw     — debit with balance check
   POST /api/transactions/transfer     — atomic debit + credit
   POST /api/transactions/:id/rollback — reverse atomically
========================================================== */

const router       = require('express').Router();
const db           = require('../database/db');
const asyncHandler = require('../middleware/asyncHandler');
const { requireAuth } = require('../middleware/auth');

function nextTxnId() {
  return db.nextId('transactions', 'TXN-', 1000, 4);
}

/* ---------- GET /api/transactions ---------- */
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const { type, search, sort = 'desc', page = 1, limit = 200 } = req.query;
  const safeLimit  = Math.max(1, Math.min(1000, parseInt(limit, 10) || 200));
  const safeOffset = Math.max(0, ((parseInt(page, 10) || 1) - 1) * safeLimit);

  let sql = 'SELECT * FROM transactions WHERE user_id=?';
  const params = [req.session.userId];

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
  sql += ` ORDER BY ${orderMap[sort] || 'created_at DESC'} LIMIT ? OFFSET ?`;
  params.push(safeLimit, safeOffset);

  const rows = await db.all(sql, params);
  res.json(rows);
}));

/* ---------- POST /api/transactions/deposit ---------- */
router.post('/deposit', requireAuth, asyncHandler(async (req, res) => {
  const { account_id, amount } = req.body;
  const amt = Number(amount);
  const userId = req.session.userId;

  if (!account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Valid account and positive amount are required.' });

  const account = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [account_id, userId]);
  if (!account) return res.status(404).json({ error: 'Account not found.' });
  if (account.status !== 'Active')
    return res.status(400).json({ error: `Account is ${account.status}. Transactions not allowed.` });

  const id = await nextTxnId();

  await db.transaction(async tx => {
    await tx.run('UPDATE accounts SET balance=balance+? WHERE id=? AND user_id=?', [amt, account_id, userId]);
    await tx.run(
      `INSERT INTO transactions (id,user_id,type,amount,from_account,to_account,status,rollback_status)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, userId, 'Deposit', amt, '—', account_id, 'Success', 'Eligible']
    );
    await db.logAudit(userId, req.user.username, 'DEPOSIT', id, `Deposited ₹${amt} into ${account_id}`, tx);
  });

  const txn     = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
  const updated = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [account_id, userId]);
  res.status(201).json({ transaction: txn, account: updated });
}));

/* ---------- POST /api/transactions/withdraw ---------- */
router.post('/withdraw', requireAuth, asyncHandler(async (req, res) => {
  const { account_id, amount } = req.body;
  const amt = Number(amount);
  const userId = req.session.userId;

  if (!account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Valid account and positive amount are required.' });

  const account = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [account_id, userId]);
  if (!account) return res.status(404).json({ error: 'Account not found.' });
  if (account.status !== 'Active')
    return res.status(400).json({ error: `Account is ${account.status}. Transactions not allowed.` });

  if (amt > Number(account.balance)) {
    const id = await nextTxnId();
    await db.run(
      `INSERT INTO transactions (id,user_id,type,amount,from_account,to_account,status,rollback_status)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, userId, 'Withdraw', amt, account_id, '—', 'Failed', 'N/A']
    );
    await db.logAudit(userId, req.user.username, 'WITHDRAW_FAILED', id, `Insufficient balance for ₹${amt} from ${account_id}`);

    const txn = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
    return res.status(400).json({
      error: `Insufficient balance. Available: ₹${Number(account.balance).toLocaleString('en-IN')}`,
      transaction: txn,
      account
    });
  }

  const id = await nextTxnId();
  await db.transaction(async tx => {
    await tx.run('UPDATE accounts SET balance=balance-? WHERE id=? AND user_id=?', [amt, account_id, userId]);
    await tx.run(
      `INSERT INTO transactions (id,user_id,type,amount,from_account,to_account,status,rollback_status)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, userId, 'Withdraw', amt, account_id, '—', 'Success', 'Eligible']
    );
    await db.logAudit(userId, req.user.username, 'WITHDRAW', id, `Withdrew ₹${amt} from ${account_id}`, tx);
  });

  const txn     = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
  const updated = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [account_id, userId]);
  res.status(201).json({ transaction: txn, account: updated });
}));

/* ---------- POST /api/transactions/transfer ---------- */
router.post('/transfer', requireAuth, asyncHandler(async (req, res) => {
  const { from_account_id, to_account_id, amount } = req.body;
  const amt = Number(amount);
  const userId = req.session.userId;

  if (!from_account_id || !to_account_id || !amt || amt <= 0)
    return res.status(400).json({ error: 'Both accounts and a positive amount are required.' });
  if (from_account_id === to_account_id)
    return res.status(400).json({ error: 'Source and destination accounts must differ.' });

  const fromAcc = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [from_account_id, userId]);
  const toAcc   = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [to_account_id, userId]);

  if (!fromAcc) return res.status(404).json({ error: 'Source account not found.' });
  if (!toAcc)   return res.status(404).json({ error: 'Destination account not found.' });
  if (fromAcc.status !== 'Active')
    return res.status(400).json({ error: `Source account is ${fromAcc.status}.` });
  if (toAcc.status !== 'Active')
    return res.status(400).json({ error: `Destination account is ${toAcc.status}.` });

  if (amt > Number(fromAcc.balance)) {
    const id = await nextTxnId();
    await db.run(
      `INSERT INTO transactions (id,user_id,type,amount,from_account,to_account,status,rollback_status)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, userId, 'Transfer', amt, from_account_id, to_account_id, 'Failed', 'N/A']
    );
    await db.logAudit(
      userId,
      req.user.username,
      'TRANSFER_FAILED',
      id,
      `Insufficient balance for ₹${amt} (${from_account_id} → ${to_account_id})`
    );

    const txn = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
    return res.status(400).json({
      error: `Insufficient balance. Available: ₹${Number(fromAcc.balance).toLocaleString('en-IN')}`,
      transaction: txn
    });
  }

  const id = await nextTxnId();

  await db.transaction(async tx => {
    await tx.run('UPDATE accounts SET balance=balance-? WHERE id=? AND user_id=?', [amt, from_account_id, userId]);
    await tx.run('UPDATE accounts SET balance=balance+? WHERE id=? AND user_id=?', [amt, to_account_id, userId]);
    await tx.run(
      `INSERT INTO transactions (id,user_id,type,amount,from_account,to_account,status,rollback_status)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, userId, 'Transfer', amt, from_account_id, to_account_id, 'Success', 'Eligible']
    );
    await db.logAudit(userId, req.user.username, 'TRANSFER', id, `Transferred ₹${amt} (${from_account_id} → ${to_account_id})`, tx);
  });

  const txn         = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
  const updatedFrom = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [from_account_id, userId]);
  const updatedTo   = await db.get('SELECT * FROM accounts WHERE id=? AND user_id=?', [to_account_id, userId]);

  res.status(201).json({ transaction: txn, from: updatedFrom, to: updatedTo });
}));

/* ---------- POST /api/transactions/:id/rollback ---------- */
router.post('/:id/rollback', requireAuth, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const userId = req.session.userId;
  const txn = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);

  if (!txn) return res.status(404).json({ error: 'Transaction not found.' });
  if (txn.rollback_status !== 'Eligible')
    return res.status(400).json({ error: `Transaction is not eligible for rollback (status: ${txn.rollback_status}).` });

  const amt = Number(txn.amount);

  try {
    await db.transaction(async tx => {
      if (txn.type === 'Deposit') {
        const toAcc = await tx.get('SELECT id, balance FROM accounts WHERE id=? AND user_id=?', [txn.to_account, userId]);
        if (!toAcc)
          throw new Error('Cannot roll back: destination account no longer exists.');
        if (Number(toAcc.balance) < amt)
          throw new Error('Cannot roll back: account has insufficient balance to reverse the deposit.');
        await tx.run('UPDATE accounts SET balance=balance-? WHERE id=? AND user_id=?', [amt, txn.to_account, userId]);
      }
      if (txn.type === 'Withdraw') {
        const fromAcc = await tx.get('SELECT id FROM accounts WHERE id=? AND user_id=?', [txn.from_account, userId]);
        if (!fromAcc)
          throw new Error('Cannot roll back: source account no longer exists.');
        await tx.run('UPDATE accounts SET balance=balance+? WHERE id=? AND user_id=?', [amt, txn.from_account, userId]);
      }
      if (txn.type === 'Transfer') {
        const fromAcc = await tx.get('SELECT id FROM accounts WHERE id=? AND user_id=?', [txn.from_account, userId]);
        const toAcc   = await tx.get('SELECT id, balance FROM accounts WHERE id=? AND user_id=?', [txn.to_account, userId]);
        if (!fromAcc || !toAcc)
          throw new Error('Cannot roll back: one or both accounts no longer exist.');
        if (Number(toAcc.balance) < amt)
          throw new Error('Cannot roll back: destination account has insufficient balance to reverse the transfer.');
        await tx.run('UPDATE accounts SET balance=balance+? WHERE id=? AND user_id=?', [amt, txn.from_account, userId]);
        await tx.run('UPDATE accounts SET balance=balance-? WHERE id=? AND user_id=?', [amt, txn.to_account, userId]);
      }
      await tx.run(
        "UPDATE transactions SET status='Rolled Back', rollback_status='Rolled Back' WHERE id=? AND user_id=?",
        [id, userId]
      );
      await db.logAudit(userId, req.user.username, 'ROLLBACK', id, `Rolled back ${txn.type} of ₹${amt}`, tx);
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const updated = await db.get('SELECT * FROM transactions WHERE id=? AND user_id=?', [id, userId]);
  res.json({ message: `Transaction ${id} rolled back successfully.`, transaction: updated });
}));

module.exports = router;
