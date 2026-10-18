'use strict';

// All money is stored as an integer number of piastres (1 EGP = 100 piastres)
// to avoid floating point rounding errors in balances.
const MINOR_PER_MAJOR = 100;

function toMinor(egp) {
  const n = Number(egp);
  if (!isFinite(n)) return 0;
  return Math.round(n * MINOR_PER_MAJOR);
}

function toMajor(minor) {
  return Math.round(Number(minor) || 0) / MINOR_PER_MAJOR;
}

function formatEgp(minor) {
  const major = toMajor(minor);
  return (Number.isInteger(major) ? major.toString() : major.toFixed(2)) + ' EGP';
}

module.exports = { MINOR_PER_MAJOR, toMinor, toMajor, formatEgp };
