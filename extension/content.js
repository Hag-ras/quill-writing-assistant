(() => {
  if (window.__quill) return;
  window.__quill = true;

  const COLORS = { correctness: '#e5484d', clarity: '#3b82f6', engagement: '#16a34a', delivery: '#8b5cf6' };
  const MODES = [['fix', 'Fix'], ['friendly', 'Friendlier'], ['formal', 'Formal'], ['concise', 'Concise'], ['confident', 'Confident']];

  // ---- Shadow-DOM overlay (isolated from page CSS) ----
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    *{box-sizing:border-box;font-family:system-ui,sans-serif}
    .mark{position:fixed;height:2px;pointer-events:none;border-radius:1px}
    #badge{position:fixed;width:26px;height:26px;border-radius:50%;background:#15a37f;color:#fff;font:700 12px/26px system-ui;text-align:center;cursor:pointer;pointer-events:auto;box-shadow:0 1px 5px rgba(0,0,0,.3);display:none;user-select:none}
    #badge.err{background:#e5484d}
    #panel{position:fixed;width:340px;max-height:430px;overflow-y:auto;background:#fff;color:#1f2937;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.2);pointer-events:auto;display:none;font-size:13px}
    .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #eee;position:sticky;top:0;background:#fff}
    .hd b{color:#15a37f}.tone{background:#eef2ff;color:#4338ca;border-radius:99px;padding:2px 9px;font-size:12px}
    .sp{flex:1}
    button{font:inherit;cursor:pointer;border-radius:7px;border:1px solid #d1d5db;background:#fff;padding:3px 9px}
    button.pri{background:#15a37f;color:#fff;border-color:#15a37f;font-weight:600}
    .modes{display:flex;gap:5px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid #eee}
    .card{margin:8px 12px;padding:9px 11px;border:1px solid #e5e7eb;border-left:4px solid;border-radius:8px}
    .card h4{margin:0 0 3px;font-size:11px;text-transform:uppercase;color:#6b7280;letter-spacing:.04em}
    .card p{margin:4px 0;color:#6b7280}.card .row{display:flex;gap:6px;margin-top:6px}
    del{color:#e5484d}ins{color:#15a37f;text-decoration:none;font-weight:600}
    .note{padding:14px 12px;color:#6b7280}.rw{white-space:pre-wrap;margin:6px 0}
  </style><div id="marks"></div><div id="badge"></div><div id="panel"></div>`;
  document.documentElement.appendChild(host);
  const $ = (s) => root.querySelector(s);
  const marksEl = $('#marks'), badge = $('#badge'), panel = $('#panel');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // ---- State ----
  let el = null, issues = [], tone = null, lastText = '', timer, reqN = 0, nextId = 1, panelOpen = false, rewrite = null, note = '';
  const dismissed = new Set();
  const key = (i) => i.title + '|' + i.original + '|' + i.replacement;
  const send = (path, body) => new Promise((res) => chrome.runtime.sendMessage({ path, body }, (r) => res(r || { error: 'No response' })));

  // ---- Field helpers ----
  const isValueField = (e) => e && (e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && ['text', 'search', 'email', 'url', ''].includes(e.type)));
  function editableRoot(e) {
    if (isValueField(e)) return e;
    if (e && e.isContentEditable) { while (e.parentElement && e.parentElement.isContentEditable) e = e.parentElement; return e; }
    return null;
  }
  const blockOf = (n) => { let p = n.parentElement; while (p && !/^(DIV|P|LI|H[1-6]|BLOCKQUOTE|PRE|TD)$/.test(p.tagName)) p = p.parentElement; return p; };

  // Returns {text, map}. map (contenteditable only) = [{node,start,len}] over concatenated text nodes.
  function getText() {
    if (isValueField(el)) return { text: el.value, map: null };
    const map = []; let text = '', prev = null;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode()); ) {
      const b = blockOf(n);
      if (prev && b !== prev) text += '\n';
      prev = b;
      map.push({ node: n, start: text.length, len: n.data.length });
      text += n.data;
    }
    return { text, map };
  }
  function toPoint(map, off) {
    for (const m of map) if (off >= m.start && off <= m.start + m.len) return [m.node, off - m.start];
    const l = map[map.length - 1]; return l ? [l.node, l.len] : null;
  }
  function makeRange(map, s, e) {
    const a = toPoint(map, s), b = toPoint(map, e); if (!a || !b) return null;
    const r = document.createRange(); r.setStart(...a); r.setEnd(...b); return r;
  }

  // Mirror a textarea/input so we can measure text rects at any offset.
  let mirror = null;
  const MIRROR_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'textIndent', 'textAlign',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'tabSize'];
  function rectsFor(s, e, ctx) {
    if (isValueField(el)) {
      if (!mirror) { mirror = document.createElement('div'); root.appendChild(mirror); }
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      mirror.style.cssText = 'all:initial;position:fixed;visibility:hidden;overflow:hidden;box-sizing:border-box;';
      MIRROR_PROPS.forEach((p) => (mirror.style[p] = cs[p]));
      const multi = el.tagName === 'TEXTAREA';
      Object.assign(mirror.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
        whiteSpace: multi ? 'pre-wrap' : 'pre', overflowWrap: multi ? 'break-word' : 'normal' });
      mirror.textContent = el.value;
      mirror.scrollTop = el.scrollTop; mirror.scrollLeft = el.scrollLeft;
      if (!mirror.firstChild) return [];
      const rg = document.createRange();
      rg.setStart(mirror.firstChild, Math.min(s, el.value.length)); rg.setEnd(mirror.firstChild, Math.min(e, el.value.length));
      return [...rg.getClientRects()];
    }
    const rg = makeRange(ctx.map, s, e);
    return rg ? [...rg.getClientRects()] : [];
  }

  // ---- Rendering ----
  const visible = () => issues.filter((i) => !dismissed.has(key(i)));
  function drawMarks() {
    marksEl.innerHTML = '';
    if (!el) return;
    const f = el.getBoundingClientRect(), ctx = getText();
    for (const i of visible()) {
      for (const r of rectsFor(i.start, i.end, ctx)) {
        if (r.width < 1 || r.bottom > f.bottom + 2 || r.top < f.top - 2 || r.right > f.right + 2 || r.left < f.left - 2) continue;
        const d = document.createElement('div');
        d.className = 'mark';
        d.style.cssText = `left:${r.left}px;top:${r.bottom - 2}px;width:${r.width}px;background:${COLORS[i.category]}`;
        marksEl.appendChild(d);
      }
    }
  }
  function placeBadge() {
    if (!el) { badge.style.display = 'none'; return; }
    const r = el.getBoundingClientRect(), n = visible().length;
    badge.style.display = r.bottom < 0 || r.top > innerHeight ? 'none' : 'block';
    badge.style.left = Math.max(0, r.right - 34) + 'px';
    badge.style.top = Math.min(innerHeight - 30, Math.max(0, r.bottom - 34)) + 'px';
    badge.className = n ? 'err' : '';
    badge.textContent = n ? n : '✓';
    if (panelOpen) {
      const left = Math.max(8, Math.min(innerWidth - 348, r.right - 340));
      const bt = parseFloat(badge.style.top);
      panel.style.left = left + 'px';
      if (bt > 440) { panel.style.top = ''; panel.style.bottom = innerHeight - bt + 6 + 'px'; }
      else { panel.style.bottom = ''; panel.style.top = bt + 32 + 'px'; }
    }
  }
  function renderPanel() {
    panel.style.display = panelOpen ? 'block' : 'none';
    if (!panelOpen) return;
    const vis = visible();
    let h = `<div class="hd"><b>✎ Quill</b>${tone ? `<span class="tone">Tone: ${esc(tone)}</span>` : ''}<span class="sp"></span>
      ${vis.some((i) => i.replacement !== null) ? '<button class="pri" data-a="fixall">Fix all</button>' : ''}</div>
      <div class="modes">${MODES.map(([m, l]) => `<button data-a="rw" data-m="${m}">${l}</button>`).join('')}</div>`;
    if (note) h += `<div class="note">${esc(note)}</div>`;
    if (rewrite) h += `<div class="card" style="border-left-color:#15a37f"><h4>Rewrite · ${esc(rewrite.label)}</h4><div class="rw">${esc(rewrite.text)}</div>
      <div class="row"><button class="pri" data-a="useRw">Replace</button><button data-a="dropRw">Dismiss</button></div></div>`;
    h += vis.length ? vis.map((i) => `<div class="card" data-id="${i.id}" style="border-left-color:${COLORS[i.category]}"><h4>${esc(i.title)}</h4>
      ${i.replacement !== null ? `<div><del>${esc(i.original.trim() || '␣')}</del> → <ins>${esc(i.replacement.trim() || (i.replacement ? '␣' : '(remove)'))}</ins></div>` : `<div><del>${esc(i.original.slice(0, 70))}</del></div>`}
      <p>${esc(i.message)}</p><div class="row">${i.replacement !== null ? '<button class="pri" data-a="accept">Accept</button>' : ''}<button data-a="dismiss">Dismiss</button></div></div>`).join('')
      : (note || rewrite ? '' : '<div class="note">✓ No issues found</div>');
    panel.innerHTML = h;
  }
  const refresh = () => { drawMarks(); placeBadge(); renderPanel(); placeBadge(); };

  // ---- Editing ----
  function select(s, e) {
    el.focus();
    if (isValueField(el)) { el.setSelectionRange(s, e); return true; }
    const r = makeRange(getText().map, s, e); if (!r) return false;
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); return true;
  }
  function replaceRange(s, e, text) {
    if (!select(s, e)) return;
    if (text) document.execCommand('insertText', false, text); else document.execCommand('delete');
  }
  function replaceAll(text) {
    if (isValueField(el)) { el.focus(); el.select(); } else { el.focus(); const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    document.execCommand('insertText', false, text);
  }

  // ---- Checking ----
  function onInput() {
    const o = lastText, n = getText().text;
    let p = 0; while (p < o.length && p < n.length && o[p] === n[p]) p++;
    let s = 0; while (s < o.length - p && s < n.length - p && o[o.length - 1 - s] === n[n.length - 1 - s]) s++;
    const d = n.length - o.length;
    issues = issues.filter((i) => i.end <= p || i.start >= o.length - s)
      .map((i) => (i.start >= o.length - s && d ? { ...i, start: i.start + d, end: i.end + d } : i));
    lastText = n; refresh();
    clearTimeout(timer); timer = setTimeout(runCheck, 700);
  }
  async function runCheck() {
    if (!el) return;
    const text = getText().text, n = ++reqN;
    if (!text.trim()) { issues = []; tone = null; lastText = text; refresh(); return; }
    const r = await send('/api/check', { text });
    if (n !== reqN || !el || getText().text !== text) return;
    if (r.error) { note = r.error; issues = []; } else { note = ''; issues = r.issues.map((i) => ({ ...i, id: nextId++ })); tone = r.tone; }
    lastText = text; refresh();
  }

  // ---- Attach / detach ----
  function attach(target) {
    if (el === target) return;
    detach();
    const r = target.getBoundingClientRect();
    if (r.width < 120 || r.height < 24) return;
    el = target; issues = []; tone = null; rewrite = null; note = ''; lastText = getText().text;
    el.addEventListener('input', onInput);
    el.addEventListener('scroll', refresh);
    el.addEventListener('click', onFieldClick);
    ro.observe(el);
    refresh(); if (lastText.trim()) runCheck();
  }
  function detach() {
    if (!el) return;
    el.removeEventListener('input', onInput); el.removeEventListener('scroll', refresh); el.removeEventListener('click', onFieldClick);
    ro.disconnect(); el = null; panelOpen = false; marksEl.innerHTML = ''; badge.style.display = 'none'; panel.style.display = 'none';
  }
  const ro = new ResizeObserver(refresh);
  function onFieldClick(ev) {
    const ctx = getText(), hit = visible().find((i) => rectsFor(i.start, i.end, ctx).some((r) => ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom));
    if (hit) { panelOpen = true; refresh(); root.querySelector(`.card[data-id="${hit.id}"]`)?.scrollIntoView({ block: 'nearest' }); }
  }
  document.addEventListener('focusin', (e) => { const t = editableRoot(e.target); if (t) attach(t); });
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!editableRoot(document.activeElement) && document.activeElement !== host) detach();
  }, 250));
  addEventListener('scroll', refresh, true);
  addEventListener('resize', refresh);

  // ---- Panel interactions (mousedown preventDefault keeps focus in the page field) ----
  root.addEventListener('mousedown', (e) => e.preventDefault());
  badge.addEventListener('click', () => { panelOpen = !panelOpen; refresh(); });
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || !el) return;
    const a = b.dataset.a, card = b.closest('.card'), issue = card && issues.find((i) => i.id == card.dataset.id);
    if (a === 'dismiss' && issue) { dismissed.add(key(issue)); refresh(); }
    else if (a === 'accept' && issue) { replaceRange(issue.start, issue.end, issue.replacement); clearTimeout(timer); runCheck(); }
    else if (a === 'fixall') {
      for (const i of visible().filter((x) => x.replacement !== null).sort((x, y) => y.start - x.start)) replaceRange(i.start, i.end, i.replacement);
      clearTimeout(timer); runCheck();
    } else if (a === 'rw') {
      note = ''; rewrite = { label: b.textContent, text: 'Rewriting…', pending: true }; renderPanel();
      const sel = isValueField(el) ? el.value.slice(el.selectionStart, el.selectionEnd) : getSelection().toString();
      const src = sel.trim() ? sel : getText().text;
      const r = await send('/api/rewrite', { text: src, mode: b.dataset.m });
      if (r.error) { rewrite = null; note = r.error; } else rewrite = { label: b.textContent, text: r.text, whole: !sel.trim() };
      renderPanel(); placeBadge();
    } else if (a === 'useRw' && rewrite && !rewrite.pending) {
      if (rewrite.whole) replaceAll(rewrite.text); else document.execCommand('insertText', false, rewrite.text);
      rewrite = null; clearTimeout(timer); runCheck(); renderPanel();
    } else if (a === 'dropRw') { rewrite = null; renderPanel(); }
  });
})();
