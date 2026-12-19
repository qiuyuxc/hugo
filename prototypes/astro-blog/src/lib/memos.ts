export const memosOrigin = 'https://memo.kukie.cn';
export const memoUsername = 'kukie';
const creator = `users/${memoUsername}`;
export const memosProfile = `${memosOrigin}/?creator=${encodeURIComponent(memoUsername)}`;
const excerptCharacters = 200;
const excerptLines = 4;
const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
export const memoExcerptLimits = { characters: excerptCharacters, lines: excerptLines } as const;

export interface MemoAuthor { displayName: string; avatarUrl?: string }

export interface MemoAttachment {
  name: string;
  filename: string;
  type: string;
  externalLink?: string;
}

export interface Memo {
  name: string;
  creator: string;
  visibility: string;
  state: string;
  parent?: string;
  content: string;
  createTime: string;
  updateTime?: string;
  attachments: MemoAttachment[];
  relations?: MemoRelation[];
  property?: { title?: string; hasLink?: boolean };
}

export interface MemoRelation {
  memo: { name: string; snippet?: string };
  relatedMemo: { name: string; snippet?: string };
  type?: string;
}

/** A memo references another public memo; surface it as a link card in the feed. */
export function memoReferences(memo: Memo) {
  const ids = new Set<string>();
  return (memo.relations ?? [])
    .filter(relation => relation.type === 'REFERENCE'
      && (!relation.memo?.name || relation.memo.name === memo.name))
    .map(relation => relation.relatedMemo)
    .filter(related => typeof related?.name === 'string' && /^memos\/[^/]+$/.test(related.name))
    .filter(related => related.name !== memo.name)
    .map(related => ({ id: related.name.slice('memos/'.length), snippet: (related.snippet || '').trim() }))
    .filter(reference => {
      if (ids.has(reference.id)) return false;
      ids.add(reference.id);
      return true;
    });
}

export function memoExcerpt(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const preview = lines.slice(0, excerptLines).join('\n');
  let end = 0;
  let count = 0;
  for (const { index, segment } of graphemes.segment(preview)) {
    if (count === excerptCharacters) break;
    end = index + segment.length;
    count += 1;
  }
  const truncated = lines.length > excerptLines || end < preview.length;
  return { text: preview.slice(0, end).trimEnd() + (truncated ? '…' : ''), truncated };
}

export function webUrl(value: string, base = memosOrigin) {
  if (!value) return;
  try {
    const url = new URL(value, base);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch { /* Invalid URLs are omitted from the rendered memo. */ }
}

export function attachmentUrl(attachment: MemoAttachment) {
  return webUrl(attachment.externalLink || `/file/${attachment.name}/${encodeURIComponent(attachment.filename)}`);
}

export function attachmentKey(src: string) {
  const url = new URL(src, memosOrigin);
  url.hash = '';
  // Memos uses both /file/attachments/{uid} and /file/attachments/{uid}/{filename}.
  const resource = /^\/file\/(attachments\/[^/]+)(?:\/|$)/.exec(url.pathname);
  if (url.origin === memosOrigin && resource) {
    try { return decodeURIComponent(resource[1]); } catch { return resource[1]; }
  }
  return url.href;
}

export function additionalAttachments(attachments: MemoAttachment[], inlineImages: string[]) {
  const displayed = new Set(inlineImages.map(attachmentKey));
  return attachments.filter(attachment => {
    const url = attachmentUrl(attachment);
    if (!url) return false;
    const key = attachmentKey(url);
    const duplicate = displayed.has(attachment.name) || displayed.has(key);
    displayed.add(attachment.name);
    displayed.add(key);
    return !duplicate;
  });
}

async function readPublicJson(url: URL, signal: AbortSignal) {
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  if (!response.ok) throw new Error(`Memos returned ${response.status}`);
  return response.json();
}

export async function getMemoAuthor(signal: AbortSignal): Promise<MemoAuthor> {
  const user = await readPublicJson(new URL(`/api/${creator}`, memosOrigin), signal);
  if (user.name !== creator) throw new Error('Unexpected Memos user');
  return { displayName: user.displayName?.trim() || memoUsername, avatarUrl: webUrl(user.avatarUrl || '') };
}

export async function listPublicMemos(id: string | null, pageToken: string, signal: AbortSignal, pageSize = 12) {
  const url = new URL('/api/memos', memosOrigin);
  let filter = `creator == "${creator}" && visibility == "PUBLIC" && parent == null`;
  if (id !== null) filter += ` && name in [${JSON.stringify(`memos/${id}`)}]`;
  url.search = new URLSearchParams({ filter, state: 'NORMAL', orderBy: 'create_time desc', pageSize: String(id === null ? pageSize : 1) }).toString();
  if (pageToken) url.searchParams.set('pageToken', pageToken);

  const data: { memos: Memo[]; nextPageToken?: string } = await readPublicJson(url, signal);
  if (!Array.isArray(data.memos)) throw new Error('Missing Memos list');
  const memos = data.memos.filter(memo => memo?.creator === creator && memo.visibility === 'PUBLIC' &&
    memo.state === 'NORMAL' && !memo.parent && /^memos\/[^/]+$/.test(memo.name) &&
    (id === null || memo.name === `memos/${id}`));
  return { memos, nextPageToken: id === null ? data.nextPageToken || '' : '' };
}

export async function countPublicMemos(signal: AbortSignal) {
  const names = new Set<string>();
  const pageTokens = new Set<string>();
  let pageToken = '';
  do {
    if (pageTokens.has(pageToken)) throw new Error('Repeated Memos page token');
    pageTokens.add(pageToken);
    const { memos, nextPageToken } = await listPublicMemos(null, pageToken, signal, 100);
    for (const { name } of memos) names.add(name);
    pageToken = nextPageToken;
  } while (pageToken);
  return names.size;
}
