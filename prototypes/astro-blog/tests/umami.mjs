import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractMemoIdFromMetric,
  formatStatCount,
  getMemoStatsMap,
  getPathStatsMap,
  mergeExpandedMemoMetrics,
  mergeExpandedPathMetrics,
  normalizeStatsPath,
  resetUmamiCacheForTests,
  umamiConfig,
} from '../src/lib/umami.ts';

test('normalizeStatsPath canonicalizes trailing slashes, query strings, and percent-encoding', () => {
  assert.equal(normalizeStatsPath('/'), '/');
  assert.equal(normalizeStatsPath('/posts/aliyun-esa'), '/posts/aliyun-esa/');
  assert.equal(normalizeStatsPath('/posts/aliyun-esa/?ref=home#top'), '/posts/aliyun-esa/');
  assert.equal(normalizeStatsPath('https://www.kukie.cn/posts/cf-tunnel'), '/posts/cf-tunnel/');
  assert.equal(normalizeStatsPath('/posts/%E6%B5%8B%E8%AF%95'), '/posts/测试/');
});

test('extractMemoIdFromMetric reads id from query strings and full paths', () => {
  assert.equal(extractMemoIdFromMetric('id=abc123'), 'abc123');
  assert.equal(extractMemoIdFromMetric('?id=abc123&foo=1'), 'abc123');
  assert.equal(extractMemoIdFromMetric('/memos/?id=xyz789'), 'xyz789');
  assert.equal(extractMemoIdFromMetric('/memos/'), null);
  assert.equal(extractMemoIdFromMetric('foo=bar'), null);
});

test('mergeExpandedPathMetrics sums equivalent paths with and without trailing slashes', () => {
  const map = mergeExpandedPathMetrics([
    { name: '/posts/demo', pageviews: 10, visitors: 6 },
    { name: '/posts/demo/', pageviews: 25, visitors: 14 },
    { name: '/', pageviews: 5, visitors: 3 },
  ]);
  assert.deepEqual(map.get('/posts/demo/'), { pageviews: 35, visitors: 20 });
  assert.deepEqual(map.get('/'), { pageviews: 5, visitors: 3 });
});

test('mergeExpandedMemoMetrics groups query rows by memo id', () => {
  const map = mergeExpandedMemoMetrics([
    { name: 'id=memo1', pageviews: 12, visitors: 8 },
    { name: 'id=memo1&from=home', pageviews: 3, visitors: 2 },
    { name: 'other=1', pageviews: 9, visitors: 9 },
  ]);
  assert.deepEqual(map.get('memo1'), { pageviews: 15, visitors: 10 });
  assert.equal(map.size, 1);
});

test('formatStatCount formats integers safely', () => {
  assert.equal(formatStatCount(0), '0');
  assert.equal(formatStatCount(1280), '1,280');
  assert.equal(formatStatCount(-5), '0');
});

test('getPathStatsMap and getMemoStatsMap authenticate with Umami v3.5.1 share headers', async t => {
  resetUmamiCacheForTests();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const href = String(url);
    calls.push({ href, headers: options.headers ?? {}, credentials: options.credentials });
    if (href.endsWith(`/api/share/${umamiConfig.shareId}`)) {
      return Response.json({ websiteId: umamiConfig.websiteId, token: 'share-jwt-token' });
    }
    if (href.includes('type=path')) {
      assert.equal(options.headers['x-umami-share-token'], 'share-jwt-token');
      assert.equal(options.headers['x-umami-share-context'], '1');
      return Response.json([{ name: '/posts/aliyun-esa/', pageviews: 42, visitors: 19 }]);
    }
    if (href.includes('type=query')) {
      assert.equal(options.headers['x-umami-share-token'], 'share-jwt-token');
      assert.equal(options.headers['x-umami-share-context'], '1');
      assert.ok(href.includes('path=%2Fmemos%2F'));
      return Response.json([{ name: 'id=m1', pageviews: 17, visitors: 9 }]);
    }
    return new Response('not found', { status: 404 });
  });

  const paths = await getPathStatsMap();
  assert.deepEqual(paths?.get('/posts/aliyun-esa/'), { pageviews: 42, visitors: 19 });

  const memos = await getMemoStatsMap();
  assert.deepEqual(memos?.get('m1'), { pageviews: 17, visitors: 9 });

  // Share token should be reused across both metric calls (3 total fetches).
  assert.equal(calls.length, 3);
  for (const call of calls) assert.equal(call.credentials, 'omit');
  resetUmamiCacheForTests();
});
