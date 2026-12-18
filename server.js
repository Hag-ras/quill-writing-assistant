// Zero-dependency server. Run: ANTHROPIC_API_KEY=sk-... node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const { check: ruleCheck } = require('./rules');

const PORT = process.env.PORT || 3000;
const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const CATS = ['correctness', 'clarity', 'engagement', 'delivery'];

const SYSTEM = `You are a meticulous writing assistant like Grammarly. Find issues in the user's text.
Return ONLY JSON: {"tone":"<1-2 words for the overall tone, e.g. friendly, formal, confident, tense>","issues":[{"context":"<exact substring of the text, 10-60 chars, containing the problem>","original":"<exact problem substring inside context>","replacement":"<fix, or null if only advice>","category":"correctness|clarity|engagement|delivery","title":"<2-4 words>","message":"<one short explanation>"}]}
Rules: copy context/original EXACTLY from the text. Correctness = grammar, spelling, punctuation. Clarity = wordiness, passive voice, confusing phrasing. Engagement = bland or repetitive word choice. Delivery = tone and politeness. Do not rewrite the author's voice. Only report real issues. Max 30 issues.`;

async function claudeCheck(text) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 4000, system: SYSTEM, messages: [{ role: 'user', content: text }] }),
  });
  if (!res.ok) throw new Error('Claude API ' + res.status + ': ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  const raw = data.content.map((b) => b.text || '').join('');
  const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  const issues = [];
  const used = new Set();
  for (const i of json.issues || []) {
    if (!i.original || !CATS.includes(i.category)) continue;
    // Locate: find context (not yet used), then original inside it.
    let from = 0, start = -1;
    while (true) {
      const c = text.indexOf(i.context || i.original, from);
      if (c < 0) break;
      const o = text.indexOf(i.original, c);
      if (o >= 0 && !used.has(o)) { start = o; break; }
      from = c + 1;
    }
    if (start < 0) continue;
    used.add(start);
    issues.push({
      start, end: start + i.original.length, original: i.original,
      replacement: typeof i.replacement === 'string' ? i.replacement : null,
      category: i.category, title: String(i.title || 'Suggestion'), message: String(i.message || ''),
    });
  }
  issues.sort((a, b) => a.start - b.start);
  const kept = [];
  let last = -1;
  for (const i of issues) if (i.start >= last) { kept.push(i); last = i.end; }
  return { issues: kept, tone: typeof json.tone === 'string' ? json.tone : null };
}

const MODES = {
  friendly: 'warmer and friendlier', formal: 'more formal and professional', concise: 'shorter and more concise',
  confident: 'more confident and direct', fix: 'with only grammar, spelling and punctuation corrected',
};
async function claudeRewrite(text, mode) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 4000,
      system: `Rewrite the user's text ${MODES[mode]}. Keep the meaning, language and formatting. Return ONLY the rewritten text, no quotes or commentary.`,
      messages: [{ role: 'user', content: text }],
    }),
  });
  if (!res.ok) throw new Error('Claude API ' + res.status);
  return (await res.json()).content.map((b) => b.text || '').join('').trim();
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/check') {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 200000) return res.writeHead(413).end();
    }
    let text;
    try { text = String(JSON.parse(body).text || ''); } catch { return res.writeHead(400).end(); }
    let engine = 'rules', issues, note, tone = null;
    if (KEY && text.trim().length > 0) {
      try { ({ issues, tone } = await claudeCheck(text)); engine = 'claude'; }
      catch (e) { note = e.message; }
    }
    if (!issues) issues = ruleCheck(text);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ engine, note, tone, issues }));
  }
  if (req.method === 'POST' && req.url === '/api/rewrite') {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 200000) return res.writeHead(413).end(); }
    let text, mode;
    try { ({ text, mode } = JSON.parse(body)); } catch { return res.writeHead(400).end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    if (!KEY) return res.end(JSON.stringify({ error: 'Rewrites need ANTHROPIC_API_KEY set on the server.' }));
    if (!MODES[mode] || !text) return res.end(JSON.stringify({ error: 'Bad request' }));
    try { return res.end(JSON.stringify({ text: await claudeRewrite(String(text), mode) })); }
    catch (e) { return res.end(JSON.stringify({ error: e.message })); }
  }
  const file = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const full = path.join(__dirname, 'public', path.normalize(file));
  if (!full.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(full)) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
}).listen(PORT, () => console.log(`Writing assistant on http://localhost:${PORT} (engine: ${KEY ? 'claude' : 'rules'})`));
