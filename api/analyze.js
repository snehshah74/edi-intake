'use strict';
// Vercel serverless function. Same logic as server.js.
const { analyze, draftMessage } = require('../lib/checks');

async function polish(draft) {
  const key = process.env.ANTHROPIC_API_KEY; if (!key) return null;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.EDI_MODEL || 'claude-sonnet-5-5', max_tokens: 900, messages: [{ role: 'user', content: 'Rewrite this note to a health plan data team so it is short, polite and unambiguous. Keep every item and every segment number. Do not invent facts.\n\n' + draft }] }),
    });
    const j = await r.json(); return (j.content && j.content[0] && j.content[0].text) || null;
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const j = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const result = analyze(j.text || '', {});
  const draft = draftMessage(result, j.planName);
  const polished = result.error ? null : await polish(draft);
  res.status(200).json({ result, draft, polished, agent: !!process.env.ANTHROPIC_API_KEY });
};
