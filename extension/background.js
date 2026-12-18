// Content scripts can't call http://localhost from https pages; the service worker can.
const API = 'https://quill-writing-assistant.onrender.com';
chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  fetch(API + msg.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(msg.body),
  })
    .then((r) => r.json())
    .then(send)
    .catch(() => send({ error: 'Cannot reach the Quill server. The hosted server may be waking up. Try again in 30s.' }));
  return true;
});
