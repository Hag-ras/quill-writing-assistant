# Quill – Grammarly-style writing assistant

## 1. Start the server (checks + rewrites)
    ANTHROPIC_API_KEY=your_key node server.js     # key optional: without it you get offline rules only
Web editor: http://localhost:3000

## 2. Install the Chrome extension
1. Open chrome://extensions and enable Developer mode
2. Load unpacked -> select the `extension/` folder
3. Click into any text box. A floating badge appears; click it for suggestions, Fix all, tone and rewrites.

Grammar: uses the free LanguageTool API (text is sent to languagetool.org). Set LANGUAGETOOL=off to disable.
Notes: tone detection and rewrites (Friendlier / Formal / Concise / Confident) need the API key.
Google Docs (canvas-rendered) is not supported.
