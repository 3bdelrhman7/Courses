'use strict';

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-insecure-jwt-secret-change-me';
const STREAM_SECRET = process.env.STREAM_SECRET || 'dev-insecure-stream-secret-change-me';

const COOKIE_NAME = 'session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const STREAM_TTL_SECONDS = 60 * 60 * 2;        // 2 hours per stream token

function signSession(user) {
  return jwt.sign(
    { uid: user.id, role: user.role },
    JWT_SECRET,
    { expiresIn: SESSION_TTL_SECONDS }
  );
}

function verifySession(token) {
  try { return jwt.verify(token, JWT_SECRET); }
  catch { return null; }
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_SECONDS * 1000,
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

// Attach req.user (fresh from DB) when a valid session cookie is present.
function attachUser(getUserById) {
  return (req, _res, next) => {
    req.user = null;
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (token) {
      const payload = verifySession(token);
      if (payload && payload.uid) {
        const u = getUserById(payload.uid);
        if (u) req.user = u;
      }
    }
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'You must be logged in.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'You must be logged in.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
  next();
}

// ---------- Video stream tokens ----------
// Bound to a specific user + lecture; the recipient must ALSO hold the matching
// session cookie, so a shared stream URL is useless to anyone else.
function signStreamToken(userId, lectureId) {
  return jwt.sign(
    { uid: userId, lid: lectureId, t: 'stream' },
    STREAM_SECRET,
    { expiresIn: STREAM_TTL_SECONDS }
  );
}

function verifyStreamToken(token) {
  try {
    const p = jwt.verify(token, STREAM_SECRET);
    return p && p.t === 'stream' ? p : null;
  } catch { return null; }
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_SECONDS,
  STREAM_TTL_SECONDS,
  signSession,
  verifySession,
  setSessionCookie,
  clearSessionCookie,
  attachUser,
  requireAuth,
  requireAdmin,
  signStreamToken,
  verifyStreamToken
};
