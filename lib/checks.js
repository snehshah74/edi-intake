'use strict';
const { parse, el, validDate8, npiValid, icd10 } = require('./x12');
const delimited = require('./delimited');

// Every problem has a stable code so the fix list can group them.
const CATALOG = {
  ENV_COUNT:     { sev: 'blocker', title: 'Envelope counts do not match', fix: 'regenerate the file so segment and group counts in SE, GE and IEA match the contents' },
  ENV_CONTROL:   { sev: 'blocker', title: 'Envelope control numbers do not match', fix: 'make the control numbers in ISA/IEA, GS/GE and ST/SE match' },
  NPI_BAD:       { sev: 'blocker', title: 'Provider NPI fails the check digit', fix: 'send valid 10-digit NPIs, not internal provider IDs' },
  MEMBER_MISSING:{ sev: 'blocker', title: 'Member ID missing', fix: 'populate the member ID on every subscriber loop', fixT: 'fill in the member ID on every row' },
  CLAIM_ID_MISSING:{ sev: 'blocker', title: 'Claim ID missing', fix: 'populate CLM01 on every claim', fixT: 'fill in the claim ID on every row' },
  CLAIM_DUP:     { sev: 'warning', title: 'Claim ID repeated', fix: 'confirm whether repeats are resubmissions or replacements and send the frequency code that says so', fixT: 'confirm whether repeats are resubmissions or replacements, and add a column that says which' },
  CHARGE_TOTAL:  { sev: 'blocker', title: 'Claim total does not equal the sum of its lines', fix: 'make CLM02 equal the sum of line charges', fixT: 'make the claim total equal the sum of its line charges' },
  DX_BAD:        { sev: 'blocker', title: 'Diagnosis code is not valid ICD-10', fix: 'send ICD-10-CM codes without the decimal point, or tell us which rows carry older codes' },
  DX_MISSING:    { sev: 'warning', title: 'No diagnosis on claim', fix: 'include the HI segment with at least the principal diagnosis', fixT: 'include at least the principal diagnosis on every claim' },
  DATE_BAD:      { sev: 'blocker', title: 'Date is not a real date', fix: 'send valid dates in one consistent format, such as YYYY-MM-DD (CCYYMMDD in X12 files)', fixT: 'send valid dates in one consistent format, such as YYYY-MM-DD' },
  DATE_FUTURE:   { sev: 'warning', title: 'Date is in the future', fix: 'check the date fields and the extract date' },
  DOB_MISSING:   { sev: 'warning', title: 'Date of birth missing', fix: 'populate DMG02 for every subscriber', fixT: 'fill in the date of birth for every member' },
  GENDER_BAD:    { sev: 'info', title: 'Gender code is not M, F or U', fix: 'use M, F or U in DMG03', fixT: 'use M, F or U in the sex column' },
  PROC_BAD:      { sev: 'blocker', title: 'Procedure code is not 5 characters', fix: 'send HCPCS/CPT codes as HC:XXXXX', fixT: 'send procedure codes as 5 characters, such as 99213' },
  AMOUNT_BAD:    { sev: 'warning', title: 'Amount is negative or not a number', fix: 'tell us how reversals are sent, or use claim frequency code 8 for voids', fixT: 'tell us how reversals are sent, such as negative amounts or a void flag' },
  COV_ORDER:     { sev: 'blocker', title: 'Coverage ends before it starts', fix: 'check the coverage begin and end dates' },
  MEMBER_DUP:    { sev: 'warning', title: 'Member appears more than once with overlapping coverage', fix: 'send one active record per member and plan, or confirm the overlap is intended' },
  PLAN_MISSING:  { sev: 'warning', title: 'Plan or product identifier missing', fix: 'populate the plan ID (HD loop or REF*1L)', fixT: 'fill in the plan or product ID on every row' },
  COL_MISSING:   { sev: 'blocker', title: 'Expected column is missing', fix: 'add the column to the extract, or tell us which existing column holds this' },
  ROW_SHAPE:     { sev: 'blocker', title: 'Row has the wrong number of fields', fix: 'check for unescaped commas or quotes in text fields and re-export' },
  DATE_ORDER:    { sev: 'warning', title: 'Paid date is before the service date', fix: 'check whether the two date columns are swapped or mislabeled' },
  DATE_MIXED:    { sev: 'warning', title: 'Dates use more than one format', fix: 'send every date in one format, ideally YYYY-MM-DD' },
  HISTORY_SHORT: { sev: 'warning', title: 'Not enough months of history', fix: 'send at least 12 months of history, then a monthly update' },
  SEG_MISSING:   { sev: 'blocker', title: 'Required segment missing', fix: 'include the required segment' },
};

function mkCollector() {
  const issues = [];
  return {
    issues,
    add(code, seg, detail, ctx, sev) { if (issues.length >= 5000) { issues.truncated = true; return; } issues.push({ code, sev: sev || CATALOG[code].sev, title: CATALOG[code].title, detail, seg: (seg && typeof seg === 'object') ? seg.idx : (typeof seg === 'number' ? seg : null), ctx: ctx || '' }); },
  };
}

function envelope(P, c) {
  const S = P.segs, by = id => S.filter(s => s.id === id);
  const isa = by('ISA')[0], iea = by('IEA')[0];
  if (!iea) c.add('SEG_MISSING', null, 'IEA trailer is missing, so the file may be truncated.');
  if (isa && iea) {
    if (el(isa, 13) !== el(iea, 2)) c.add('ENV_CONTROL', iea, 'ISA13 is ' + el(isa, 13) + ' but IEA02 is ' + el(iea, 2) + '.');
    if (+el(iea, 1) !== by('GS').length) c.add('ENV_COUNT', iea, 'IEA01 says ' + el(iea, 1) + ' groups, file has ' + by('GS').length + '.');
  }
  const gs = by('GS'), ge = by('GE');
  gs.forEach((g, i) => { const e = ge[i]; if (!e) c.add('SEG_MISSING', g, 'GE trailer missing for group ' + el(g, 6)); else if (el(g, 6) !== el(e, 2)) c.add('ENV_CONTROL', e, 'GS06 ' + el(g, 6) + ' vs GE02 ' + el(e, 2) + '.'); });
  const st = by('ST');
  st.forEach(t => {
    const i = S.indexOf(t); const j = S.findIndex((s, k) => k > i && s.id === 'SE');
    if (j < 0) { c.add('SEG_MISSING', t, 'SE trailer missing for transaction ' + el(t, 2)); return; }
    const se = S[j]; const count = j - i + 1;
    if (+el(se, 1) !== count) c.add('ENV_COUNT', se, 'SE01 says ' + el(se, 1) + ' segments, transaction has ' + count + '.', 'ST ' + el(t, 2));
    if (el(t, 2) !== el(se, 2)) c.add('ENV_CONTROL', se, 'ST02 ' + el(t, 2) + ' vs SE02 ' + el(se, 2) + '.');
  });
}

function check837(P, c, today) {
  const S = P.segs; let billNpi = null; let sub = null; let patient = null; let cur = null; const seen = new Map(); const claims = [];
  const closeClaim = () => {
    if (!cur) return;
    cur.skipSum = cur.skipSum || false;
    if (!cur.hasDx) c.add('DX_MISSING', cur.seg, 'Claim ' + (cur.id || '(no id)') + ' has no HI segment.', 'claim ' + cur.id);
    if (!cur.skipSum && cur.lines.length && Math.abs(cur.lines.reduce((a, b) => a + b, 0) - cur.total) > 0.005) c.add('CHARGE_TOTAL', cur.seg, 'Claim ' + cur.id + ' total is ' + cur.total.toFixed(2) + ' but lines add to ' + cur.lines.reduce((a, b) => a + b, 0).toFixed(2) + '.', 'claim ' + cur.id);
    claims.push(cur); cur = null;
  };
  for (const s of S) {
    if (s.id === 'NM1' && el(s, 1) === '85') { billNpi = el(s, 9); if (!npiValid(billNpi)) c.add('NPI_BAD', s, 'Billing provider NPI "' + billNpi + '" is not a valid NPI.'); }
    if (s.id === 'NM1' && el(s, 1) === 'IL') { closeClaim(); sub = { id: el(s, 9), seg: s }; if (!sub.id) c.add('MEMBER_MISSING', s, 'Subscriber loop has no member ID.'); }
    if (s.id === 'DMG' && sub) {
      if (!el(s, 2)) c.add('DOB_MISSING', s, 'Member ' + sub.id + ' has no date of birth.');
      else if (!validDate8(el(s, 2))) c.add('DATE_BAD', s, 'Birth date "' + el(s, 2) + '" for member ' + sub.id + '.');
      if (el(s, 3) && !'MFU'.includes(el(s, 3))) c.add('GENDER_BAD', s, 'Gender "' + el(s, 3) + '" for member ' + sub.id + '.');
    }
    if (s.id === 'NM1' && el(s, 1) === 'QC') patient = el(s, 9);
    if (s.id === 'CLM') {
      closeClaim();
      const id = el(s, 1); cur = { id, seg: s, total: parseFloat(el(s, 2)) || 0, lines: [], hasDx: false, member: sub && sub.id };
      if (!id) c.add('CLAIM_ID_MISSING', s, 'A claim has no CLM01.');
      else { if (seen.has(id)) c.add('CLAIM_DUP', s, 'Claim ' + id + ' already appeared at segment ' + seen.get(id) + '.', 'claim ' + id); else seen.set(id, s.idx); }
      if (!/^-?\d+(\.\d+)?$/.test(el(s, 2))) c.add('AMOUNT_BAD', s, 'Claim ' + id + ' charge "' + el(s, 2) + '" is not a number.', 'claim ' + id);
      else if (parseFloat(el(s, 2)) < 0) c.add('AMOUNT_BAD', s, 'Claim ' + id + ' has a negative charge.', 'claim ' + id);
    }
    if (s.id === 'HI' && cur) {
      cur.hasDx = true;
      for (let i = 1; i < s.f.length; i++) { const parts = s.f[i].split(P.comp); const code = (parts[1] || '').trim(); if (!code) continue; if (!icd10(code)) c.add('DX_BAD', s, 'Claim ' + cur.id + ' diagnosis "' + code + '" is not valid ICD-10.', 'claim ' + cur.id); }
    }
    if (s.id === 'SV1' && cur) {
      const proc = el(s, 1).split(P.comp)[1] || '';
      if (proc.length !== 5) c.add('PROC_BAD', s, 'Claim ' + cur.id + ' procedure "' + proc + '".', 'claim ' + cur.id);
      const amt = el(s, 2);
      if (!/^-?\d+(\.\d+)?$/.test(amt) || parseFloat(amt) < 0) { c.add('AMOUNT_BAD', s, 'Claim ' + cur.id + ' line charge "' + amt + '".', 'claim ' + cur.id); cur.skipSum = true; }
      else cur.lines.push(parseFloat(amt));
    }
    if (s.id === 'DTP' && cur && ['472', '435', '096'].includes(el(s, 1))) {
      const d = el(s, 3);
      if (!validDate8(d)) c.add('DATE_BAD', s, 'Claim ' + cur.id + ' date "' + d + '".', 'claim ' + cur.id);
      else if (d > today) c.add('DATE_FUTURE', s, 'Claim ' + cur.id + ' service date ' + d + ' is after the file date.', 'claim ' + cur.id);
    }
  }
  closeClaim();
  return { claims: claims.length, members: new Set(claims.map(x => x.member)).size, charges: claims.reduce((a, b) => a + b.total, 0) };
}

function check834(P, c, today) {
  const S = P.segs; const members = []; let cur = null; let planGlobal = '';
  for (const s of S) {
    if (s.id === 'INS') { cur = { seg: s, id: '', start: '', end: '', plan: '' }; members.push(cur); }
    if (!cur) continue;
    if (s.id === 'REF' && el(s, 1) === '0F') cur.id = el(s, 2);
    if (s.id === 'REF' && el(s, 1) === '1L') cur.plan = el(s, 2);
    if (s.id === 'HD' && el(s, 4)) cur.plan = cur.plan || el(s, 4);
    if (s.id === 'NM1' && el(s, 1) === 'IL') { cur.name = el(s, 4) + ' ' + el(s, 3); if (!cur.id && el(s, 9)) cur.id = el(s, 9); }
    if (s.id === 'DMG') {
      if (!el(s, 2)) c.add('DOB_MISSING', s, 'Member ' + (cur.id || '(no id)') + ' has no date of birth.');
      else if (!validDate8(el(s, 2))) c.add('DATE_BAD', s, 'Birth date "' + el(s, 2) + '" for member ' + cur.id + '.');
      if (el(s, 3) && !'MFU'.includes(el(s, 3))) c.add('GENDER_BAD', s, 'Gender "' + el(s, 3) + '" for member ' + cur.id + '.');
    }
    if (s.id === 'DTP' && el(s, 1) === '348') { cur.start = el(s, 3); if (!validDate8(cur.start)) c.add('DATE_BAD', s, 'Coverage begin "' + cur.start + '" for member ' + cur.id + '.'); }
    if (s.id === 'DTP' && el(s, 1) === '349') { cur.end = el(s, 3); if (!validDate8(cur.end)) c.add('DATE_BAD', s, 'Coverage end "' + cur.end + '" for member ' + cur.id + '.'); }
  }
  const byId = new Map();
  members.forEach(m => {
    if (!m.id) c.add('MEMBER_MISSING', m.seg, 'An INS loop has no member ID (REF*0F).');
    if (!m.plan) c.add('PLAN_MISSING', m.seg, 'Member ' + (m.id || '(no id)') + ' has no plan identifier.');
    if (m.start && m.end && validDate8(m.start) && validDate8(m.end) && m.end < m.start) c.add('COV_ORDER', m.seg, 'Member ' + m.id + ' coverage ' + m.start + ' to ' + m.end + '.');
    if (!m.start) c.add('SEG_MISSING', m.seg, 'Member ' + (m.id || '(no id)') + ' has no coverage begin date (DTP*348).');
    if (m.id) { const key = m.id + '|' + m.plan; const list = byId.get(key) || []; list.push(m); byId.set(key, list); }
  });
  byId.forEach(list => {
    if (list.length < 2) return;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j]; const ae = a.end || '99991231', be = b.end || '99991231';
      if (a.start <= be && b.start <= ae) { c.add('MEMBER_DUP', b.seg, 'Member ' + b.id + ' has overlapping coverage records (' + a.start + '-' + (a.end || 'open') + ' and ' + b.start + '-' + (b.end || 'open') + ').'); return; }
    }
  });
  return { members: new Set(members.map(m => m.id).filter(Boolean)).size, records: members.length };
}

function finish(c, base) {
  const groups = {};
  c.issues.forEach(i => { (groups[i.code] = groups[i.code] || { code: i.code, sev: i.sev, title: i.title, fix: (base.format === 'delimited' && CATALOG[i.code].fixT) || CATALOG[i.code].fix, count: 0, examples: [] }); groups[i.code].count++; if (groups[i.code].examples.length < 3) groups[i.code].examples.push(i); });
  const rank = { blocker: 0, warning: 1, info: 2 };
  const list = Object.values(groups).sort((a, b) => rank[a.sev] - rank[b.sev] || b.count - a.count);
  const blockers = c.issues.filter(i => i.sev === 'blocker').length;
  return Object.assign(base, { issues: c.issues, groups: list, blockers, ready: blockers === 0, truncated: !!c.issues.truncated });
}
function analyze(text, opts) {
  const today = (opts && opts.today) || new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const t = String(text || '').replace(/^\uFEFF/, '');
  if (!t.trim()) return { error: 'The file is empty.' };
  if (/^PK\u0003\u0004/.test(t) || t.slice(0, 4) === 'PK\u0003\u0004') return { error: 'This is an Excel (.xlsx) file. Open it and save as CSV, then upload the CSV.' };
  if (t.startsWith('%PDF')) return { error: 'This is a PDF. Upload the data file the plan sends (X12, CSV, TSV or pipe-delimited).' };
  if (/\u0000/.test(t.slice(0, 2000))) return { error: 'This looks like a binary file, not text. Upload X12, CSV, TSV or pipe-delimited data.' };
  if (/^\s*ISA/.test(t)) return analyzeX12(t, today);
  const c = mkCollector();
  const r = delimited.check(t, c, today);
  if (r.error) return { error: r.error };
  const kind = r.claims ? 'claims' : 'enrollment';
  const base = { format: 'delimited', delim: r.delim, kind, label: kind + ' file (' + ({ ',': 'comma', '\t': 'tab', '|': 'pipe', ';': 'semicolon' }[r.delim]) + ' separated)', lines: r.lines.slice(0, 6000), segments: r.lines.filter(x => x.trim()).length, stats: r.stats };
  c.issues.forEach(i => { if (i.seg) i.segText = r.lines[i.seg - 1] || ''; });
  return finish(c, base);
}
function analyzeX12(text, today) {
  const P = parse(text);
  if (P.error) return { error: P.error };
  const type = P.segs.find(s => s.id === 'ST');
  const code = type ? el(type, 1) : '';
  const kind = code === '837' ? '837' : code === '834' ? '834' : null;
  const c = mkCollector();
  envelope(P, c);
  let stats = {};
  if (kind === '837') stats = check837(P, c, today);
  else if (kind === '834') stats = check834(P, c, today);
  else c.add('SEG_MISSING', null, 'Transaction set "' + code + '" is not 837 or 834, so only envelope checks ran.');
  c.issues.forEach(i => { if (i.seg) i.segText = (P.segs[i.seg - 1] || {}).text || ''; });
  return finish(c, { format: 'x12', delim: '*', kind, label: (kind || 'X12') + ' file', lines: P.segs.slice(0, 6000).map(x => x.text), segments: P.segs.length, stats });
}

function draftMessage(result, planName) {
  if (result.error) return result.error;
  if (!result.groups.length) return 'Hi ' + (planName || 'team') + ',\n\nThe ' + result.label + ' passed every check. Please send the full history and set up the recurring feed.\n\nThank you';
  const lines = result.groups.filter(g => g.sev !== 'info').map((g, i) => {
    const ex = g.examples[0];
    return (i + 1) + '. ' + g.title + ' (' + g.count + (g.count === 1 ? ' time' : ' times') + '). Example: ' + ex.detail + (ex.seg ? (result.format === 'delimited' ? ' [line ' : ' [segment ') + ex.seg + ']' : '') + '\n   Please ' + g.fix + '.';
  });
  return 'Hi ' + (planName || 'team') + ',\n\nWe ran an automated check on the ' + result.label + '. Before we can load it, could your data team address the following?\n\n' + lines.join('\n\n') + '\n\nOnce a corrected file is sent, we can re-run the same check the same day and confirm.\n\nThank you';
}
module.exports = { analyze, draftMessage, CATALOG };
