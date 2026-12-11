'use strict';
// Builds SYNTHETIC X12 files. Names, IDs and NPIs are made up. Used for tests and demos only.
const fs = require('fs'), path = require('path');
function npi(base9) { const s = '80840' + base9; let sum = 0, alt = true; for (let i = s.length - 1; i >= 0; i--) { let d = +s[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return base9 + ((10 - (sum % 10)) % 10); }
const pad = (s, n) => String(s).padEnd(n, ' ');
function isa(ctl, type) { return 'ISA*00*' + pad('', 10) + '*00*' + pad('', 10) + '*ZZ*' + pad('SENDERPLAN', 15) + '*ZZ*' + pad('SIFTSAMPLE', 15) + '*261110*0930*^*00501*' + String(ctl).padStart(9, '0') + '*0*T*:~'; }
function wrap(body, type, ctl, opts) {
  opts = opts || {};
  const st = (type === '837' ? 'ST*837*0001*005010X222A1~' : 'ST*834*0001*005010X220A1~');
  const all = [st, ...body];
  const se = 'SE*' + (all.length + 1 - (opts.badSE ? 0 : 0) + (opts.badSE ? 3 : 0)) + '*0001~';
  const gsType = type === '837' ? 'HC' : 'BE';
  return [isa(ctl), 'GS*' + gsType + '*SENDERPLAN*SIFTSAMPLE*20261110*0930*' + ctl + '*X*005010X222A1~', ...all, se, 'GE*1*' + ctl + '~', 'IEA*1*' + String(ctl).padStart(9, '0') + '~'].join('\n') + '\n';
}
const names = [['AVERY','LIN'],['JORDAN','PATEL'],['MORGAN','REYES'],['CASEY','NOLAN'],['RILEY','OKAFOR'],['TAYLOR','BROOKS'],['DREW','ALVAREZ'],['SKYLER','MURPHY'],['QUINN','HAYES'],['PARKER','SOTO']];
function gen837(flawed) {
  const b = ['BHT*0019*00*0123*20261110*0930*CH~', 'NM1*41*2*SAMPLE CLINIC GROUP*****46*TGJ23~', 'NM1*40*2*SAMPLE HEALTH PLAN*****46*SHP01~', 'HL*1**20*1~', 'NM1*85*2*SAMPLE CLINIC GROUP*****XX*' + (flawed ? '1234567890' : npi('123456789')) + '~'];
  const dx = ['E119', 'I10', 'J45909', 'N183', 'M545', 'F329', 'I4891', 'E785', 'Z0000', 'K219'];
  let hl = 1;
  names.forEach((n, i) => {
    hl++; b.push('HL*' + hl + '*1*22*0~', 'SBR*P*18*******CI~', 'NM1*IL*1*' + n[1] + '*' + n[0] + '****MI*' + (flawed && i === 3 ? '' : 'M10000' + (100 + i)) + '~', 'DMG*D8*' + (flawed && i === 5 ? '' : (1950 + i * 4) + '0' + (1 + i % 9) + '15') + '*' + (flawed && i === 6 ? 'X' : (i % 2 ? 'F' : 'M')) + '~');
    const id = 'CLM' + (1000 + (flawed && i === 8 ? 7 : i));
    const lines = [120 + i * 5, 45]; const total = lines.reduce((a, c) => a + c, 0);
    b.push('CLM*' + id + '*' + (flawed && i === 2 ? total + 10 : total).toFixed(2) + '***11:B:1*Y*A*Y*Y~');
    const code = flawed && i === 1 ? '250.00' : (flawed && i === 4 ? 'XYZ12' : dx[i]);
    b.push('HI*ABK:' + code + '~');
    b.push('DTP*472*D8*' + (flawed && i === 7 ? '20291301' : '20261' + String(1 + (i % 9)).padStart(1, '0') + '05').replace(/^(2026)1(\d)05$/, '2026100$2') + '~');
    b.push('LX*1~', 'SV1*HC:' + (flawed && i === 9 ? '9921' : '99213') + '*' + lines[0].toFixed(2) + '*UN*1***1~', 'LX*2~', 'SV1*HC:' + (flawed && i === 0 ? '93000' : '93000') + '*' + (flawed && i === 5 ? '-' : '') + lines[1].toFixed(2) + '*UN*1***1~');
  });
  return wrap(b, '837', 101, { badSE: flawed });
}
function gen834(flawed) {
  const b = ['BGN*00*12345*20261110*0930****2~', 'N1*P5*SAMPLE EMPLOYER*FI*123456789~', 'N1*IN*SAMPLE HEALTH PLAN*FI*987654321~'];
  names.forEach((n, i) => {
    const id = 'M20000' + (100 + (flawed && i === 8 ? 1 : i));
    b.push('INS*Y*18*030*XN*A*E**FT~', 'REF*0F*' + (flawed && i === 3 ? '' : id) + '~', 'NM1*IL*1*' + n[1] + '*' + n[0] + '****34*' + id + '~', 'DMG*D8*' + (flawed && i === 4 ? '' : (1960 + i * 3) + '0615') + '*' + (i % 2 ? 'F' : 'M') + '~');
    b.push('HD*030**HLT*' + (flawed && i === 6 ? '' : 'GOLD' + (1 + (flawed && i === 8 ? 1 : i % 2))) + '~', 'DTP*348*D8*20260101~');
    if (flawed && i === 2) b.push('DTP*349*D8*20251231~'); else if (i === 7) b.push('DTP*349*D8*20261231~');
  });
  return wrap(b, '834', 202, { badSE: flawed });
}
const out = path.join(__dirname);
fs.writeFileSync(path.join(out, 'sample-837-clean.x12'), gen837(false));
fs.writeFileSync(path.join(out, 'sample-837-flawed.x12'), gen837(true));
fs.writeFileSync(path.join(out, 'sample-834-clean.x12'), gen834(false));
fs.writeFileSync(path.join(out, 'sample-834-flawed.x12'), gen834(true));
console.log('wrote 4 synthetic samples');
