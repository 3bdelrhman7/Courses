'use strict';

require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');

const { db } = require('./src/db');
const { attachUser } = require('./src/auth');

const authRoutes = require('./src/routes/auth');
const catalogRoutes = require('./src/routes/catalog');
const walletRoutes = require('./src/routes/wallet');
const streamRoutes = require('./src/routes/stream');
const adminRoutes = require('./src/routes/admin');

const app = express();
const PORT = process.env.PORT || 4000;

if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

const getUserById = db.prepare('SELECT * FROM users WHERE id = ?');
app.use(attachUser((id) => getUserById.get(id)));

// Static front-end (never exposes the private /storage folder).
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.use('/api/auth', authRoutes);
app.use('/api', catalogRoutes);   // /api/courses, /api/lectures, /api/my/lectures
app.use('/api', walletRoutes);    // /api/wallet, /api/payment-methods
app.use('/api', streamRoutes);    // /api/stream/:id  (token protected)
app.use('/api/admin', adminRoutes);

app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// JSON 404 for unknown API routes
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Fallback error handler
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Server error.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Courses site running: http://localhost:${PORT}  (admin: /admin)`);
  });
}

module.exports = app;
