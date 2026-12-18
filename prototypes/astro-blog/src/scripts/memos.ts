import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { siteUrl } from '../config/site';
import {
  additionalAttachments, attachmentUrl, getMemoAuthor, listPublicMemos, memoExcerpt, memosOrigin, webUrl,
  type Memo, type MemoAttachment, type MemoAuthor,
} from '../lib/memos';
import { mountComments } from './comments';

const publishedTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
});
const markdownExtensions = [gfm()];
const discussionPath = (id: string) => `/memos/?${new URLSearchParams({ id })}`;
const originalUrl = (id: string) => `${memosOrigin}/memos/${encodeURIComponent(id)}`;
const memoId = (memo: Memo) => memo.name.slice('memos/'.length);

// The list element persists only between Memos routes, so pagination survives opening a discussion.
interface FeedState { ids: Set<string>; token: string; loaded: boolean; author?: MemoAuthor }
const feeds = new WeakMap<HTMLElement, FeedState>();

function renderMarkdown(content: string, id: string) {
  const template = document.createElement('template');
  const prefix = `memo-${encodeURIComponent(id)}-`;
  // micromark escapes raw HTML and filters URL protocols by default.
  template.innerHTML = micromark(content, {
    extensions: markdownExtensions,
    htmlExtensions: [gfmHtml({ clobberPrefix: prefix, label: '脚注' })],
  });
  const body = template.content;
  // The feed and the detail view share the same post under the page title.
  for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5')) {
    const nested = document.createElement(`h${Number(heading.tagName.slice(1)) + 1}`);
    for (const { name, value } of heading.attributes) nested.setAttribute(name, value);
    nested.append(...heading.childNodes);
    heading.replaceWith(nested);
  }
  const footnoteLabel = body.querySelector('#footnote-label');
  if (footnoteLabel) footnoteLabel.id = `${prefix}footnotes`;
  const base = originalUrl(id);
  for (const link of body.querySelectorAll('a')) {
    if (link.hasAttribute('data-footnote-ref')) link.setAttribute('aria-describedby', `${prefix}footnotes`);
    const href = link.getAttribute('href') || '';
    if (href.startsWith('#') || /^mailto:/i.test(href)) continue;
    const url = webUrl(href, base);
    if (url) link.href = url;
    else link.removeAttribute('href');
  }
  for (const image of body.querySelectorAll('img')) {
    const url = webUrl(image.getAttribute('src') || '', base);
    if (url) {
      image.loading = 'lazy';
      if (/^\d+(?:\.\w+)?$/.test(image.alt)) image.alt = '动态配图';
      image.src = url;
    } else image.replaceWith(image.alt);
  }
  return body;
}

function renderAttachment(attachment: MemoAttachment) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.href = attachmentUrl(attachment)!;
  link.target = '_blank';
  link.rel = 'noreferrer';
  if (attachment.type.startsWith('image/')) {
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.alt = /^\d+(?:\.\w+)?$/.test(attachment.filename) ? '动态配图' : attachment.filename;
    image.src = link.href;
    link.append(image);
  } else link.textContent = attachment.filename;
  item.append(link);
  return item;
}

function prepareMemoContent(memo: Memo) {
  const body = renderMarkdown(memo.content, memoId(memo));
  const images = [...body.querySelectorAll('img')];
  const attachments = additionalAttachments(memo.attachments || [], images.map(image => image.src));
  return { body, images, attachments };
}

function applyAuthor(byline: Element, author: MemoAuthor) {
  byline.querySelector('[data-memo-author]')!.textContent = author.displayName;
  const avatar = byline.querySelector('img')!;
  avatar.alt = `${author.displayName} 的头像`;
  if (!author.avatarUrl) return;
  avatar.onload = () => { avatar.hidden = false; };
  avatar.onerror = () => { avatar.hidden = true; };
  avatar.src = author.avatarUrl;
}

export function mountMemos() {
  const page = document.querySelector<HTMLElement>('[data-memos-page]');
  if (!page) return;
  const feed = page.querySelector<HTMLElement>('[data-memo-feed]')!;
  const state: FeedState = feeds.get(feed) ?? { ids: new Set(), token: '', loaded: false };
  feeds.set(feed, state);
  const list = feed.querySelector('ol')!;
  const listStatus = feed.querySelector<HTMLElement>('[data-memos-status]')!;
  const listSkeleton = feed.querySelector<HTMLElement>('[data-memos-skeleton]');
  const more = feed.querySelector<HTMLButtonElement>('[data-memos-load]')!;
  const detail = page.querySelector<HTMLElement>('[data-memo-detail]')!;
  const detailStatus = detail.querySelector<HTMLElement>('[data-detail-status]')!;
  const detailSkeleton = detail.querySelector<HTMLElement>('[data-detail-skeleton]');
  const detailContent = detail.querySelector<HTMLElement>('[data-detail-content]')!;
  const retry = detail.querySelector<HTMLButtonElement>('[data-detail-retry]')!;
  const entryTemplate = page.querySelector<HTMLTemplateElement>('[data-memo-entry]')!;
  const bylineTemplate = page.querySelector<HTMLTemplateElement>('[data-memo-byline]')!;
  const commentTemplate = page.querySelector<HTMLTemplateElement>('[data-memo-comments]')!;
  const selected = new URLSearchParams(location.search).get('id');
  const controller = new AbortController();
  const { signal } = controller;
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true, signal });

  function byline(memo: Memo) {
    const node = bylineTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
    if (state.author) applyAuthor(node, state.author);
    const time = node.querySelector('time')!;
    time.dateTime = memo.createTime;
    time.textContent = publishedTime.format(new Date(memo.createTime));
    return node;
  }

  function markSelection() {
    page!.toggleAttribute('data-selected', selected !== null);
    detail.hidden = selected === null;
    for (const row of list.querySelectorAll<HTMLElement>('.memo-entry')) {
      const active = row.dataset.id === selected;
      row.toggleAttribute('data-active', active);
      if (!active && row.hasAttribute('data-full')) {
        row.removeAttribute('data-full');
        row.querySelector<HTMLElement>('.memo-preview')!.hidden = false;
        for (const panel of row.querySelectorAll<HTMLElement>('.memo-content, .memo-attachments')) {
          panel.hidden = true;
          panel.replaceChildren();
        }
      }
    }
  }

  function renderEntry(memo: Memo, prioritizeCover = false) {
    const id = memoId(memo);
    const path = discussionPath(id);
    const row = entryTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    row.dataset.id = id;
    row.dataset.version = memo.updateTime || '';
    row.querySelector('.memo-post-heading')!.prepend(byline(memo));
    row.querySelector<HTMLAnchorElement>('[data-memo-discussion]')!.href = path;
    row.querySelector<HTMLAnchorElement>('[data-memo-original]')!.href = originalUrl(id);
    const { body, images, attachments } = prepareMemoContent(memo);
    body.querySelector('[data-footnotes]')?.remove();
    for (const ref of body.querySelectorAll('[data-footnote-ref]')) ref.remove();
    const excerpt = memoExcerpt(body.textContent || '');
    const summary = row.querySelector<HTMLElement>('.memo-summary')!;
    summary.textContent = excerpt.text;
    summary.hidden = !excerpt.text;
    const readMore = row.querySelector<HTMLAnchorElement>('[data-memo-read-more]')!;
    readMore.href = path;
    readMore.hidden = !excerpt.truncated;

    const attachedImages = attachments.filter(attachment => attachment.type.startsWith('image/'));
    const firstImage = images[0];
    const firstAttachment = attachedImages[0];
    const coverUrl = firstImage?.src || (firstAttachment && attachmentUrl(firstAttachment));
    if (coverUrl) {
      const cover = row.querySelector<HTMLAnchorElement>('[data-memo-cover]')!;
      const image = cover.querySelector('img')!;
      const alt = firstImage?.alt || firstAttachment?.filename || '';
      image.alt = alt && !/^\d+(?:\.\w+)?$/.test(alt) ? alt : '动态配图';
      image.loading = prioritizeCover ? 'eager' : 'lazy';
      if (prioritizeCover) image.fetchPriority = 'high';
      image.src = coverUrl;
      cover.href = path;
      const imageCount = images.length + attachedImages.length;
      if (imageCount > 1) {
        cover.setAttribute('aria-label', `查看全部 ${imageCount} 张配图`);
        const count = cover.querySelector<HTMLElement>('.memo-cover-count')!;
        count.textContent = `+${imageCount - 1}`;
        count.hidden = false;
      }
      cover.hidden = false;
    }
    return row;
  }

  const rowFor = (id: string) => list.querySelector<HTMLLIElement>(`li[data-id="${CSS.escape(id)}"]`);

  function showDiscussion(memo: Memo) {
    const id = memoId(memo);
    let row = rowFor(id);
    if (!row || !memo.updateTime || row.dataset.version !== memo.updateTime) {
      const updated = renderEntry(memo);
      if (!state.ids.has(id)) updated.dataset.detailOnly = '';
      if (row) row.replaceWith(updated);
      else list.prepend(updated);
      row = updated;
    }
    const { body, images, attachments } = prepareMemoContent(memo);
    const content = row.querySelector<HTMLElement>('.memo-content')!;
    const files = row.querySelector<HTMLUListElement>('.memo-attachments')!;
    const items = attachments.map(renderAttachment);
    const firstImage = images[0] ?? items.find(item => item.querySelector('img'))?.querySelector('img');
    if (firstImage) {
      firstImage.fetchPriority = 'high';
      firstImage.loading = 'eager';
    }
    content.replaceChildren(body);
    content.hidden = false;
    files.replaceChildren(...items);
    files.hidden = !items.length;
    row.querySelector<HTMLElement>('.memo-preview')!.hidden = true;
    row.dataset.full = '';
    page!.setAttribute('data-detail-ready', '');
    markSelection();
    const path = discussionPath(id);
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')!.href = new URL(path, siteUrl).href;
    const comments = commentTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
    comments.dataset.commentPath = path;
    detailContent.replaceChildren(comments);
    detailStatus.textContent = '';
    detailStatus.hidden = true;
    if (detailSkeleton) detailSkeleton.hidden = true;
    mountComments(signal, comments);
  }

  async function loadDetail() {
    if (selected === null || retry.disabled) return;
    retry.disabled = true;
    retry.hidden = true;
    detailStatus.hidden = true;
    detailStatus.textContent = '正在读取动态…';
    if (detailSkeleton) detailSkeleton.hidden = false;
    try {
      const { memos } = await listPublicMemos(selected, '', signal);
      if (signal.aborted) return;
      if (memos[0]) showDiscussion(memos[0]);
      else {
        state.ids.delete(selected);
        rowFor(selected)?.remove();
        detailStatus.hidden = false;
        detailStatus.textContent = '这条动态不存在或尚未公开。';
      }
    } catch {
      if (signal.aborted) return;
      detailStatus.hidden = false;
      detailStatus.textContent = '暂时无法读取这条动态。';
      retry.hidden = false;
    } finally {
      if (detailSkeleton) detailSkeleton.hidden = true;
      retry.disabled = false;
    }
  }

  function listReady() {
    if (listSkeleton) listSkeleton.hidden = true;
    listStatus.textContent = state.ids.size || state.token ? '' : '还没有公开动态。';
    listStatus.hidden = !listStatus.textContent;
    more.textContent = '加载更多';
    more.hidden = !state.token;
    markSelection();
  }

  async function loadList() {
    if (more.disabled) return;
    more.disabled = true;
    const initial = !state.loaded && state.ids.size === 0;
    if (listSkeleton) listSkeleton.hidden = !initial;
    listStatus.hidden = initial;
    listStatus.textContent = '正在读取动态…';
    try {
      const { memos, nextPageToken } = await listPublicMemos(null, state.token, signal);
      if (signal.aborted) return;
      let prioritizeCover = !state.loaded && selected === null;
      for (const memo of memos) {
        const id = memoId(memo);
        if (state.ids.has(id)) continue;
        const row = rowFor(id) || renderEntry(memo, prioritizeCover);
        if (prioritizeCover && row.querySelector('.memo-cover:not([hidden])')) prioritizeCover = false;
        delete row.dataset.detailOnly;
        list.append(row);
        state.ids.add(id);
      }
      state.loaded = true;
      state.token = nextPageToken;
      listReady();
    } catch {
      if (signal.aborted) return;
      listStatus.hidden = false;
      listStatus.textContent = '暂时无法读取动态列表。';
      more.textContent = '重试';
      more.hidden = false;
    } finally {
      if (listSkeleton) listSkeleton.hidden = true;
      if (!signal.aborted) more.disabled = false;
    }
  }

  if (!state.author) void getMemoAuthor(signal).then(author => {
    if (signal.aborted) return;
    state.author = author;
    page.querySelectorAll('.memo-byline').forEach(node => applyAuthor(node, author));
  }).catch(() => { /* The memo's creator name is still shown when the public profile is unavailable. */ });
  for (const row of list.querySelectorAll<HTMLElement>('[data-detail-only]')) {
    if (row.dataset.id !== selected) row.remove();
  }
  more.disabled = false;
  more.addEventListener('click', loadList, { signal });
  retry.addEventListener('click', loadDetail, { signal });
  markSelection();
  if (selected !== null) void loadDetail();
  if (state.loaded) listReady();
  else if (selected === null) void loadList();
}
