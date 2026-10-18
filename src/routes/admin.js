'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { db, getSetting, setSetting, getJson, setJson } = require('../db');
const { requireAdmin } = require('../auth');
const { toMinor, toMajor } = require('../money');
const { publicUser, course, lecture, transaction } = require('../serialize');

const router = express.Router();
router.use(requireAdmin);

const VIDEOS_DIR = path.join(__dirname, '..', '..', 'storage', 'videos');
if (!fs.existsSync(VIDEOS_DIR)) fs.mkdirSync(VIDEOS_DIR, { recursive: true });

// ---------- Video upload ----------
const ALLOWED_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.ogv', '.ogg']);
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 2048);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, VIDEOS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.mp4';
    cb(null, crypto.randomBytes(16).toString('hex') + safeExt);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext)) return cb(new Error('Unsupported video type: ' + ext));
    cb(null, true);
  }
}).single('video');

function deleteVideo(file) {
  if (!file) return;
  const safe = path.basename(String(file));
  if (!/^[A-Za-z0-9._-]+$/.test(safe)) return;
  fs.promises.unlink(path.join(VIDEOS_DIR, safe)).catch(() => {});
}

// ---------- Statements ----------
const getTx = db.prepare('SELECT * FROM transactions WHERE id = ?');
const getUser = db.prepare('SELECT * FROM users WHERE id = ?');
const getCourseRow = db.prepare('SELECT * FROM courses WHERE id = ?');
const getLectureRow = db.prepare('SELECT * FROM lectures WHERE id = ?');

// ---------- Overview ----------
router.get('/overview', (req, res) => {
  const count = (sql) => db.prepare(sql).get().c;
  res.json({
    users: count('SELECT COUNT(*) c FROM users'),
    courses: count('SELECT COUNT(*) c FROM courses'),
    lectures: count('SELECT COUNT(*) c FROM lectures'),
    enrollments: count('SELECT COUNT(*) c FROM enrollments'),
    pendingTopups: count("SELECT COUNT(*) c FROM transactions WHERE type='topup' AND status='pending'"),
    revenue: toMajor(db.prepare(
      "SELECT COALESCE(SUM(-amount_minor),0) s FROM transactions WHERE type='purchase' AND status='approved'"
    ).get().s),
    credited: toMajor(db.prepare(
      "SELECT COALESCE(SUM(amount_minor),0) s FROM transactions WHERE type='topup' AND status='approved'"
    ).get().s)
  });
});

// ---------- Top-up review ----------
router.get('/topups', (req, res) => {
  const status = req.query.status;
  const rows = status
    ? db.prepare(`SELECT t.*, u.name AS user_name, u.email AS user_email
                  FROM transactions t JOIN users u ON u.id = t.user_id
                  WHERE t.type='topup' AND t.status=? ORDER BY t.id DESC`).all(status)
    : db.prepare(`SELECT t.*, u.name AS user_name, u.email AS user_email
                  FROM transactions t JOIN users u ON u.id = t.user_id
                  WHERE t.type='topup' ORDER BY t.id DESC LIMIT 200`).all();
  res.json(rows.map(r => ({ ...transaction(r), userName: r.user_name, userEmail: r.user_email })));
});

const approveTopup = db.transaction((txId) => {
  const tx = getTx.get(txId);
  if (!tx || tx.type !== 'topup') { const e = new Error('Top-up not found.'); e.status = 404; throw e; }
  if (tx.status !== 'pending') { const e = new Error('This request was already ' + tx.status + '.'); e.status = 409; throw e; }
  db.prepare("UPDATE transactions SET status='approved', reviewed_at=datetime('now') WHERE id=?").run(txId);
  db.prepare('UPDATE users SET balance_minor = balance_minor + ? WHERE id = ?').run(tx.amount_minor, tx.user_id);
  return getUser.get(tx.user_id);
});

router.post('/topups/:id/approve', (req, res) => {
  try {
    const user = approveTopup(Number(req.params.id));
    res.json({ success: true, user: publicUser(user) });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

router.post('/topups/:id/reject', (req, res) => {
  const tx = getTx.get(Number(req.params.id));
  if (!tx || tx.type !== 'topup') return res.status(404).json({ error: 'Top-up not found.' });
  if (tx.status !== 'pending') return res.status(409).json({ error: 'This request was already ' + tx.status + '.' });
  db.prepare("UPDATE transactions SET status='rejected', reviewed_at=datetime('now'), note=COALESCE(?, note) WHERE id=?")
    .run(req.body && req.body.note ? String(req.body.note).slice(0, 300) : null, tx.id);
  res.json({ success: true });
});

// ---------- Users ----------
router.get('/users', (req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY id DESC').all();
  res.json(rows.map(u => publicUser(u)));
});

// Manual balance adjustment (+/- EGP) with a full ledger entry.
router.post('/users/:id/balance', (req, res) => {
  const userId = Number(req.params.id);
  const user = getUser.get(userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const deltaMinor = toMinor(req.body && req.body.amount);
  if (!deltaMinor) return res.status(400).json({ error: 'Enter a non-zero amount (EGP). Can be negative.' });
  if (user.balance_minor + deltaMinor < 0) return res.status(400).json({ error: 'Adjustment would make balance negative.' });

  const run = db.transaction(() => {
    db.prepare('UPDATE users SET balance_minor = balance_minor + ? WHERE id = ?').run(deltaMinor, userId);
    db.prepare(`INSERT INTO transactions (user_id, type, amount_minor, status, method, note, reviewed_at)
                VALUES (?, 'adjustment', ?, 'approved', 'admin', ?, datetime('now'))`)
      .run(userId, deltaMinor, (req.body && req.body.note) ? String(req.body.note).slice(0, 300) : 'Manual adjustment');
  });
  run();
  res.json({ success: true, user: publicUser(getUser.get(userId)) });
});

// ---------- Courses ----------
router.get('/courses', (req, res) => {
  const rows = db.prepare('SELECT * FROM courses ORDER BY position ASC, id ASC').all();
  res.json(rows.map(c => course(c)));
});

function parseCourseBody(body) {
  return {
    title: body.title ? String(body.title).trim() : null,
    slug: body.slug ? String(body.slug).trim() : null,
    description: body.description != null ? String(body.description) : null,
    cover_image: body.coverImage != null ? String(body.coverImage) : null,
    price_minor: body.price != null && body.price !== '' ? toMinor(body.price) : null,
    published: body.published === undefined ? 1 : (body.published ? 1 : 0),
    position: body.position != null && body.position !== '' ? Number(body.position) : 0
  };
}

router.post('/courses', (req, res) => {
  const c = parseCourseBody(req.body || {});
  if (!c.title) return res.status(400).json({ error: 'Title is required.' });
  const info = db.prepare(`INSERT INTO courses (title, slug, description, cover_image, price_minor, published, position)
                           VALUES (@title, @slug, @description, @cover_image, @price_minor, @published, @position)`).run(c);
  res.json({ success: true, course: course(getCourseRow.get(info.lastInsertRowid)) });
});

router.put('/courses/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = getCourseRow.get(id);
  if (!existing) return res.status(404).json({ error: 'Course not found.' });
  const c = parseCourseBody(req.body || {});
  db.prepare(`UPDATE courses SET title=@title, slug=@slug, description=@description, cover_image=@cover_image,
              price_minor=@price_minor, published=@published, position=@position WHERE id=@id`)
    .run({ ...c, title: c.title || existing.title, id });
  res.json({ success: true, course: course(getCourseRow.get(id)) });
});

router.delete('/courses/:id', (req, res) => {
  const id = Number(req.params.id);
  const lecs = db.prepare('SELECT video_file FROM lectures WHERE course_id = ?').all(id);
  db.prepare('DELETE FROM courses WHERE id = ?').run(id);
  lecs.forEach(l => deleteVideo(l.video_file));
  res.json({ success: true });
});

// ---------- Lectures ----------
router.get('/courses/:id/lectures', (req, res) => {
  const rows = db.prepare('SELECT * FROM lectures WHERE course_id = ? ORDER BY position ASC, id ASC').all(Number(req.params.id));
  res.json(rows.map(l => lecture(l)));
});

router.post('/courses/:id/lectures', upload, (req, res) => {
  const courseId = Number(req.params.id);
  if (!getCourseRow.get(courseId)) {
    if (req.file) deleteVideo(req.file.filename);
    return res.status(404).json({ error: 'Course not found.' });
  }
  if (!req.body.title) {
    if (req.file) deleteVideo(req.file.filename);
    return res.status(400).json({ error: 'Title is required.' });
  }
  const info = db.prepare(`INSERT INTO lectures
      (course_id, title, description, price_minor, video_file, duration_seconds, position, published)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    courseId,
    String(req.body.title).trim(),
    req.body.description != null ? String(req.body.description) : null,
    toMinor(req.body.price || 0),
    req.file ? req.file.filename : null,
    req.body.durationSeconds ? Number(req.body.durationSeconds) : null,
    req.body.position ? Number(req.body.position) : 0,
    req.body.published === '0' || req.body.published === 0 ? 0 : 1
  );
  res.json({ success: true, lecture: lecture(getLectureRow.get(info.lastInsertRowid)) });
});

router.put('/lectures/:id', upload, (req, res) => {
  const id = Number(req.params.id);
  const existing = getLectureRow.get(id);
  if (!existing) {
    if (req.file) deleteVideo(req.file.filename);
    return res.status(404).json({ error: 'Lecture not found.' });
  }
  if (req.file) deleteVideo(existing.video_file);
  db.prepare(`UPDATE lectures SET
      title=@title, description=@description, price_minor=@price_minor,
      video_file=@video_file, duration_seconds=@duration_seconds, position=@position, published=@published
      WHERE id=@id`).run({
    id,
    title: req.body.title ? String(req.body.title).trim() : existing.title,
    description: req.body.description != null ? String(req.body.description) : existing.description,
    price_minor: req.body.price != null && req.body.price !== '' ? toMinor(req.body.price) : existing.price_minor,
    video_file: req.file ? req.file.filename : existing.video_file,
    duration_seconds: req.body.durationSeconds ? Number(req.body.durationSeconds) : existing.duration_seconds,
    position: req.body.position != null && req.body.position !== '' ? Number(req.body.position) : existing.position,
    published: req.body.published === undefined ? existing.published : (req.body.published === '0' || req.body.published === 0 ? 0 : 1)
  });
  res.json({ success: true, lecture: lecture(getLectureRow.get(id)) });
});

router.delete('/lectures/:id', (req, res) => {
  const id = Number(req.params.id);
  const l = getLectureRow.get(id);
  if (l) deleteVideo(l.video_file);
  db.prepare('DELETE FROM lectures WHERE id = ?').run(id);
  res.json({ success: true });
});

// ---------- Settings ----------
router.get('/settings', (req, res) => {
  res.json({
    siteName: getSetting('site_name', 'My Courses'),
    minTopup: toMajor(Number(getSetting('min_topup_minor', '5000'))),
    paymentMethods: getJson('payment_methods', [])
  });
});

router.put('/settings', (req, res) => {
  const { siteName, minTopup, paymentMethods } = req.body || {};
  if (siteName != null) setSetting('site_name', String(siteName).trim());
  if (minTopup != null && toMinor(minTopup) > 0) setSetting('min_topup_minor', String(toMinor(minTopup)));
  if (Array.isArray(paymentMethods)) {
    const clean = paymentMethods
      .filter(m => m && m.id && m.label)
      .map(m => ({
        id: String(m.id).trim(),
        label: String(m.label).trim(),
        number: m.number != null ? String(m.number).trim() : '',
        holder: m.holder != null ? String(m.holder).trim() : '',
        instructions: m.instructions != null ? String(m.instructions).trim() : ''
      }));
    if (clean.length) setJson('payment_methods', clean);
  }
  res.json({ success: true });
});

// Multer / upload error handler (file too large, bad type, etc.)
router.use((err, _req, res, _next) => {
  res.status(err.status || 400).json({ error: err.message || 'Upload failed.' });
});

module.exports = router;
