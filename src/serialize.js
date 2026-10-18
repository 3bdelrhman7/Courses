'use strict';

const { toMajor } = require('./money');

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    balance: toMajor(u.balance_minor),
    createdAt: u.created_at
  };
}

function course(c, extra = {}) {
  if (!c) return null;
  return {
    id: c.id,
    title: c.title,
    slug: c.slug,
    description: c.description,
    coverImage: c.cover_image,
    price: c.price_minor == null ? null : toMajor(c.price_minor),
    published: !!c.published,
    position: c.position,
    createdAt: c.created_at,
    ...extra
  };
}

function lecture(l, extra = {}) {
  if (!l) return null;
  return {
    id: l.id,
    courseId: l.course_id,
    title: l.title,
    description: l.description,
    price: toMajor(l.price_minor),
    hasVideo: !!l.video_file,
    durationSeconds: l.duration_seconds,
    position: l.position,
    published: !!l.published,
    createdAt: l.created_at,
    ...extra
  };
}

function transaction(t) {
  if (!t) return null;
  return {
    id: t.id,
    type: t.type,
    amount: toMajor(t.amount_minor),
    status: t.status,
    method: t.method,
    reference: t.reference,
    note: t.note,
    lectureId: t.lecture_id,
    createdAt: t.created_at,
    reviewedAt: t.reviewed_at
  };
}

module.exports = { publicUser, course, lecture, transaction };
