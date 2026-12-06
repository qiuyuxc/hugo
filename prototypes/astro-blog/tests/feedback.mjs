import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { onRequest } from '../../../functions/api/feedback.js';

const origin = 'https://www.kukie.cn';
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const relay = 'https://relay.example.test/hook/' + 'a'.repeat(32);
const bindings = {
  TURNSTILE_SITE_KEY: 'test-public-key',
  TURNSTILE_SECRET: 'test-secret',
  FEEDBACK_RELAY_URL: relay,
};
const feedback = { type: 'article', message: '文章中有一个错别字。', page: '/posts/axisnow-cdn/' };

function submit(input, env = bindings, site = origin, requestOrigin = site) {
  const request = new Request(site + '/api/feedback', {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.10' },
    body: JSON.stringify(input),
  });
  return onRequest({ request, env });
}

test('rejects missing configuration, unapproved hosts, and missing tokens before calling upstream', async () => {
  const fetch = mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected upstream request'); });
  try {
    for (const site of [origin, pagesOrigin]) {
      const response = await onRequest({ request: new Request(site + '/api/feedback'), env: bindings });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { sitekey: bindings.TURNSTILE_SITE_KEY });
    }
    assert.equal((await submit(feedback, { ...bindings, TURNSTILE_SECRET: '' })).status, 503);
    assert.equal((await submit(feedback, bindings, 'https://preview.pages.dev')).status, 403);
    assert.equal((await submit({ ...feedback, 'cf-turnstile-response': 'test-token' }, bindings, pagesOrigin)).status, 403);
    assert.equal((await submit(feedback)).status, 403);
    assert.equal((await submit({ ...feedback, 'cf-turnstile-response': 'x'.repeat(2049) })).status, 403);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    fetch.mock.restore();
  }
});

test('requires Siteverify success, the feedback action, and the request hostname before delivery', async () => {
  const verified = { success: true, action: 'blog_feedback', hostname: 'www.kukie.cn' };
  const usedTokens = new Set();
  const messages = [];
  const fetch = mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.href === relay) {
      messages.push(JSON.parse(options.body));
      return Response.json({ code: 0 });
    }
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(options.body.get('secret'), bindings.TURNSTILE_SECRET);
    assert.equal(options.body.get('remoteip'), '192.0.2.10');
    const token = options.body.get('response');
    if (token === 'unavailable') return new Response('', { status: 503 });
    if (token === 'bad-json') return new Response('broken JSON');
    if (token === 'wrong-host') return Response.json({ ...verified, hostname: 'other.example.test' });
    if (token === 'wrong-action') return Response.json({ ...verified, action: 'login' });
    if (token === 'invalid' || usedTokens.has(token)) return Response.json({ success: false });
    usedTokens.add(token);
    return Response.json(verified);
  });
  try {
    const send = token => submit({ ...feedback, 'cf-turnstile-response': token }, bindings, pagesOrigin, origin);
    for (const token of ['invalid', 'wrong-host', 'wrong-action']) assert.equal((await send(token)).status, 403);
    for (const token of ['unavailable', 'bad-json']) assert.equal((await send(token)).status, 503);
    assert.equal(messages.length, 0);
    assert.deepEqual(await (await send('verified-token')).json(), { ok: true });
    assert.equal((await send('verified-token')).status, 403);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].content.post.zh_cn.content[1][0].text, feedback.message);
    assert.ok(!JSON.stringify(messages[0]).includes('verified-token'));
  } finally {
    fetch.mock.restore();
  }
});
