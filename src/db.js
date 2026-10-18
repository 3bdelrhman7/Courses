'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const { toMinor } = require('./money');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'app.db');

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    phone         TEXT,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'student',
    balance_minor INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS courses (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    slug        TEXT UNIQUE,
    description TEXT,
    cover_image TEXT,
    price_minor INTEGER,
    published   INTEGER NOT NULL DEFAULT 1,
    position    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lectures (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id        INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title            TEXT NOT NULL,
    description      TEXT,
    price_minor      INTEGER NOT NULL DEFAULT 0,
    video_file       TEXT,
    duration_seconds INTEGER,
    position         INTEGER NOT NULL DEFAULT 0,
    published        INTEGER NOT NULL DEFAULT 1,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS enrollments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lecture_id  INTEGER NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
    price_minor INTEGER NOT NULL DEFAULT 0,
    granted_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, lecture_id)
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type         TEXT NOT NULL,               -- topup | purchase | adjustment | refund
    amount_minor INTEGER NOT NULL,            -- + credit, - debit
    status       TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
    method       TEXT,                        -- payment method id, or 'balance' / 'admin'
    reference    TEXT,
    note         TEXT,
    lecture_id   INTEGER,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    reviewed_at  TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_lectures_course ON lectures(course_id);
  CREATE INDEX IF NOT EXISTS idx_enroll_user ON enrollments(user_id);
  CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id);
  CREATE INDEX IF NOT EXISTS idx_tx_status ON transactions(status);

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );
`);

// ---------- Settings helpers ----------
function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}
function getJson(key, fallback) {
  const raw = getSetting(key, null);
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}
function setJson(key, value) { setSetting(key, JSON.stringify(value)); }

// ---------- Seed defaults (only if missing) ----------
const DEFAULT_PAYMENT_METHODS = [
  {
    id: 'instapay',
    label: 'InstaPay',
    number: '01118411874',
    holder: 'Course Platform',
    instructions: 'Open your InstaPay app, transfer the amount to the number below, then paste the transfer reference here.'
  },
  {
    id: 'vodafone_cash',
    label: 'Vodafone Cash',
    number: '01118411874',
    holder: 'Course Platform',
    instructions: 'Send the amount via Vodafone Cash to the number below, then paste the transaction ID / sender number here.'
  }
];

function seed() {
  if (getSetting('site_name', null) === null) setSetting('site_name', 'My Courses');
  if (getSetting('currency', null) === null) setSetting('currency', 'EGP');
  if (getSetting('min_topup_minor', null) === null) setSetting('min_topup_minor', String(toMinor(50)));
  if (getSetting('payment_methods', null) === null) setJson('payment_methods', DEFAULT_PAYMENT_METHODS);

  // Seed an admin account on first run.
  const adminCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
  if (adminCount === 0) {
    const name = process.env.ADMIN_NAME || 'Site Admin';
    const email = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    db.prepare(
      "INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, NULL, ?, 'admin')"
    ).run(name, email, bcrypt.hashSync(password, 10));
    console.log(`[seed] created admin account: ${email}`);
  }
}
seed();

module.exports = { db, getSetting, setSetting, getJson, setJson, DEFAULT_PAYMENT_METHODS };
