'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { db } = require('../db');
const { verifyStreamToken } = require('../auth');

const router = express.Router();

const VIDEOS_DIR = path.join(__dirname, '..', '..', 'storage', 'videos');

const MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska'
};

const getLecture = db.prepare('SELECT * FROM lectures WHERE id = ?');
const getEnrollment = db.prepare('SELECT 1 FROM enrollments WHERE user_id = ? AND lecture_id = ?');

// GET /api/stream/:id?token=...
// Requires: a valid session cookie (req.user) AND a stream token issued to that
// same user for this same lecture. The real file path is never exposed.
router.get('/stream/:id', (req, res) => {
  const lectureId = Number(req.params.id);
  if (!Number.isInteger(lectureId)) return res.status(400).end();

  const payload = verifyStreamToken(String(req.query.token || ''));
  if (!payload || payload.lid !== lectureId) return res.status(403).end('Invalid or expired stream token.');

  // Session must belong to the same user the token was issued to.
  if (!req.user || req.user.id !== payload.uid) return res.status(403).end('Session mismatch.');

  const lec = getLecture.get(lectureId);
  if (!lec || !lec.video_file || !lec.published) return res.status(404).end('Not found.');

  const owns = req.user.role === 'admin' || !!getEnrollment.get(req.user.id, lectureId);
  if (!owns) return res.status(403).end('No access to this lecture.');

  // Hardened path building — never allow traversal, only our random filenames.
  const safeName = path.basename(String(lec.video_file));
  if (!/^[A-Za-z0-9._-]+$/.test(safeName)) return res.status(500).end('Bad video reference.');
  const filePath = path.join(VIDEOS_DIR, safeName);

  let stat;
  try { stat = fs.statSync(filePath); }
  catch { return res.status(404).end('Video file missing.'); }

  const ext = path.extname(safeName).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';

  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Advise well-behaved players this is not a download.
  res.setHeader('Content-Transfer-Encoding', 'binary');

  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m) { res.status(416).setHeader('Content-Range', `bytes */${stat.size}`); return res.end(); }
    let start = m[1] === '' ? null : parseInt(m[1], 10);
    let end = m[2] === '' ? null : parseInt(m[2], 10);
    if (start === null && end === null) { res.status(416).setHeader('Content-Range', `bytes */${stat.size}`); return res.end(); }
    if (start === null) { // suffix range: last N bytes
      start = Math.max(0, stat.size - end);
      end = stat.size - 1;
    } else if (end === null || end >= stat.size) {
      end = stat.size - 1;
    }
    if (start > end || start >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`);
      return res.end();
    }
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', chunkSize);
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  }

  res.status(200);
  res.setHeader('Content-Length', stat.size);
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
});

module.exports = router;
