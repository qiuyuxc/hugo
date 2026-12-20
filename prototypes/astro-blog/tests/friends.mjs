import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mock, test } from 'node:test';
import { base64EncodeUtf8 } from '../../../functions/_lib/friend-github.js';
import { onRequest } from '../../../functions/api/friend-apply.js';
import { inspectAllFriends } from '../../../scripts/check-dead-links.mjs';
import { runPrCheck } from '../../../scripts/check-pr-friends.mjs';
import { buildDeadLinkCard, sendFeishuRelay, signFeishuRelay } from '../../../scripts/lib/feishu-relay.mjs';

const origin = 'https://www.kukie.cn';
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const baseEnv = {
  FEEDBACK_TICKETS_URL: 'https://tickets.example.test',
  FEEDBACK_TICKETS_API_KEY: 'test-feedback-key-' + 'a'.repeat(32),
  FRIEND_APPLY_GITHUB_TOKEN: 'github_pat_test_token_1234567890',
  CAP_VERIFY_MODE: 'feedback-desk',
};

const validSubmission = {
  name: '测试友链站点',
  url: 'https://friend.example.com/',
  avatar: 'https://friend.example.com/avatar.png',
  description: '记录随笔与技术笔记',
  backlinkPage: 'https://friend.example.com/links/',
  note: '已添加 kukie.cn 友链',
  capToken: 'valid-cap-token',
};

function postApply(body, env = baseEnv, site = origin, requestOrigin = site) {
  return onRequest({
    request: new Request(`${site}/api/friend-apply`, {
      method: 'POST',
      headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env,
  });
}

test('GET /api/friend-apply reads public Cap config for both www.kukie.cn and ESA Pages origin', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://tickets.example.test/api/v1/captcha');
    assert.equal(options.headers.get('Authorization'), `Bearer ${baseEnv.FEEDBACK_TICKETS_API_KEY}`);
    return Response.json({ endpoint: 'https://cap.example.test/site/', widgetURL: 'https://cap.example.test/assets/widget.js' });
  });
  try {
    for (const site of [origin, pagesOrigin]) {
      const res = await onRequest({ request: new Request(`${site}/api/friend-apply`), env: baseEnv });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
      assert.deepEqual(await res.json(), {
        ok: true,
        endpoint: 'https://cap.example.test/site/',
        widgetURL: 'https://cap.example.test/assets/widget.js',
        mode: 'feedback-desk',
      });
    }
    assert.equal((await postApply(validSubmission, baseEnv, 'https://preview.pages.dev')).status, 403);
    assert.equal((await postApply(validSubmission, baseEnv, pagesOrigin, pagesOrigin)).status, 403);
  } finally {
    fetchMock.mock.restore();
  }
});

test('POST /api/friend-apply accepts public http URLs and rejects SSRF private URLs or missing backlinkPage', async () => {
  assert.equal((await postApply({ ...validSubmission, url: 'http://127.0.0.1/admin' })).status, 400);
  assert.equal((await postApply({ ...validSubmission, avatar: 'https://192.168.1.10/a.png' })).status, 400);
  const missingBacklink = await postApply({ ...validSubmission, backlinkPage: '' });
  assert.equal(missingBacklink.status, 400);
  assert.equal((await missingBacklink.json()).field, 'backlinkPage');

  // Public HTTP URL passes schema validation (reaches captcha check, returns 403 when token missing)
  const httpSite = await postApply({ ...validSubmission, url: 'http://friend.example.com/', avatar: 'http://friend.example.com/a.png', backlinkPage: 'http://friend.example.com/links/', capToken: '' });
  assert.equal(httpSite.status, 403);
  assert.equal((await httpSite.json()).code, 'captcha_required');

  const honeypot = await postApply({ ...validSubmission, website: 'http://spam.example' });
  assert.equal(honeypot.status, 200);
  assert.equal((await honeypot.json()).ignored, true);
});

test('POST /api/friend-apply verifies Cap and creates branch, commit, and PR against qiuyuxc/hugo master', async () => {
  const existingFriends = [
    {
      name: 'xf_blog',
      url: 'https://xfchannel.top/',
      avatar: 'https://xfchannel.top/avatar.jpg',
      description: '已有友链',
    },
  ];

  const fetchMock = mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const href = typeof url === 'string' ? url : url.href;
    const method = options.method || 'GET';

    if (href === 'https://tickets.example.test/api/v1/captcha/verify') {
      return Response.json({ ok: true });
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/git/ref/heads/master') {
      return Response.json({ object: { sha: 'base-sha-123' } });
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/contents/data/friends.json?ref=master') {
      return Response.json({
        sha: 'file-sha-456',
        content: base64EncodeUtf8(JSON.stringify(existingFriends, null, 2)),
      });
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/pulls?state=open&per_page=100') {
      return Response.json([]);
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/git/refs' && method === 'POST') {
      return Response.json({ ref: JSON.parse(options.body).ref }, { status: 201 });
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/contents/data/friends.json' && method === 'PUT') {
      return Response.json({ commit: { sha: 'commit-sha-789' } }, { status: 200 });
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/pulls' && method === 'POST') {
      const payload = JSON.parse(options.body);
      assert.equal(payload.base, 'master');
      assert.ok(payload.body.includes('<!-- friend-url: friend.example.com/ -->'));
      assert.ok(payload.body.includes('<!-- backlink-page: https://friend.example.com/links/ -->'));
      return Response.json(
        {
          number: 99,
          html_url: 'https://github.com/qiuyuxc/hugo/pull/99',
          title: payload.title,
        },
        { status: 201 },
      );
    }
    if (href === 'https://api.github.com/repos/qiuyuxc/hugo/issues/99/labels' && method === 'POST') {
      return Response.json([{ name: 'friend-link' }], { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${method} ${href}`);
  });

  try {
    const res = await postApply(validSubmission, baseEnv, pagesOrigin, origin);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.pr.number, 99);
    assert.equal(body.pr.url, 'https://github.com/qiuyuxc/hugo/pull/99');
  } finally {
    fetchMock.mock.restore();
  }
});

test('PR check passes required site/avatar checks while treating missing backlink as non-blocking hint', async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const baseList = [
    { name: 'xf_blog', url: 'https://xfchannel.top/', avatar: 'https://xfchannel.top/a.png', description: '已有' },
  ];
  const headList = [
    ...baseList,
    { name: '新友链', url: 'https://new.example.com/', avatar: 'https://new.example.com/a.png', description: '简介' },
  ];

  const result = await runPrCheck({
    baseList,
    headList,
    skipDnsCheck: true,
    fetchImpl: async (url, options = {}) => {
      if (url === 'https://new.example.com/') return new Response('<html><body>Hello</body></html>', { status: 200 });
      return new Response(options.method === 'HEAD' ? null : pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
    },
  });

  assert.equal(result.passed, true);
  assert.equal(result.results[0].backlink.found, false);
  assert.ok(result.markdown.includes('必检项全部通过'));
});

test('dead-link monitor inspects friends and signs Feishu Relay interactive cards', async () => {
  const secret = 'relay-key-123';
  const ts = 1766210000;
  const { timestamp, sign } = signFeishuRelay(secret, ts);
  assert.equal(sign, crypto.createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64'));

  const { issues } = await inspectAllFriends(
    [
      { name: '正常', url: 'https://ok.example.com/', avatar: 'https://ok.example.com/a.png', description: 'ok' },
      { name: '异常', url: 'https://down.example.com/', avatar: 'https://down.example.com/a.png', description: 'down' },
    ],
    {
      skipDnsCheck: true,
      fetchImpl: async url => {
        if (url === 'https://ok.example.com/') return new Response('<html>ok</html>', { status: 200 });
        if (url === 'https://ok.example.com/a.png') return new Response(null, { status: 200, headers: { 'Content-Type': 'image/png' } });
        return new Response('err', { status: 502 });
      },
    },
  );
  assert.equal(issues.length, 1);
  assert.equal(issues[0].name, '异常');

  const card = buildDeadLinkCard({
    repoName: 'qiuyuxc/hugo',
    total: 2,
    issues,
    runUrl: 'https://github.com/qiuyuxc/hugo/actions/runs/1',
    checkedAt: '2026-12-20 15:00:00',
  });
  let sentPayload;
  const sent = await sendFeishuRelay({
    url: 'https://relay.example.com/hook/demo',
    secret,
    payload: card,
    nowSeconds: ts,
    fetchImpl: async (_url, options) => {
      sentPayload = JSON.parse(options.body);
      return Response.json({ code: 0, msg: 'ok' });
    },
  });
  assert.equal(sent.ok, true);
  assert.equal(sentPayload.msg_type, 'interactive');
  assert.equal(sentPayload.timestamp, '1766210000');
  assert.equal(sentPayload.sign, sign);
});
