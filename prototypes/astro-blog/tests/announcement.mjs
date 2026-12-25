import assert from 'node:assert/strict';

const origin = process.env.PREVIEW_ORIGIN || 'http://127.0.0.1:8085';
const browser = process.env.CDP_URL || 'http://127.0.0.1:9227';
const version = await (await fetch(`${browser}/json/version`)).json();
const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
let sequence = 0;
let sessionId;
let contextId;
let requestCount = 0;
let responseDelay = 0;
const pending = new Map();
const errors = [];
const checks = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const originalNotice = { enabled: true, badge: '站点公告', text: '公告正文。\n第二行。', link: 'https://www.kukie.cn/about/', updated: 'revision-1' };
let payload = originalNotice;
let status = 200;
let rawBody;
let lastModified = 'Mon, 16 Nov 2026 00:00:00 GMT';

function command(method, params = {}, scoped = true) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, sessionId: scoped ? sessionId : undefined }));
  });
}
socket.addEventListener('message', async event => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const handler = pending.get(message.id);
    if (!handler) return;
    clearTimeout(handler.timer);
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(JSON.stringify(message.error)));
    else handler.resolve(message.result);
  }
  if (message.sessionId !== sessionId) return;
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (message.method === 'Fetch.requestPaused') {
    requestCount++;
    await pause(responseDelay);
    await command('Fetch.fulfillRequest', {
      requestId: message.params.requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Last-Modified', value: lastModified },
      ],
      body: Buffer.from(rawBody ?? JSON.stringify(payload)).toString('base64'),
    }).catch(() => {});
  }
});
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(expression, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await pause(60);
  }
  throw new Error(`Timeout: ${label}`);
}
async function fresh() {
  const previous = await evaluate('window.__noticeDocument');
  const count = requestCount;
  await command('Page.navigate', { url: `${origin}/about/` });
  await until(`window.__noticeDocument !== ${JSON.stringify(previous)} && window.__noticeReady && window.__noticeRead`, 'Fresh page and remote notice loaded');
  assert.ok(requestCount > count, 'Every fresh visit checks the remote notice, even after suppression');
  await pause(120);
}
async function opened() {
  await until('document.querySelector("#announcement-dialog").open && document.querySelector("#announcement-dialog").dataset.state === "ready"', 'Notice ready');
}
async function manual() {
  const count = requestCount;
  await evaluate('document.querySelector("[data-open-announcement]").click()');
  await opened();
  assert.ok(requestCount > count, 'Manual viewing fetches the current remote notice');
}
async function dismiss(remember) {
  if (remember !== undefined) await evaluate(`document.querySelector('#announcement-remember').checked = ${remember}`);
  await evaluate('document.querySelector("[data-dismiss-announcement]").click()');
  await until('!document.querySelector("#announcement-dialog").open', 'Notice closed');
}
const stored = () => evaluate('localStorage.getItem("kukie-announcement-dismissed")');
const isOpen = () => evaluate('document.querySelector("#announcement-dialog").open');

try {
  contextId = (await command('Target.createBrowserContext', {}, false)).browserContextId;
  const targetId = (await command('Target.createTarget', { url: 'about:blank', browserContextId: contextId }, false)).targetId;
  sessionId = (await command('Target.attachToTarget', { targetId, flatten: true }, false)).sessionId;
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Network.enable');
  await command('Page.bringToFront');
  await command('Network.setBypassServiceWorker', { bypass: true });
  await command('Network.setBlockedURLs', { urls: ['*api-twikko.kukie.cn*'] });
  await command('Fetch.enable', { patterns: [{ urlPattern: '*notice.json*' }] });
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__noticeDocument = crypto.randomUUID();
    window.__noticeRead = false;
    document.addEventListener('astro:page-load', () => window.__noticeReady = true);
    const nativeFetch = window.fetch;
    window.fetch = async function(...args) {
      const response = await nativeFetch.apply(this, args);
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (url.includes('notice.json')) {
        const read = response.json.bind(response);
        response.json = async () => { try { return await read(); } finally { window.__noticeRead = true; } };
        if (!response.ok) window.__noticeRead = true;
      }
      return response;
    };
  ` });

  await fresh();
  await opened();
  assert.match(await evaluate('document.querySelector(".announcement-actions label").textContent'), /这则公告不再提醒/);
  await evaluate('document.querySelector("#announcement-remember").checked = true');
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until('!document.querySelector("#announcement-dialog").open', 'Escape closes the notice');
  assert.equal(await evaluate('document.documentElement.classList.contains("announcement-open")'), false);
  const remembered = await stored();
  assert.ok(remembered);
  checks.push('Escape saves the selected preference and unlocks scrolling');
  await fresh();
  assert.equal(await isOpen(), false);
  const future = Date.now() + 3 * 86400000;
  const clock = await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    const NativeDate = Date;
    window.Date = class extends NativeDate {
      constructor(...args) { if (args.length) super(...args); else super(${future}); }
      static now() { return ${future}; }
    };
  ` });
  await fresh();
  assert.equal(await isOpen(), false, 'A later day does not restore a dismissed notice');
  await command('Page.removeScriptToEvaluateOnNewDocument', clock);
  checks.push('Suppression survives reloads and advancing the date');

  payload = { updated: 'revision-2', link: originalNotice.link, text: '  公告正文。\r\n第二行。\n', badge: originalNotice.badge };
  lastModified = 'Thu, 19 Nov 2026 00:00:00 GMT';
  await fresh();
  assert.equal(await isOpen(), false, 'Metadata and equivalent whitespace do not create another notice');
  assert.equal(await stored(), remembered);
  await manual();
  assert.equal(await evaluate('document.querySelector("#announcement-remember").checked'), true);
  await dismiss();
  checks.push('Remote metadata changes stay quiet; manual viewing remains available');

  responseDelay = 900;
  const previousDocument = await evaluate('window.__noticeDocument');
  await command('Page.navigate', { url: `${origin}/about/` });
  await until(`window.__noticeDocument !== ${JSON.stringify(previousDocument)} && window.__noticeReady && !window.__noticeRead`, 'Automatic fetch still in flight');
  await evaluate('document.querySelector("[data-open-announcement]").click()');
  await opened();
  assert.equal(await evaluate('document.querySelector("#announcement-remember").checked'), true);
  await dismiss();
  responseDelay = 0;
  checks.push('Manual viewing during an automatic fetch is honored');

  for (const change of [{ text: '公告正文有更新。' }, { badge: '新的公告标题' }, { link: 'https://www.kukie.cn/archives/' }]) {
    payload = { ...originalNotice, ...change };
    await fresh();
    await opened();
    assert.equal(await evaluate('document.querySelector("#announcement-remember").checked'), false);
    await dismiss(false);
    assert.equal(await stored(), remembered, 'Closing a different notice preserves the earlier preference');
  }
  payload = originalNotice;
  await fresh();
  assert.equal(await isOpen(), false);
  checks.push('Changed title, text, or link appears without requiring a timestamp change');

  for (const unavailable of [{ payload: { enabled: false } }, { payload: null }, { payload: {}, status: 503 }, { rawBody: '{invalid' }]) {
    payload = unavailable.payload;
    status = unavailable.status ?? 200;
    rawBody = unavailable.rawBody;
    await manual();
    assert.equal(await evaluate('document.querySelector("#announcement-remember").disabled'), true);
    await dismiss();
    assert.equal(await stored(), remembered, 'Unavailable notices cannot erase the saved preference');
  }
  payload = originalNotice;
  status = 200;
  rawBody = undefined;
  await manual();
  await dismiss(false);
  assert.equal(await stored(), null, 'Unchecking while viewing the same notice restores reminders');
  await fresh();
  await opened();
  await dismiss(true);
  checks.push('Failures and disabled announcements preserve preferences; reminders can be restored');

  const blocked = await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Storage unavailable', 'SecurityError'); } });
  ` });
  await fresh();
  await opened();
  await dismiss(true);
  await command('Page.removeScriptToEvaluateOnNewDocument', blocked);
  assert.deepEqual(errors, []);
  checks.push('Unavailable browser storage does not break viewing or dismissal');
  console.log(JSON.stringify({ result: 'PASS', checks }, null, 2));
} finally {
  if (contextId) await command('Target.disposeBrowserContext', { browserContextId: contextId }, false).catch(() => {});
  socket.close();
}
