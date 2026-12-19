import assert from 'node:assert/strict';
import { test } from 'node:test';
import { additionalAttachments, countPublicMemos, getMemoAuthor, listPublicMemos, memoExcerpt, memoReferences } from '../src/lib/memos.ts';

const memo = { name: 'memos/first', creator: 'users/kukie', visibility: 'PUBLIC', state: 'NORMAL' };
const signal = new AbortController().signal;

test('the feed excerpt limits visible characters and lines without splitting emoji', () => {
  assert.deepEqual(memoExcerpt('短动态\n\n第二行'), { text: '短动态\n第二行', truncated: false });
  assert.deepEqual(memoExcerpt('一\n二\n三\n四\n五'), { text: '一\n二\n三\n四…', truncated: true });
  const first = '字'.repeat(199) + '👩🏽‍💻';
  assert.deepEqual(memoExcerpt(first + '末尾'), { text: first + '…', truncated: true });
});

test('memo references keep forward targets once and ignore self, reverse, and non-reference relations', () => {
  const source = {
    ...memo,
    name: 'memos/source',
    relations: [
      { memo: { name: 'memos/source' }, relatedMemo: { name: 'memos/target', snippet: ' 目标动态 ' }, type: 'REFERENCE' },
      { memo: { name: 'memos/other' }, relatedMemo: { name: 'memos/backlink' }, type: 'REFERENCE' },
      { memo: { name: 'memos/source' }, relatedMemo: { name: 'memos/target' }, type: 'REFERENCE' },
      { memo: { name: 'memos/source' }, relatedMemo: { name: 'memos/source' }, type: 'REFERENCE' },
      { memo: { name: 'memos/source' }, relatedMemo: { name: 'memos/mention' }, type: 'COMMENT' },
    ],
  };
  assert.deepEqual(memoReferences(source), [{ id: 'target', snippet: '目标动态' }]);
});

test('the anonymous feed requests public top-level memos and preserves the pagination token', async t => {
  const token = 'page+/=';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin + url.pathname, 'https://memo.kukie.cn/api/memos');
    assert.equal(options.credentials, 'omit');
    assert.equal(url.searchParams.get('state'), 'NORMAL');
    assert.equal(url.searchParams.get('filter'), 'creator == "users/kukie" && visibility == "PUBLIC" && parent == null');
    assert.equal(url.searchParams.get('pageToken'), token);
    return Response.json({ memos: [memo,
      { ...memo, creator: 'users/guest' }, { ...memo, parent: 'memos/parent' },
      { ...memo, state: 'ARCHIVED' }, { ...memo, visibility: 'PRIVATE' },
      { ...memo, visibility: 'PROTECTED' }, { ...memo, visibility: 'SPACE' },
    ], nextPageToken: 'next' });
  });
  assert.deepEqual(await listPublicMemos(null, token, signal), { memos: [memo], nextPageToken: 'next' });
});

test('the public memo count follows pagination and counts each visible memo once', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const token = url.searchParams.get('pageToken');
    requests.push(token);
    if (token === null) return Response.json({ memos: [memo], nextPageToken: 'next' });
    return Response.json({ memos: [memo, { ...memo, name: 'memos/second' },
      { ...memo, name: 'memos/archived', state: 'ARCHIVED' },
      { ...memo, name: 'memos/reply', parent: memo.name },
    ] });
  });
  assert.equal(await countPublicMemos(signal), 2);
  assert.deepEqual(requests, [null, 'next']);
});

test('a discussion link selects only its own public memo, including after the memo is hidden', async t => {
  let visibility = 'PUBLIC';
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url.searchParams.get('filter'), / && name in \["memos\/first"\]$/);
    return Response.json({ memos: [{ ...memo, name: 'memos/second' }, { ...memo, visibility }] });
  });
  assert.deepEqual((await listPublicMemos('first', '', signal)).memos, [memo]);
  visibility = 'PRIVATE';
  assert.deepEqual((await listPublicMemos('first', '', signal)).memos, []);
});

test('an inline image consumes its own attachment even when Memos omits the filename', () => {
  const photo = { name: 'attachments/photo', filename: '相册 1.png', type: 'image/png' };
  const otherPhoto = { ...photo, name: 'attachments/other' };
  const file = { name: 'attachments/spec', filename: '说明.pdf', type: 'application/pdf' };
  const attachments = [photo, otherPhoto, file];
  for (const url of ['/file/attachments/photo', 'https://memo.kukie.cn/file/attachments/photo/%E7%9B%B8%E5%86%8C%201.png?thumbnail=true']) {
    assert.deepEqual(additionalAttachments(attachments, [url]), [otherPhoto, file]);
  }
  assert.deepEqual(additionalAttachments(attachments, ['https://other.example/file/attachments/photo']), attachments);
  assert.deepEqual(additionalAttachments([photo, photo], []), [photo]);
});

test('external images match their full URL, including the query that identifies the object', () => {
  const first = { name: 'attachments/first', filename: 'photo.jpg', type: 'image/jpeg', externalLink: 'https://cdn.example/image?id=1' };
  const second = { ...first, name: 'attachments/second', externalLink: 'https://cdn.example/image?id=2' };
  assert.deepEqual(additionalAttachments([first, second], [`${first.externalLink}#photo`]), [second]);
});

test('uses the public Memos display name and resolves the avatar against the instance', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://memo.kukie.cn/api/users/kukie');
    assert.equal(options.credentials, 'omit');
    return Response.json({ name: 'users/kukie', displayName: 'Kukie', avatarUrl: '/file/users/kukie/avatar' });
  });
  assert.deepEqual(await getMemoAuthor(signal), { displayName: 'Kukie', avatarUrl: 'https://memo.kukie.cn/file/users/kukie/avatar' });
});

test('a profile without an avatar supplies only its publisher name', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ name: 'users/kukie', displayName: 'Kukie', avatarUrl: '' }));
  assert.deepEqual(await getMemoAuthor(signal), { displayName: 'Kukie', avatarUrl: undefined });
});
