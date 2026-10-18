'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth, signStreamToken, STREAM_TTL_SECONDS } = require('../auth');
const { course, lecture } = require('../serialize');
const { toMajor } = require('../money');

const router = express.Router();

// ---------- Prepared statements ----------
const listCourses = db.prepare(`
  SELECT c.*,
    (SELECT COUNT(*) FROM lectures l WHERE l.course_id = c.id AND l.published = 1) AS lecture_count,
    (SELECT MIN(l.price_minor) FROM lectures l WHERE l.course_id = c.id AND l.published = 1) AS min_price
  FROM courses c
  WHERE c.published = 1
  ORDER BY c.position ASC, c.id ASC
`);
const getCourse = db.prepare('SELECT * FROM courses WHERE id = ?');
const listLectures = db.prepare(
  'SELECT * FROM lectures WHERE course_id = ? AND published = 1 ORDER BY position ASC, id ASC'
);
const getLecture = db.prepare('SELECT * FROM lectures WHERE id = ?');
const getEnrollment = db.prepare('SELECT * FROM enrollments WHERE user_id = ? AND lecture_id = ?');
const listEnrolled = db.prepare(`
  SELECT l.*, c.title AS course_title, e.granted_at
  FROM enrollments e
  JOIN lectures l ON l.id = e.lecture_id
  JOIN courses c ON c.id = l.course_id
  WHERE e.user_id = ?
  ORDER BY e.granted_at DESC
`);

function userOwns(userId, lectureId) {
  return !!getEnrollment.get(userId, lectureId);
}

// ---------- Public browsing ----------
router.get('/courses', (req, res) => {
  const rows = listCourses.all();
  res.json(rows.map(r => course(r, {
    lectureCount: r.lecture_count,
    fromPrice: r.min_price == null ? null : toMajor(r.min_price)
  })));
});

router.get('/courses/:id', (req, res) => {
  const c = getCourse.get(Number(req.params.id));
  if (!c || !c.published) return res.status(404).json({ error: 'Course not found.' });
  const rows = listLectures.all(c.id);
  const enrolledIds = new Set();
  if (req.user) {
    for (const l of rows) if (userOwns(req.user.id, l.id)) enrolledIds.add(l.id);
  }
  res.json({
    course: course(c, { lectureCount: rows.length }),
    lectures: rows.map(l => lecture(l, { enrolled: enrolledIds.has(l.id) }))
  });
});

router.get('/lectures/:id', (req, res) => {
  const l = getLecture.get(Number(req.params.id));
  if (!l || !l.published) return res.status(404).json({ error: 'Lecture not found.' });
  const enrolled = req.user ? userOwns(req.user.id, l.id) : false;
  res.json({ lecture: lecture(l, { enrolled }) });
});

// ---------- My lectures ----------
router.get('/my/lectures', requireAuth, (req, res) => {
  const rows = listEnrolled.all(req.user.id);
  res.json(rows.map(l => lecture(l, { enrolled: true, courseTitle: l.course_title, grantedAt: l.granted_at })));
});

// ---------- Purchase a lecture with account balance ----------
const doPurchase = db.transaction((userId, lectureId) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  const lec = getLecture.get(lectureId);
  if (!lec || !lec.published) {
    const err = new Error('Lecture not found.');
    err.status = 404; throw err;
  }
  if (getEnrollment.get(userId, lectureId)) {
    return { alreadyOwned: true, balance: toMajor(user.balance_minor), lecture: lec };
  }
  if (lec.price_minor > user.balance_minor) {
    const err = new Error('Insufficient balance. Please top up your wallet.');
    err.status = 400; err.code = 'INSUFFICIENT_BALANCE'; throw err;
  }
  db.prepare('UPDATE users SET balance_minor = balance_minor - ? WHERE id = ?').run(lec.price_minor, userId);
  db.prepare('INSERT INTO enrollments (user_id, lecture_id, price_minor) VALUES (?, ?, ?)')
    .run(userId, lectureId, lec.price_minor);
  db.prepare(`INSERT INTO transactions (user_id, type, amount_minor, status, method, lecture_id, note, reviewed_at)
              VALUES (?, 'purchase', ?, 'approved', 'balance', ?, ?, datetime('now'))`)
    .run(userId, -lec.price_minor, lectureId, 'Purchased: ' + lec.title);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  return { alreadyOwned: false, balance: toMajor(fresh.balance_minor), lecture: lec };
});

router.post('/lectures/:id/purchase', requireAuth, (req, res) => {
  const lectureId = Number(req.params.id);
  try {
    const result = doPurchase(req.user.id, lectureId);
    res.json({
      success: true,
      alreadyOwned: result.alreadyOwned,
      balance: result.balance,
      lecture: lecture(result.lecture, { enrolled: true })
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, code: e.code });
  }
});

// ---------- Issue a short-lived stream token (access check) ----------
router.get('/lectures/:id/access', requireAuth, (req, res) => {
  const lectureId = Number(req.params.id);
  const lec = getLecture.get(lectureId);
  if (!lec || !lec.published) return res.status(404).json({ error: 'Lecture not found.' });
  if (!lec.video_file) return res.status(409).json({ error: 'This lecture has no video uploaded yet.' });
  const isOwner = userOwns(req.user.id, lectureId);
  if (!isOwner && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'You have not purchased this lecture.' });
  }
  res.json({
    streamToken: signStreamToken(req.user.id, lectureId),
    expiresIn: STREAM_TTL_SECONDS,
    lecture: lecture(lec, { enrolled: isOwner })
  });
});

module.exports = router;
