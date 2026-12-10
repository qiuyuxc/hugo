import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { onRequest } from '../../../functions/api/feedback.js';
import { onRequest as lookupRequest } from '../../../functions/api/feedback/lookup.js';

const origin = 'https://www.kukie.cn';
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const tickets = 'https://tickets.example.test';
const bindings = {
  FEEDBACK_TICKETS_URL: tickets,
  FEEDBACK_TICKETS_API_KEY: 'test-api-key-' + 'a'.repeat(32),
};
const feedback = { type: 'article', message: '文章中有一个错别字。', page: '/posts/axisnow-cdn/' };
const receipt = { number: 'FB-0123456789AB', status: 'received' };
const idempotencyKey = 'test-idempotency-key';

function submit(input, env = bindings, site = origin, requestOrigin = site) {
  const request = new Request(site + '/api/feedback', {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  });
  return onRequest({ request, env });
}

test('loads the current public Cap endpoint for both approved hosts', async () => {
  let endpoint = 'https://cap.example.test/first/';
  const fetch = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, `${tickets}/api/v1/captcha`);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.get('Authorization'), `Bearer ${bindings.FEEDBACK_TICKETS_API_KEY}`);
    return Response.json({ endpoint });
  });
  try {
    for (const site of [origin, pagesOrigin]) {
      const response = await onRequest({ request: new Request(site + '/api/feedback'), env: bindings });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await response.json(), { endpoint });
      endpoint = 'https://cap.example.test/updated/';
    }
    assert.equal((await submit(feedback, { ...bindings, FEEDBACK_TICKETS_API_KEY: '' })).status, 503);
    assert.equal((await submit(feedback, { ...bindings, FEEDBACK_TICKETS_URL: 'http://127.0.0.1:8090' })).status, 503);
    assert.equal((await submit(feedback, bindings, 'https://preview.pages.dev')).status, 403);
    assert.equal((await submit(feedback, bindings, pagesOrigin)).status, 403);
    assert.equal(fetch.mock.callCount(), 2);
  } finally {
    fetch.mock.restore();
  }
});

test('forwards Cap proofs to the ticket service and returns its receipt or validation error', async () => {
  const requests = [];
  const fetch = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, `${tickets}/api/v1/tickets`);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.get('Authorization'), `Bearer ${bindings.FEEDBACK_TICKETS_API_KEY}`);
    assert.equal(options.headers.get('Idempotency-Key'), idempotencyKey);
    const input = JSON.parse(options.body);
    requests.push(input);
    if (!input.capToken) return Response.json({ ok: false, code: 'captcha_required', error: '请先完成人机验证。' }, { status: 403 });
    return Response.json({ ok: true, receipt }, { status: 201 });
  });
  try {
    assert.equal((await submit({ ...feedback, capToken: 'x'.repeat(2049) })).status, 403);
    assert.equal(fetch.mock.callCount(), 0);
    const missing = await submit(feedback, bindings, pagesOrigin, origin);
    assert.equal(missing.status, 403);
    assert.equal((await missing.json()).code, 'captcha_required');
    const response = await submit({ ...feedback, capToken: 'cap-token' }, bindings, pagesOrigin, origin);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), { ok: true, receipt });
    assert.deepEqual(requests[1], { ...feedback, page: origin + feedback.page, contact: '', notifyByEmail: false, capToken: 'cap-token' });
  } finally {
    fetch.mock.restore();
  }
});

test('requires a Cap proof and forwards it with the feedback number', async () => {
  const available = { ok: true, ticket: { number: receipt.number, status: 'in_progress', timeline: [] } };
  const fetch = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, `${tickets}/api/v1/tickets/lookup`);
    assert.equal(options.headers.get('Authorization'), `Bearer ${bindings.FEEDBACK_TICKETS_API_KEY}`);
    const input = JSON.parse(options.body);
    assert.deepEqual(input, { number: receipt.number, capToken: input.capToken });
    if (input.capToken !== 'cap-token') return Response.json({ ok: false, code: 'captcha_invalid', error: '人机验证未通过，请重新验证。' }, { status: 403 });
    return Response.json(available);
  });
  const lookup = (input, requestOrigin = origin) => lookupRequest({
    request: new Request(`${pagesOrigin}/api/feedback/lookup`, {
      method: 'POST', headers: { Origin: requestOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }),
    env: bindings,
  });
  try {
    assert.equal((await lookup(receipt, 'https://other.example.test')).status, 403);
    assert.equal((await lookup({ number: 'invalid' })).status, 404);
    const missing = await lookup({ number: receipt.number });
    assert.equal(missing.status, 403);
    assert.equal((await missing.json()).code, 'captcha_required');
    const malformed = await lookup({ number: receipt.number, capToken: 'x'.repeat(2049) });
    assert.equal(malformed.status, 403);
    assert.equal((await malformed.json()).code, 'captcha_invalid');
    assert.equal(fetch.mock.callCount(), 0);
    const expired = await lookup({ number: receipt.number, capToken: 'expired-cap-token' });
    assert.equal(expired.status, 403);
    assert.equal((await expired.json()).code, 'captcha_invalid');
    const response = await lookup({ number: receipt.number.toLowerCase(), capToken: 'cap-token' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await response.json(), available);
  } finally {
    fetch.mock.restore();
  }
});
