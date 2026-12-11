'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { analyze, draftMessage } = require('./lib/checks');
const PORT = process.env.PORT || 3000;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.x12': 'text/plain', '.csv': 'text/plain', '.psv': 'text/plain' };

// Optional agent step: if ANTHROPIC_API_KEY is set, ask Claude to rewrite the fix list for a non-technical reader.
// The deterministic draft is always returned too, so the tool works with no key.
async function polish(draft, result) {
  const key = process.env.ANTHROPIC_API_KEY; if (!key) return null;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.EDI_MODEL || 'claude-sonnet-5-5', max_tokens: 900, messages: [{ role: 'user', content: 'Rewrite this note to a health plan data team so it is short, polite and unambiguous. Keep every item and every segment number. Do not invent facts.\n\n' + draft }] }),
    });
    const j = await r.json(); return j.content && j.content[0] && j.content[0].text || null;
  } catch (e) { return null; }
}

function body(req) { return new Promise((ok, no) => { let b = ''; req.on('data', d => { b += d; if (b.length > 25e6) { no(new Error('too large')); req.destroy(); } }); req.on('end', () => ok(b)); }); }
http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/api/analyze') {
      const j = JSON.parse(await body(req) || '{}');
      const result = analyze(j.text || '', {});
      const draft = draftMessage(result, j.planName);
      const polished = result.error ? null : await polish(draft, result);
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ result, draft, polished, agent: !!process.env.ANTHROPIC_API_KEY }));
    }
    const u = req.url.split('?')[0];
    const file = path.join(__dirname, u === '/' ? 'public/index.html' : u.startsWith('/samples/') ? u : 'public' + u);
    if (!file.startsWith(__dirname) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e.message || e) })); }
}).listen(PORT, () => console.log('Intake checker on http://localhost:' + PORT));
