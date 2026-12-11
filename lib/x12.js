'use strict';
// Minimal X12 reader: finds separators from the fixed-width ISA segment and splits into segments.
function parse(text) {
  const raw = String(text).replace(/^﻿/, '');
  const start = raw.indexOf('ISA');
  if (start < 0) return { error: 'No ISA segment found. This does not look like an X12 file.' };
  const isa = raw.slice(start, start + 106);
  if (isa.length < 106) return { error: 'ISA segment is shorter than the required 106 characters.' };
  const el = isa[3], comp = isa[104], term = isa[105];
  const body = raw.slice(start);
  const parts = body.split(term).map(s => s.replace(/^[\r\n\s]+/, '').replace(/[\r\n]+$/, '')).filter(s => s.length);
  const segs = parts.map((s, i) => { const f = s.split(el); return { id: f[0], f, idx: i + 1, text: s }; });
  return { el, comp, term, segs };
}
const el = (seg, n) => (seg && seg.f[n] !== undefined ? seg.f[n] : '');
function validDate8(s) {
  if (!/^\d{8}$/.test(s)) return false;
  const y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 1880 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function npiValid(n) {
  if (!/^\d{10}$/.test(n)) return false;
  const s = '80840' + n; let sum = 0, alt = false;
  for (let i = s.length - 1; i >= 0; i--) { let d = +s[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; }
  return sum % 10 === 0;
}
const icd10 = c => /^[A-TV-Z][0-9][0-9AB]([0-9A-TV-Z]{0,4})$/.test(c);
module.exports = { parse, el, validDate8, npiValid, icd10 };
