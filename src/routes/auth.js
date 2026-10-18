'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const {
  signSession, setSessionCookie, clearSessionCookie, requireAuth
} = require('../auth');
const { publicUser } = require('../serialize');

const router = express.Router();

const findByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const findById = db.prepare('SELECT * FROM users WHERE id = ?');
const insertUser = db.prepare(
  'INSERT INTO users (name, email, phone, password_hash) VALUES (?, ?, ?, ?)'
);

router.post('/register', (req, res) => {
  const { name, email, phone, password } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const normalizedEmail = String(email).toLowerCase().trim();
  if (findByEmail.get(normalizedEmail)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }
  const hash = bcrypt.hashSync(String(password), 10);
  const info = insertUser.run(String(name).trim(), normalizedEmail, phone ? String(phone).trim() : null, hash);
  const user = findById.get(info.lastInsertRowid);
  setSessionCookie(res, signSession(user));
  res.json({ success: true, user: publicUser(user) });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
  const user = findByEmail.get(String(email).toLowerCase().trim());
  if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Wrong email or password.' });
  }
  setSessionCookie(res, signSession(user));
  res.json({ success: true, user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

module.exports = router;
