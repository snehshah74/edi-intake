'use strict';
const iso = d => /^\d{8}$/.test(d) ? d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6) : d;
// Checks CSV / TSV / pipe / semicolon claims and enrollment files. Column names are matched loosely.
const { npiValid, icd10 } = require('./x12');

const SYN = {
  member_id: 'memberid member memid subscriberid patientid memberno membernumber mbrid insuredid memberidnumber',
  dob: 'dob birthdate dateofbirth memberdob birthdt',
  gender: 'gender sex membergender',
  claim_id: 'claimid claimnumber claimno clmid icn dcn claimnum claim',
  service_date: 'servicedate dos dateofservice fromdate servicefromdate svcdate servicedt',
  paid_date: 'paiddate paymentdate paiddt checkdate processeddate',
  dx_code: 'dx dxcode diagnosis diagnosiscode primarydx dx1 icd10 icdcode diagcode icd10code',
  proc_code: 'proccode procedurecode cpt cptcode hcpcs procedure cpthcpcs hcpcscode',
  billed_amt: 'billedamount chargeamount billedamt charge charges billed',
  allowed_amt: 'allowedamount allowedamt allowed',
  paid_amt: 'paidamount paidamt paid paymentamount',
  provider_npi: 'npi providernpi renderingnpi billingnpi rendprovnpi',
  plan_id: 'planid plan productid product planname lob plancode',
  zip: 'zip zipcode postalcode memberzip',
  coverage_start: 'coveragestart effectivedate effdate startdate coveragestartdate effectivedt coverageeffectivedate',
  coverage_end: 'coverageend termdate enddate termination coverageenddate termdt coverageterminationdate',
};
const MAP = {}; Object.entries(SYN).forEach(([k, v]) => v.split(' ').forEach(w => MAP[w] = k));
const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]/g, '');

function detectDelim(lines) {
  let best = ',', score = 0;
  for (const d of [',', '\t', '|', ';']) {
    const counts = lines.slice(0, 25).map(l => l.split(d).length);
    const mode = counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)];
    const same = counts.filter(c => c === mode).length / counts.length;
    const sc = mode > 1 ? same * Math.min(mode, 30) : 0;
    if (sc > score) { score = sc; best = d; }
  }
  return best;
}
// Quote-aware record parser. Returns records with the physical line each one starts on.
function records(text, delim) {
  const out = []; let f = [], cur = '', q = false, line = 1, start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else { if (ch === '\n') line++; cur += ch; } continue; }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === delim) { f.push(cur); cur = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); f = []; cur = ''; line++; start = line; continue; }
    cur += ch;
  }
  if (cur !== '' || f.length) { f.push(cur); if (!(f.length === 1 && f[0].trim() === '')) out.push({ f, line: start }); }
  return out;
}
function parseDate(s) {
  s = String(s).trim(); let y, m, d, fmt, mt;
  if ((mt = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s))) { y = +mt[1]; m = +mt[2]; d = +mt[3]; fmt = 'YYYY-MM-DD'; }
  else if ((mt = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) { y = +mt[1]; m = +mt[2]; d = +mt[3]; fmt = 'YYYYMMDD'; }
  else if ((mt = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s))) { y = +mt[1]; m = +mt[2]; d = +mt[3]; fmt = 'YYYY/MM/DD'; }
  else if ((mt = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { m = +mt[1]; d = +mt[2]; y = +mt[3]; fmt = 'MM/DD/YYYY'; }
  else if ((mt = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(s))) { m = +mt[1]; d = +mt[2]; y = +mt[3]; y += y <= 30 ? 2000 : 1900; fmt = 'MM/DD/YY'; }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1880 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { ymd: String(y).padStart(4, '0') + String(m).padStart(2, '0') + String(d).padStart(2, '0'), fmt };
}
const money = s => { const t = String(s).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'); return /^-?\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NaN; };

function check(text, c, today) {
  const rawLines = text.replace(/\r/g, '').split('\n');
  const delim = detectDelim(rawLines.filter(l => l.trim()));
  const recs = records(text, delim);
  if (recs.length < 2) return { error: 'The file has a header but no data rows, or it is not a delimited table.' };
  const hdr = recs[0].f.map(h => h.trim());
  const col = {}; const fuzzy = n => (/dob|birth/.test(n) ? 'dob' : /npi$/.test(n) ? 'provider_npi' : /^(member|subscriber|patient)(id|no|num)/.test(n) ? 'member_id' : /(effective|eff)(date|dt)?$/.test(n) ? 'coverage_start' : /(term|termination)(date|dt)?$/.test(n) ? 'coverage_end' : undefined);
  hdr.forEach((h, i) => { const k = MAP[norm(h)] || fuzzy(norm(h)); if (k && col[k] === undefined) col[k] = i; });
  const has = k => col[k] !== undefined;
  const claims = has('claim_id') || has('proc_code') || has('dx_code');
  const enroll = !claims && has('coverage_start');
  if (!claims && !enroll) return { error: 'Could not tell what kind of file this is. Columns found: ' + hdr.join(', ') + '. A claims file needs columns like claim id, diagnosis and procedure. An enrollment file needs member id and coverage start date.' };
  const hdrRec = recs[0];
  const miss = (k, label, sev) => { if (!has(k)) c.add('COL_MISSING', hdrRec.line, 'No column found for ' + label + '. Columns found: ' + hdr.join(', ') + '.', '', sev); };
  if (claims) {
    miss('member_id', 'member ID', 'blocker'); miss('claim_id', 'claim ID', 'blocker'); miss('service_date', 'service date', 'blocker'); miss('dx_code', 'diagnosis code', 'blocker'); miss('proc_code', 'procedure code', 'blocker');
    if (!has('paid_amt') && !has('allowed_amt') && !has('billed_amt')) c.add('COL_MISSING', hdrRec.line, 'No amount column found (billed, allowed or paid).', '', 'blocker');
    miss('dob', 'date of birth', 'warning'); miss('gender', 'gender', 'warning'); miss('provider_npi', 'provider NPI', 'warning'); miss('plan_id', 'plan ID', 'warning'); miss('paid_date', 'paid date', 'warning');
  } else { miss('member_id', 'member ID', 'blocker'); miss('coverage_start', 'coverage start date', 'blocker'); miss('dob', 'date of birth', 'warning'); miss('plan_id', 'plan ID', 'warning'); miss('coverage_end', 'coverage end date', 'warning'); }

  const fmts = {}; const noteFmt = (k, f) => { (fmts[k] = fmts[k] || {})[f] = (fmts[k][f] || 0) + 1; };
  const get = (r, k) => has(k) ? (r.f[col[k]] || '').trim() : '';
  const dateCol = (r, k, label) => { const v = get(r, k); if (!v) return ''; const p = parseDate(v); if (!p) { c.add('DATE_BAD', r.line, label + ' "' + v + '" is not a recognizable date.'); return ''; } noteFmt(k, p.fmt); if (p.ymd > today && k !== 'coverage_end') c.add('DATE_FUTURE', r.line, label + ' ' + v + ' is in the future.'); return p.ymd; };
  const seen = new Map(); const svc = []; const cov = new Map(); let rows = 0; const members = new Set();
  const total = recs.length - 1;
  for (let i = 1; i < recs.length; i++) {
    const r = recs[i]; rows++;
    if (r.f.length !== hdr.length) { c.add('ROW_SHAPE', r.line, 'This row has ' + r.f.length + ' fields but the header has ' + hdr.length + '. A comma or quote may be unescaped.'); if (has('member_id') && (r.f[col.member_id] || '').trim()) members.add(r.f[col.member_id].trim()); continue; }
    const mid = get(r, 'member_id'); if (!mid) c.add('MEMBER_MISSING', r.line, 'Row has no member ID.'); else members.add(mid);
    if (has('dob')) { const v = get(r, 'dob'); if (!v) c.add('DOB_MISSING', r.line, 'Member ' + (mid || '(no id)') + ' has no date of birth.'); else dateCol(r, 'dob', 'Birth date'); }
    if (has('gender')) { const g = get(r, 'gender').toUpperCase(); if (g && !['M', 'F', 'U', 'MALE', 'FEMALE', 'UNKNOWN', 'X', 'O'].includes(g)) c.add('GENDER_BAD', r.line, 'Sex value "' + get(r, 'gender') + '".'); }
    if (claims) {
      const cid = get(r, 'claim_id'); if (!cid && has('claim_id')) c.add('CLAIM_ID_MISSING', r.line, 'Row has no claim ID.');
      const sd = dateCol(r, 'service_date', 'Service date'); if (sd) svc.push(sd);
      const pd = dateCol(r, 'paid_date', 'Paid date'); if (sd && pd && pd < sd) c.add('DATE_ORDER', r.line, 'Claim ' + cid + ' was paid (' + iso(pd) + ') before service (' + iso(sd) + ').');
      if (has('dx_code')) { const raw = get(r, 'dx_code'); if (!raw) c.add('DX_MISSING', r.line, 'Claim ' + cid + ' has no diagnosis.'); else { const dx = raw.replace(/\./g, '').toUpperCase(); if (/^\d/.test(dx)) c.add('DX_BAD', r.line, 'Claim ' + cid + ' diagnosis "' + raw + '" looks like an older ICD-9 code.'); else if (!icd10(dx)) c.add('DX_BAD', r.line, 'Claim ' + cid + ' diagnosis "' + raw + '" is not valid ICD-10.'); } }
      if (has('proc_code')) { const pc = get(r, 'proc_code'); if (pc && !/^[A-Z0-9]{5}$/i.test(pc.replace(/-.*/, ''))) c.add('PROC_BAD', r.line, 'Claim ' + cid + ' procedure "' + pc + '" is not a 5-character code.'); else if (!pc) c.add('PROC_BAD', r.line, 'Claim ' + cid + ' has no procedure code.'); }
      ['billed_amt', 'allowed_amt', 'paid_amt'].forEach(k => { if (!has(k)) return; const v = get(r, k); if (v === '') return; const n = money(v); if (isNaN(n)) c.add('AMOUNT_BAD', r.line, ({billed_amt:'charge amount',allowed_amt:'allowed amount',paid_amt:'paid amount'})[k] + ' "' + v + '" is not a number.'); else if (n < 0) c.add('AMOUNT_BAD', r.line, 'Claim ' + cid + ' has a negative ' + ({billed_amt:'charge amount',allowed_amt:'allowed amount',paid_amt:'paid amount'})[k] + ' (' + v + ').'); });
      if (has('provider_npi')) { const n = get(r, 'provider_npi'); if (n && !npiValid(n)) c.add('NPI_BAD', r.line, 'Provider NPI "' + n + '" is not a valid NPI.'); }
      if (cid) { const key = [cid, get(r, 'proc_code'), get(r, 'service_date'), get(r, 'dx_code'), get(r, 'paid_amt')].join('|'); if (seen.has(key)) c.add('CLAIM_DUP', r.line, 'Same as line ' + seen.get(key) + ' (claim ' + cid + ', same procedure, date and amount).'); else seen.set(key, r.line); }
    } else {
      const s = dateCol(r, 'coverage_start', 'Coverage start'); const e = dateCol(r, 'coverage_end', 'Coverage end');
      if (!get(r, 'coverage_start')) c.add('SEG_MISSING', r.line, 'Member ' + (mid || '(no id)') + ' has no coverage start date.');
      if (s && e && e < s) c.add('COV_ORDER', r.line, 'Member ' + mid + ' coverage ' + s + ' to ' + e + '.');
      if (has('plan_id') && !get(r, 'plan_id')) c.add('PLAN_MISSING', r.line, 'Member ' + (mid || '(no id)') + ' has no plan.');
      if (mid && s) { const key = mid + '|' + get(r, 'plan_id'); const l = cov.get(key) || []; const ee = e || '99991231'; const o = l.find(x => x.s <= ee && s <= x.e); if (o) c.add('MEMBER_DUP', r.line, 'Member ' + mid + ' overlaps coverage on line ' + o.line + '.'); l.push({ s, e: ee, line: r.line }); cov.set(key, l); }
    }
  }
  Object.keys(fmts).forEach(k => { const f = Object.keys(fmts[k]); if (f.length > 1) c.add('DATE_MIXED', hdrRec.line, 'Column "' + hdr[col[k]] + '" mixes date formats: ' + f.map(x => x + ' (' + fmts[k][x] + ')').join(', ') + '.'); });
  if (claims && svc.length) { svc.sort(); const a = svc[0], b = svc[svc.length - 1]; const months = (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(4, 6) - +a.slice(4, 6)) + 1; if (months < 12) c.add('HISTORY_SHORT', null, 'Service dates run ' + iso(a) + ' to ' + iso(b) + ', about ' + months + ' months. We usually need at least 12.'); }
  return { lines: rawLines, delim, claims, stats: claims ? { claims: total, members: members.size } : { records: total, members: members.size } };
}
module.exports = { check };
