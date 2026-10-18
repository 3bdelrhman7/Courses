'use strict';

const express = require('express');
const { db, getSetting, getJson } = require('../db');
const { requireAuth } = require('../auth');
const { toMinor, toMajor } = require('../money');
const { publicUser, transaction } = require('../serialize');

const router = express.Router();

const listMethods = () => getJson('payment_methods', []);
const minTopupMinor = () => Number(getSetting('min_topup_minor', '5000'));

const listTx = db.prepare(
  'SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100'
);
const insertTx = db.prepare(`
  INSERT INTO transactions (user_id, type, amount_minor, status, method, reference, note)
  VALUES (?, 'topup', ?, 'pending', ?, ?, ?)
`);

// Wallet dashboard: balance, methods to pay with, limits and history.
router.get('/wallet', requireAuth, (req, res) => {
  res.json({
    user: publicUser(req.user),
    paymentMethods: listMethods(),
    minTopup: toMajor(minTopupMinor()),
    transactions: listTx.all(req.user.id).map(transaction)
  });
});

// Create a top-up request. Status stays 'pending' until an admin verifies the
// InstaPay / Vodafone Cash transfer and approves it (then balance is credited).
router.post('/wallet/topup', requireAuth, (req, res) => {
  const { amount, method, reference, note } = req.body || {};
  const amountMinor = toMinor(amount);
  const min = minTopupMinor();

  if (!amountMinor || amountMinor <= 0) {
    return res.status(400).json({ error: 'Enter a valid amount.' });
  }
  if (amountMinor < min) {
    return res.status(400).json({ error: `Minimum top-up is ${toMajor(min)} EGP.` });
  }
  const methods = listMethods();
  const chosen = methods.find(m => m.id === method);
  if (!chosen) {
    return res.status(400).json({ error: 'Choose a valid payment method.' });
  }
  if (!reference || !String(reference).trim()) {
    return res.status(400).json({ error: 'Enter the transfer reference / transaction ID.' });
  }

  const info = insertTx.run(
    req.user.id,
    amountMinor,
    chosen.id,
    String(reference).trim().slice(0, 120),
    note ? String(note).trim().slice(0, 300) : null
  );
  const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(info.lastInsertRowid);
  res.json({
    success: true,
    message: 'Top-up request submitted. Your balance will be credited once the payment is verified.',
    transaction: transaction(tx)
  });
});

router.get('/wallet/transactions', requireAuth, (req, res) => {
  res.json(listTx.all(req.user.id).map(transaction));
});

// Public payment info (used on the marketing pages / checkout instructions).
router.get('/payment-methods', (req, res) => {
  res.json({
    methods: listMethods(),
    minTopup: toMajor(minTopupMinor())
  });
});

module.exports = router;
