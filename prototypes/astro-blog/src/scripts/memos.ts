import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { siteUrl } from '../config/site';
import {
  additionalAttachments, attachmentKey, attachmentUrl, getMemoAuthor, listPublicMemos, memoExcerpt, memoExcerptLimits,
  memoReferences, memosOrigin, webUrl,
  type Memo, type MemoAttachment, type MemoAuthor,
} from '../lib/memos';
import { externalTarget, jumpUrlFor } from '../lib/external-links';
import { hydrateUmamiStats } from '../lib/umami';
import { mountAnalytics } from './analytics';
import { mountComments } from './comments';

const publishedTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
});
const referenceTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
});
const markdownExtensions = [gfm()];
const discussionPath = (id: string) => `/memos/?${new URLSearchParams({ id })}`;
const originalUrl = (id: string) => `${memosOrigin}/memos/${encodeURIComponent(id)}`;
const memoId = (memo: Memo) => memo.name.slice('memos/'.length);
const linkPreviews = new Map<string, Promise<Record<string, unknown> | null>>();
const previewVersion = '3';
const summaryGraphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const jumpUrl = jumpUrlFor;

function isWebExternal(url: string) {
  return Boolean(externalTarget(url, location.href));
}

/** Memo link previews are fetched through the same-origin API and cached per page load. */
export function linkPreview(url: string, signal: AbortSignal) {
  const cached = linkPreviews.get(url);
  if (cached) return cached;
  const query = new URLSearchParams({ url, v: previewVersion });
  const request = fetch(`/api/link-preview?${query}`, { signal, credentials: 'same-origin' })
    .then(response => response.ok ? response.json() as Promise<Record<string, unknown>> : null)
    .catch(() => null);
  linkPreviews.set(url, request);
  return request;
}

function previewImageUrl(value: unknown, pageUrl: string) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const image = new URL(value, pageUrl);
    const page = new URL(pageUrl);
    if (!['http:', 'https:'].includes(image.protocol) || image.href === page.href) return '';
    if (image.origin === page.origin && image.pathname === '/' && !image.search && !image.hash) return '';
    return image.href;
  } catch {
    return '';
  }
}

function appendBreakableUrl(element: HTMLElement, value: string) {
  const parts = value.match(/[^/.?_&=-]+[/.?_&=-]*/g) ?? [value];
  parts.forEach((part, index) => {
    element.append(document.createTextNode(part));
    if (index < parts.length - 1) element.append(document.createElement('wbr'));
  });
}

function renderLinkPreview(link: HTMLAnchorElement, url: string, signal: AbortSignal) {
  const fallbackHost = new URL(url).hostname.replace(/^www\./, '');
  const card = document.createElement('a');
  card.className = 'memo-link-preview';
  card.href = jumpUrl(url);
  card.dataset.linkPreview = url;
  card.dataset.previewLabel = link.textContent?.trim() || fallbackHost;
  card.setAttribute('aria-label', `链接预览：${link.textContent?.trim() || fallbackHost}，点击前往跳转页`);
  const media = document.createElement('span');
  media.className = 'memo-link-media';
  media.setAttribute('aria-hidden', 'true');
  const fallback = document.createElement('span');
  fallback.className = 'memo-link-fallback';
  fallback.textContent = fallbackHost.slice(0, 1).toUpperCase() || '↗';
  media.append(fallback);
  const copy = document.createElement('span');
  copy.className = 'memo-link-copy';
  const site = document.createElement('span');
  site.className = 'memo-link-site';
  site.textContent = fallbackHost;
  const title = document.createElement('strong');
  title.className = 'memo-link-title';
  title.hidden = true;
  const address = document.createElement('span');
  address.className = 'memo-link-url';
  appendBreakableUrl(address, url);
  const description = document.createElement('span');
  description.className = 'memo-link-description';
  description.hidden = true;
  copy.append(site, title, address, description);
  card.append(media, copy);
  void linkPreview(url, signal).then(preview => {
    if (signal.aborted || !preview) return;
    const siteName = String(preview.siteName || '').trim();
    const pageTitle = String(preview.title || '').trim();
    site.textContent = siteName || fallbackHost;
    if (pageTitle && pageTitle.toLowerCase() !== site.textContent.toLowerCase()) {
      title.textContent = pageTitle;
      title.hidden = false;
    }
    const summary = String(preview.description || '').trim();
    if (summary) {
      description.textContent = summary;
      description.hidden = false;
    }
    const images: { url: string; icon: boolean }[] = [];
    for (const [value, icon] of [[preview.image, false], [preview.icon, true]] as const) {
      const imageUrl = previewImageUrl(value, url);
      if (imageUrl && !images.some(candidate => candidate.url === imageUrl)) images.push({ url: imageUrl, icon });
    }
    const attachImage = (index: number) => {
      const candidate = images[index];
      if (!candidate || signal.aborted) return;
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('load', () => {
        fallback.hidden = true;
        card.classList.add('has-image');
        card.classList.toggle('is-icon', candidate.icon);
      }, { once: true });
      image.addEventListener('error', () => {
        image.remove();
        attachImage(index + 1);
      }, { once: true });
      image.src = candidate.url;
      media.append(image);
    };
    attachImage(0);
  });
  return card;
}

// The list element persists only between Memos routes, so pagination survives opening a discussion.
interface FeedState { ids: Set<string>; token: string; loaded: boolean; author?: MemoAuthor }
const feeds = new WeakMap<HTMLElement, FeedState>();

const inlineUrlCjkSuffix = /^(https?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?)([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u2000-\u206f\u3000-\u303f\uff00-\uffef].*)$/iu;

function splitInlineUrlProse(link: HTMLAnchorElement) {
  const text = (link.textContent || '').trim();
  const match = inlineUrlCjkSuffix.exec(text);
  if (!match) return;
  const href = link.getAttribute('href') || '';
  let decodedHref = href;
  try { decodedHref = decodeURIComponent(href); } catch {}
  if (decodedHref !== text) return;
  link.textContent = match[1];
  link.setAttribute('href', match[1]);
  link.after(document.createTextNode(match[2]));
}

function previewLinkBlock(link: HTMLAnchorElement) {
  if (link.closest('h1, h2, h3, h4, h5, h6, table')) return;
  return link.closest('p, li') ?? undefined;
}

const standaloneBlockedContent = 'img, svg, video, iframe, br, hr, input, button, select, textarea, code, pre, ul, ol, dl, table, blockquote, div';

function standaloneLinkBlock(link: HTMLAnchorElement) {
  const block = previewLinkBlock(link);
  if (!block) return;
  if (block.querySelector(standaloneBlockedContent)) return;
  if (block.querySelectorAll('a').length !== 1) return;
  const label = (link.textContent || '').replace(/\s+/g, ' ').trim();
  const text = (block.textContent || '').replace(/\s+/g, ' ').trim();
  return label && text === label ? block : undefined;
}

function renderMarkdown(content: string, id: string, options: { signal?: AbortSignal; previewCards?: boolean } = {}) {
  const { signal, previewCards = false } = options;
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
  const previewTails = new Map<Element, Element>();
  for (const link of body.querySelectorAll('a')) {
    if (link.hasAttribute('data-footnote-ref')) link.setAttribute('aria-describedby', `${prefix}footnotes`);
    splitInlineUrlProse(link);
    const href = link.getAttribute('href') || '';
    if (href.startsWith('#') || /^mailto:/i.test(href)) continue;
    const url = webUrl(href, base);
    if (url) {
      link.dataset.targetUrl = url;
      const external = isWebExternal(url);
      link.href = external ? jumpUrl(url) : url;
      if (external) {
        link.removeAttribute('target');
        link.removeAttribute('rel');
      }
      const hasImage = Boolean(link.querySelector('img'));
      const standalone = standaloneLinkBlock(link);
      const previewBlock = previewLinkBlock(link);
      if (previewCards && signal && external && !hasImage && previewBlock) {
        const card = renderLinkPreview(link, url, signal);
        if (standalone) {
          if (standalone.tagName === 'LI') standalone.replaceChildren(card);
          else standalone.replaceWith(card);
        } else if (previewBlock) {
          const tail = previewTails.get(previewBlock);
          if (previewBlock.tagName === 'LI') {
            if (tail) tail.after(card);
            else previewBlock.append(card);
          } else if (tail) {
            tail.after(card);
          } else {
            previewBlock.after(card);
          }
          previewTails.set(previewBlock, card);
        }
      }
    }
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

interface SummarySegment { text: string; href?: string }

function extractSummaryLines(root: ParentNode) {
  const lines: SummarySegment[][] = [[]];
  let line = lines[0];
  const pushText = (value: string) => {
    const parts = value.replace(/\r\n?/g, '\n').split('\n');
    parts.forEach((part, index) => {
      if (index > 0) {
        line = [];
        lines.push(line);
      }
      const normalized = part.replace(/[ \t]+/g, ' ');
      if (normalized) line.push({ text: normalized });
    });
  };
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent || '');
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.matches('img, .memo-link-preview, .memo-reference, [data-footnotes]')) return;
    if (node.tagName === 'BR') {
      line = [];
      lines.push(line);
      return;
    }
    if (node instanceof HTMLAnchorElement) {
      const rawHref = node.dataset.targetUrl || node.getAttribute('href') || '';
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      let label = text;
      let href = rawHref;
      try {
        const target = new URL(rawHref, memosOrigin);
        if (/^https?:\/\//i.test(text) || text === target.href) label = target.hostname;
        href = isWebExternal(target.href) ? jumpUrl(target.href) : target.href;
      } catch {}
      line.push({ text: label, href });
      return;
    }
    const block = /^(?:P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE)$/.test(node.tagName);
    if (block && line.length) {
      line = [];
      lines.push(line);
    }
    node.childNodes.forEach(walk);
    if (block && line.length) {
      line = [];
      lines.push(line);
    }
  };
  root.childNodes.forEach(walk);
  return lines;
}

function renderSummary(root: ParentNode) {
  const lines = extractSummaryLines(root);
  const fragment = document.createDocumentFragment();
  let usedLines = 0;
  let usedCharacters = 0;
  let truncated = false;
  let lastLine: HTMLElement | null = null;

  const appendText = (parent: HTMLElement, text: string) => {
    let output = '';
    for (const { segment } of summaryGraphemes.segment(text)) {
      if (usedCharacters >= memoExcerptLimits.characters) {
        truncated = true;
        break;
      }
      output += segment;
      usedCharacters += 1;
    }
    if (output) parent.append(document.createTextNode(output));
  };

  for (const rawLine of lines) {
    const segments = rawLine.map(segment => ({ ...segment }));
    while (segments.length && !segments[0].text.trim() && !segments[0].href) segments.shift();
    while (segments.length && !segments[segments.length - 1].text.trim() && !segments[segments.length - 1].href) segments.pop();
    if (!segments.length) continue;
    if (!segments[0].href) segments[0].text = segments[0].text.replace(/^\s+/, '');
    const final = segments[segments.length - 1];
    if (!final.href) final.text = final.text.replace(/\s+$/, '');
    if (!segments.some(segment => segment.text.trim() || segment.href)) continue;
    if (usedLines >= memoExcerptLimits.lines) {
      truncated = true;
      break;
    }
    const paragraph = document.createElement('p');
    for (const segment of segments) {
      if (usedCharacters >= memoExcerptLimits.characters) {
        truncated = true;
        break;
      }
      if (segment.href) {
        const link = document.createElement('a');
        link.href = segment.href;
        link.rel = 'noreferrer';
        let label = '';
        for (const { segment: grapheme } of summaryGraphemes.segment(segment.text)) {
          if (usedCharacters >= memoExcerptLimits.characters) {
            truncated = true;
            break;
          }
          label += grapheme;
          usedCharacters += 1;
        }
        if (label) {
          link.textContent = label;
          paragraph.append(link);
        }
      } else {
        appendText(paragraph, segment.text);
      }
    }
    if (paragraph.childNodes.length) {
      fragment.append(paragraph);
      lastLine = paragraph;
      usedLines += 1;
    }
    if (truncated) break;
  }
  if (truncated && lastLine) lastLine.append(document.createTextNode('…'));
  return { fragment, truncated };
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

function resolveAttachmentImages(body: ParentNode, attachments: MemoAttachment[]) {
  const byKey = new Map<string, MemoAttachment>();
  for (const attachment of attachments) {
    byKey.set(attachment.name, attachment);
    const url = attachmentUrl(attachment);
    if (url) byKey.set(attachmentKey(url), attachment);
  }
  for (const image of body.querySelectorAll<HTMLImageElement>('img')) {
    const attachment = byKey.get(attachmentKey(image.src));
    const resolved = attachment && attachmentUrl(attachment);
    if (resolved) image.src = resolved;
  }
}

function prepareMemoContent(memo: Memo, signal?: AbortSignal, previewCards = false) {
  const body = renderMarkdown(memo.content, memoId(memo), { signal, previewCards });
  const allAttachments = memo.attachments || [];
  resolveAttachmentImages(body, allAttachments);
  const images = [...body.querySelectorAll('img')];
  const attachments = additionalAttachments(allAttachments, images.map(image => image.src));
  const references = memoReferences(memo);
  return { body, images, attachments, references };
}

interface GalleryImage { src: string; alt: string }
interface GalleryPointer { x: number; y: number }
type GalleryGesture =
  | { type: 'swipe'; pointerId: number; startX: number; startY: number; intent: 'horizontal' | 'vertical' | '' }
  | { type: 'pan'; pointerId: number; startX: number; startY: number; startScale: number; startOffsetX: number; startOffsetY: number }
  | { type: 'pinch'; startScale: number; startDistance: number; startMidX: number; startMidY: number; baseCenterX: number; baseCenterY: number; startOffsetX: number; startOffsetY: number };

function galleryImageFromInline(image: HTMLImageElement): GalleryImage | null {
  const src = image.src || webUrl(image.getAttribute('src') || '');
  return src ? { src, alt: image.alt || '动态配图' } : null;
}

function galleryImageFromAttachment(attachment: MemoAttachment): GalleryImage | null {
  if (!attachment.type.startsWith('image/')) return null;
  const src = attachmentUrl(attachment);
  if (!src) return null;
  const alt = /^\d+(?:\.\w+)?$/.test(attachment.filename) ? '动态配图' : attachment.filename;
  return { src, alt };
}

function removeInlineImages(images: HTMLImageElement[]) {
  for (const image of images) {
    let parent = image.parentElement;
    image.remove();
    while (parent && ['P', 'A', 'FIGURE'].includes(parent.tagName)
      && !parent.textContent?.trim()
      && !parent.querySelector('img, svg, video, iframe, br, hr, a.memo-link-preview')) {
      const next = parent.parentElement;
      parent.remove();
      parent = next;
    }
  }
}

function memoReferencePreview(memo: Memo) {
  const body = renderMarkdown(memo.content, memoId(memo));
  resolveAttachmentImages(body, memo.attachments || []);
  body.querySelector('[data-footnotes]')?.remove();
  for (const ref of body.querySelectorAll('[data-footnote-ref]')) ref.remove();
  const lines = extractSummaryLines(body)
    .map(line => line.map(segment => segment.text).join('').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const inlineImage = body.querySelector<HTMLImageElement>('img')?.src;
  const attachment = (memo.attachments || []).find(item => item.type.startsWith('image/'));
  const image = inlineImage || (attachment ? attachmentUrl(attachment) : '') || '';
  return { excerpt: memoExcerpt(lines.join('\n')).text, image };
}

function renderReference(reference: { id: string }) {
  const link = document.createElement('a');
  link.className = 'memo-reference';
  link.href = discussionPath(reference.id);
  link.dataset.memoReference = reference.id;
  link.setAttribute('aria-label', '引用动态，点击查看详情');
  const copy = document.createElement('span');
  copy.className = 'memo-reference-copy';
  const meta = document.createElement('span');
  meta.className = 'memo-reference-meta';
  const label = document.createElement('span');
  label.className = 'memo-reference-label';
  label.textContent = '引用动态';
  const time = document.createElement('time');
  time.className = 'memo-reference-time';
  time.hidden = true;
  const arrow = document.createElement('span');
  arrow.className = 'memo-reference-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '→';
  meta.append(label, time, arrow);
  const text = document.createElement('span');
  text.className = 'memo-reference-text';
  text.textContent = '查看被引用的动态';
  copy.append(meta, text);
  link.append(copy);
  return link;
}

/** The list endpoint omits reference snippets, so hydrate each card from its related memo. */
async function hydrateReference(link: HTMLAnchorElement, id: string, signal: AbortSignal) {
  try {
    const { memos } = await listPublicMemos(id, '', signal);
    const memo = memos[0];
    if (!memo || signal.aborted) return;
    const { excerpt, image } = memoReferencePreview(memo);
    const text = link.querySelector<HTMLElement>('.memo-reference-text');
    if (text) text.textContent = excerpt || (image ? '图片动态' : '查看被引用的动态');
    const date = new Date(memo.createTime);
    const time = link.querySelector<HTMLTimeElement>('.memo-reference-time');
    if (time && !Number.isNaN(date.getTime())) {
      time.dateTime = memo.createTime;
      time.textContent = referenceTime.format(date);
      time.hidden = false;
    }
    if (excerpt) link.setAttribute('aria-label', `引用动态：${excerpt}，点击查看详情`);
    if (image) {
      link.classList.add('has-image');
      const media = document.createElement('span');
      media.className = 'memo-reference-media';
      media.setAttribute('aria-hidden', 'true');
      const preview = document.createElement('img');
      preview.alt = '';
      preview.loading = 'lazy';
      preview.decoding = 'async';
      preview.referrerPolicy = 'no-referrer';
      preview.addEventListener('error', () => {
        media.remove();
        link.classList.remove('has-image');
      }, { once: true });
      preview.src = image;
      media.append(preview);
      link.append(media);
    }
  } catch { /* Keep the fallback label when the related memo cannot be read. */ }
}

function applyAuthor(byline: Element, author: MemoAuthor) {
  byline.querySelector('[data-memo-author]')!.textContent = author.displayName;
  if (!author.avatarUrl) return;
  const avatar = byline.querySelector('img')!;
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
  const detail = page.querySelector<HTMLElement>('[data-memo-detail]')!;
  const detailStatus = detail.querySelector<HTMLElement>('[data-detail-status]')!;
  const detailSkeleton = detail.querySelector<HTMLElement>('[data-detail-skeleton]');
  const detailContent = detail.querySelector<HTMLElement>('[data-detail-content]')!;
  const retry = detail.querySelector<HTMLButtonElement>('[data-detail-retry]')!;
  const entryTemplate = page.querySelector<HTMLTemplateElement>('[data-memo-entry]')!;
  const commentTemplate = page.querySelector<HTMLTemplateElement>('[data-memo-comments]')!;
  const selected = new URLSearchParams(location.search).get('id');
  const controller = new AbortController();
  const { signal } = controller;
  let loading = false;
  let retryAfter = 0;
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true, signal });

  let lightbox: {
    dialog: HTMLDialogElement;
    image: HTMLImageElement;
    caption: HTMLElement;
    count: HTMLElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    items: GalleryImage[];
    index: number;
    previousFocus: HTMLElement | null;
    show(index: number): void;
  } | undefined;

  function ensureLightbox() {
    if (lightbox) return lightbox;
    const dialog = document.createElement('dialog');
    dialog.className = 'memo-lightbox';
    dialog.setAttribute('aria-label', '查看动态配图，支持双指缩放和左右滑动切换');
    const stage = document.createElement('div');
    stage.className = 'memo-lightbox-stage';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'memo-lightbox-close';
    close.setAttribute('aria-label', '关闭大图');
    close.textContent = '×';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'memo-lightbox-nav memo-lightbox-prev';
    prev.setAttribute('aria-label', '上一张');
    prev.textContent = '‹';
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'memo-lightbox-nav memo-lightbox-next';
    next.setAttribute('aria-label', '下一张');
    next.textContent = '›';
    const figure = document.createElement('figure');
    figure.className = 'memo-lightbox-figure';
    const image = document.createElement('img');
    image.alt = '';
    image.decoding = 'async';
    image.draggable = false;
    const caption = document.createElement('figcaption');
    caption.className = 'memo-lightbox-caption';
    figure.append(image, caption);
    const count = document.createElement('span');
    count.className = 'memo-lightbox-count';
    count.setAttribute('aria-live', 'polite');
    stage.append(close, prev, figure, next, count);
    dialog.append(stage);
    page!.append(dialog);

    const box = {
      dialog, image, caption, count, prev, next,
      items: [] as GalleryImage[],
      index: 0,
      previousFocus: null as HTMLElement | null,
      show: (_index: number) => {},
    };
    lightbox = box;

    const state = { scale: 1, x: 0, y: 0 };
    const pointers = new Map<number, GalleryPointer>();
    let gesture: GalleryGesture | undefined;
    let animation: Animation | undefined;
    let switching = false;
    let generation = 0;
    let suppressClickUntil = 0;

    const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
    const pointerDistance = (first: GalleryPointer, second: GalleryPointer) =>
      Math.hypot(first.x - second.x, first.y - second.y) || 1;
    const pointerMidpoint = (first: GalleryPointer, second: GalleryPointer) => ({
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    });
    const swipeThreshold = () => Math.max(88, Math.min(window.innerWidth * 0.28, 144));

    const applyTransform = () => {
      if (state.scale === 1 && state.x === 0 && state.y === 0) image.style.transform = '';
      else image.style.transform = `translate3d(${state.x}px, ${state.y}px, 0) scale(${state.scale})`;
      dialog.toggleAttribute('data-zoomed', state.scale > 1.01);
    };

    const setZoom = (scale: number, x = state.x, y = state.y) => {
      state.scale = clamp(scale, 1, 4);
      const maxX = Math.max(0, image.offsetWidth * (state.scale - 1) / 2);
      const maxY = Math.max(0, image.offsetHeight * (state.scale - 1) / 2);
      state.x = clamp(x, -maxX, maxX);
      state.y = clamp(y, -maxY, maxY);
      applyTransform();
    };

    const clearAnimation = () => {
      animation?.cancel();
      animation = undefined;
    };

    const resetView = (animate: boolean) => {
      clearAnimation();
      const previousTransform = image.style.transform;
      const previousOpacity = image.style.opacity;
      state.scale = 1;
      state.x = 0;
      state.y = 0;
      image.style.transform = '';
      image.style.opacity = '';
      dialog.removeAttribute('data-zoomed');
      if (!animate || reducedMotion() || typeof image.animate !== 'function') return;
      if ((!previousTransform || previousTransform === 'none') && (!previousOpacity || previousOpacity === '1')) return;
      const reset = image.animate([
        { transform: previousTransform || 'translate3d(0, 0, 0) scale(1)', opacity: Number(previousOpacity || 1) },
        { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      ], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      animation = reset;
      void reset.finished.catch(() => {}).then(() => {
        if (animation === reset) animation = undefined;
      });
    };

    const updateMeta = () => {
      const item = box.items[box.index];
      if (!item) return;
      box.caption.textContent = item.alt && item.alt !== '动态配图' ? item.alt : '';
      box.caption.hidden = !box.caption.textContent;
      box.count.textContent = `${box.index + 1} / ${box.items.length}`;
      box.dialog.toggleAttribute('data-single', box.items.length < 2);
      box.prev.disabled = box.items.length < 2;
      box.next.disabled = box.items.length < 2;
    };

    const preloadNeighbors = () => {
      if (box.items.length < 2) return;
      for (const offset of [-1, 1]) {
        const item = box.items[(box.index + offset + box.items.length) % box.items.length];
        const loader = new Image();
        loader.src = item.src;
      }
    };

    const applyItem = (index: number) => {
      clearAnimation();
      box.index = (index + box.items.length) % box.items.length;
      const item = box.items[box.index];
      state.scale = 1;
      state.x = 0;
      state.y = 0;
      image.style.transform = '';
      image.style.opacity = '';
      dialog.removeAttribute('data-zoomed');
      image.src = item.src;
      image.alt = item.alt;
      updateMeta();
      preloadNeighbors();
    };

    box.show = (index: number) => {
      if (!box.items.length) return;
      generation++;
      switching = false;
      pointers.clear();
      gesture = undefined;
      applyItem(index);
    };

    const switchItem = async (targetIndex: number, direction: number, fromSwipe = false) => {
      if (switching || box.items.length < 2) return;
      const target = (targetIndex + box.items.length) % box.items.length;
      if (target === box.index) return;
      if (reducedMotion() || typeof image.animate !== 'function') {
        box.show(target);
        return;
      }
      switching = true;
      const currentGeneration = generation;
      try {
        clearAnimation();
        const item = box.items[target];
        const loader = new Image();
        loader.src = item.src;
        const travel = Math.min(window.innerWidth * 0.28, 144);
        const exitX = direction > 0
          ? (fromSwipe ? Math.min(state.x - 48, -travel) : -travel)
          : (fromSwipe ? Math.max(state.x + 48, travel) : travel);
        const enterOffset = Math.min(window.innerWidth * 0.18, 72);
        const enterX = direction > 0 ? enterOffset : -enterOffset;
        const exit = image.animate([
          { transform: image.style.transform || 'translate3d(0, 0, 0) scale(1)', opacity: Number(getComputedStyle(image).opacity || 1) },
          { transform: `translate3d(${exitX}px, 0, 0) scale(.97)`, opacity: 0 },
        ], { duration: fromSwipe ? 130 : 160, easing: 'cubic-bezier(.4, 0, 1, 1)' });
        animation = exit;
        await exit.finished.catch(() => {});
        if (currentGeneration !== generation || !dialog.open) return;
        clearAnimation();
        box.index = target;
        state.scale = 1;
        state.x = 0;
        state.y = 0;
        dialog.removeAttribute('data-zoomed');
        image.src = item.src;
        image.alt = item.alt;
        image.style.transform = `translate3d(${enterX}px, 0, 0) scale(.97)`;
        image.style.opacity = '0';
        updateMeta();
        const enter = image.animate([
          { transform: `translate3d(${enterX}px, 0, 0) scale(.97)`, opacity: 0 },
          { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
        ], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
        animation = enter;
        await enter.finished.catch(() => {});
        if (currentGeneration === generation && animation === enter) {
          animation = undefined;
          image.style.transform = '';
          image.style.opacity = '';
        }
        if (currentGeneration === generation) preloadNeighbors();
      } finally {
        if (currentGeneration === generation) switching = false;
      }
    };

    const startPan = (pointerId: number, point: GalleryPointer) => {
      gesture = {
        type: 'pan',
        pointerId,
        startX: point.x,
        startY: point.y,
        startScale: state.scale,
        startOffsetX: state.x,
        startOffsetY: state.y,
      };
    };

    const finishPointer = (event: PointerEvent, cancelled: boolean) => {
      if (!pointers.has(event.pointerId)) return;
      const previous = gesture;
      const travelled = previous?.type === 'swipe'
        ? Math.hypot(event.clientX - previous.startX, event.clientY - previous.startY)
        : 0;
      if ((previous && previous.type !== 'swipe') || travelled > 8) suppressClickUntil = performance.now() + 320;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      pointers.delete(event.pointerId);
      if (gesture?.type === 'pinch') {
        if (pointers.size === 1) {
          const [remainingId, remaining] = [...pointers.entries()][0];
          startPan(remainingId, remaining);
          return;
        }
        if (pointers.size === 0) {
          gesture = undefined;
          if (state.scale <= 1.03) resetView(true);
          else setZoom(state.scale, state.x, state.y);
        }
        return;
      }
      if (gesture?.type === 'pan') {
        if (pointers.size === 0) {
          gesture = undefined;
          if (state.scale <= 1.03) resetView(true);
          else setZoom(state.scale, state.x, state.y);
        }
        return;
      }
      if (gesture?.type === 'swipe' && gesture.pointerId === event.pointerId) {
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;
        const horizontal = Math.abs(dx) > Math.abs(dy) * 1.25;
        const threshold = swipeThreshold();
        gesture = undefined;
        if (cancelled || !horizontal || Math.abs(dx) < threshold) {
          resetView(true);
          return;
        }
        const direction = dx < 0 ? 1 : -1;
        void switchItem(box.index + direction, direction, true);
      }
    };

    const resetLightbox = () => {
      generation++;
      switching = false;
      pointers.clear();
      gesture = undefined;
      clearAnimation();
      state.scale = 1;
      state.x = 0;
      state.y = 0;
      image.style.transform = '';
      image.style.opacity = '';
      dialog.removeAttribute('data-zoomed');
    };

    const closeCurrent = () => {
      if (dialog.open) dialog.close();
      else document.documentElement.classList.remove('memo-lightbox-open');
    };
    close.addEventListener('click', closeCurrent, { signal });
    prev.addEventListener('click', () => void switchItem(box.index - 1, -1), { signal });
    next.addEventListener('click', () => void switchItem(box.index + 1, 1), { signal });
    dialog.addEventListener('click', event => {
      if (performance.now() < suppressClickUntil) return;
      if (event.target === dialog || event.target === stage) closeCurrent();
    }, { signal });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      closeCurrent();
    }, { signal });
    dialog.addEventListener('close', () => {
      resetLightbox();
      document.documentElement.classList.remove('memo-lightbox-open');
      const focus = box.previousFocus;
      box.previousFocus = null;
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    }, { signal });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        void switchItem(box.index - 1, -1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        void switchItem(box.index + 1, 1);
      }
    }, { signal });
    figure.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (switching || pointers.size >= 2) return;
      clearAnimation();
      try { figure.setPointerCapture?.(event.pointerId); } catch {}
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        if (state.scale > 1.01) startPan(event.pointerId, { x: event.clientX, y: event.clientY });
        else {
          state.scale = 1;
          state.x = 0;
          state.y = 0;
          image.style.transform = '';
          image.style.opacity = '';
          gesture = {
            type: 'swipe',
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            intent: '',
          };
        }
        return;
      }
      if (gesture?.type === 'swipe') {
        state.x = 0;
        state.y = 0;
        image.style.opacity = '';
        applyTransform();
      }
      const [first, second] = [...pointers.values()];
      const center = pointerMidpoint(first, second);
      const rect = image.getBoundingClientRect();
      gesture = {
        type: 'pinch',
        startScale: state.scale,
        startDistance: pointerDistance(first, second),
        startMidX: center.x,
        startMidY: center.y,
        baseCenterX: rect.left + rect.width / 2 - state.x,
        baseCenterY: rect.top + rect.height / 2 - state.y,
        startOffsetX: state.x,
        startOffsetY: state.y,
      };
    }, { signal });
    figure.addEventListener('pointermove', event => {
      const point = pointers.get(event.pointerId);
      if (!point || !gesture) return;
      point.x = event.clientX;
      point.y = event.clientY;
      if (event.cancelable) event.preventDefault();
      suppressClickUntil = performance.now() + 320;
      if (gesture.type === 'pinch') {
        if (pointers.size < 2) return;
        const [first, second] = [...pointers.values()];
        const nextScale = clamp(gesture.startScale * pointerDistance(first, second) / gesture.startDistance, 1, 4);
        const ratio = nextScale / gesture.startScale;
        const center = pointerMidpoint(first, second);
        const anchorX = gesture.startMidX - gesture.baseCenterX - gesture.startOffsetX;
        const anchorY = gesture.startMidY - gesture.baseCenterY - gesture.startOffsetY;
        setZoom(
          nextScale,
          center.x - gesture.baseCenterX - anchorX * ratio,
          center.y - gesture.baseCenterY - anchorY * ratio,
        );
        return;
      }
      if (gesture.type === 'pan') {
        if (event.pointerId !== gesture.pointerId) return;
        setZoom(
          gesture.startScale,
          gesture.startOffsetX + event.clientX - gesture.startX,
          gesture.startOffsetY + event.clientY - gesture.startY,
        );
        return;
      }
      if (event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.intent) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        gesture.intent = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'horizontal' : 'vertical';
      }
      if (gesture.intent !== 'horizontal') return;
      state.scale = 1;
      state.x = dx * 0.9;
      state.y = 0;
      applyTransform();
      image.style.opacity = String(clamp(1 - Math.abs(dx) / Math.max(window.innerWidth * 1.3, 320), 0.55, 1));
    }, { signal });
    figure.addEventListener('pointerup', event => {
      finishPointer(event, false);
    }, { signal });
    figure.addEventListener('pointercancel', event => finishPointer(event, true), { signal });
    signal.addEventListener('abort', () => {
      if (dialog.open) dialog.close();
      document.documentElement.classList.remove('memo-lightbox-open');
    }, { once: true });
    return box;
  }

  function openLightbox(items: GalleryImage[], index: number, trigger: HTMLElement) {
    const box = ensureLightbox();
    box.items = items;
    box.previousFocus = trigger;
    box.show(index);
    if (!box.dialog.open) {
      box.dialog.showModal();
      document.documentElement.classList.add('memo-lightbox-open');
    }
  }

  function renderGallery(items: GalleryImage[]) {
    const gallery = document.createElement('div');
    gallery.className = 'memo-gallery';
    gallery.dataset.count = String(items.length);
    const track = document.createElement('div');
    track.className = 'memo-gallery-track';
    track.tabIndex = 0;
    track.setAttribute('aria-label', `动态配图，共 ${items.length} 张，左右滑动查看`);
    const slides = items.map((item, index) => {
      const slide = document.createElement('button');
      slide.type = 'button';
      slide.className = 'memo-gallery-slide';
      slide.dataset.galleryIndex = String(index);
      slide.setAttribute('aria-label', items.length > 1 ? `查看第 ${index + 1} 张大图` : '查看大图');
      const image = document.createElement('img');
      image.src = item.src;
      image.alt = item.alt;
      image.loading = index === 0 ? 'eager' : 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      if (index === 0) image.fetchPriority = 'high';
      slide.append(image);
      slide.addEventListener('click', () => openLightbox(items, index, slide), { signal });
      track.append(slide);
      return slide;
    });
    gallery.append(track);
    if (items.length > 1) {
      const bar = document.createElement('div');
      bar.className = 'memo-gallery-bar';
      const count = document.createElement('span');
      count.className = 'memo-gallery-count';
      count.textContent = `1 / ${items.length}`;
      bar.append(count);
      gallery.append(bar);
      let activeIndex = 0;
      let frame = 0;
      const updateCount = () => {
        const center = track.scrollLeft + track.clientWidth / 2;
        let best = Infinity;
        slides.forEach((slide, index) => {
          const distance = Math.abs(slide.offsetLeft + slide.offsetWidth / 2 - center);
          if (distance < best) {
            best = distance;
            activeIndex = index;
          }
        });
        count.textContent = `${activeIndex + 1} / ${slides.length}`;
      };
      track.addEventListener('scroll', () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(updateCount);
      }, { signal, passive: true });
      track.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        activeIndex = Math.max(0, Math.min(slides.length - 1, activeIndex + (event.key === 'ArrowRight' ? 1 : -1)));
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        track.scrollTo({ left: slides[activeIndex].offsetLeft, behavior: reduced ? 'auto' : 'smooth' });
        count.textContent = `${activeIndex + 1} / ${slides.length}`;
      }, { signal });
    }
    return gallery;
  }

  function markSelection() {
    page!.toggleAttribute('data-selected', selected !== null);
    detail.hidden = selected === null;
    if (selected === null && lightbox?.dialog.open) lightbox.dialog.close();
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
    const byline = row.querySelector('.memo-byline')!;
    if (state.author) applyAuthor(byline, state.author);
    byline.querySelector<HTMLElement>('[data-memo-meta]')!.dataset.umamiMemo = id;
    byline.querySelector<HTMLAnchorElement>('[data-memo-discussion]')!.href = path;
    const time = byline.querySelector('time')!;
    time.dateTime = memo.createTime;
    time.textContent = publishedTime.format(new Date(memo.createTime)).replaceAll('/', '.');

    const { body, images, attachments, references } = prepareMemoContent(memo);
    body.querySelector('[data-footnotes]')?.remove();
    for (const ref of body.querySelectorAll('[data-footnote-ref]')) ref.remove();
    const summary = row.querySelector<HTMLElement>('.memo-summary')!;
    const { fragment, truncated } = renderSummary(body);
    summary.replaceChildren(fragment);
    summary.hidden = !summary.textContent?.trim();
    const readMore = row.querySelector<HTMLAnchorElement>('[data-memo-read-more]')!;
    readMore.href = path;
    readMore.hidden = !truncated;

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
    if (references.length) {
      const preview = row.querySelector<HTMLElement>('.memo-preview')!;
      for (const reference of references) {
        const link = renderReference(reference);
        preview.append(link);
        void hydrateReference(link, reference.id, signal);
      }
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
    const { body, images, attachments, references } = prepareMemoContent(memo, signal, true);
    const galleryItems = [
      ...images.map(galleryImageFromInline),
      ...attachments.map(galleryImageFromAttachment),
    ].filter((item): item is GalleryImage => Boolean(item));
    removeInlineImages(images);
    const files = attachments.filter(attachment => !attachment.type.startsWith('image/'));
    const content = row.querySelector<HTMLElement>('.memo-content')!;
    const fileList = row.querySelector<HTMLUListElement>('.memo-attachments')!;
    const items = files.map(renderAttachment);
    content.replaceChildren(body);
    if (galleryItems.length) content.append(renderGallery(galleryItems));
    content.hidden = false;
    fileList.replaceChildren(...items);
    fileList.hidden = !items.length;
    for (const reference of references) {
      const link = renderReference(reference);
      content.append(link);
      void hydrateReference(link, reference.id, signal);
    }
    row.querySelector<HTMLElement>('.memo-preview')!.hidden = true;
    row.dataset.full = '';
    page!.setAttribute('data-detail-ready', '');
    markSelection();
    const source = page!.querySelector<HTMLAnchorElement>('[data-memos-source]')!;
    source.href = originalUrl(id);
    source.querySelector('span')!.textContent = 'Memos 原文';
    const path = discussionPath(id);
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')!.href = new URL(path, siteUrl).href;
    const comments = commentTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
    comments.dataset.commentPath = path;
    detailContent.replaceChildren(comments);
    detailStatus.textContent = '';
    detailStatus.hidden = true;
    if (detailSkeleton) detailSkeleton.hidden = true;
    mountComments(signal, comments);
    // Only a confirmed public memo can contribute an id to the pageview URL.
    mountAnalytics(signal, path);
    hydrateUmamiStats(signal, row);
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
    markSelection();
    hydrateUmamiStats(signal, list);
  }

  async function loadList() {
    if (loading || (state.loaded && !state.token)) return;
    loading = true;
    const initial = !state.loaded && state.ids.size === 0;
    if (listSkeleton) listSkeleton.hidden = !initial;
    if (initial) {
      listStatus.hidden = false;
      listStatus.textContent = '正在读取动态…';
    } else {
      listStatus.hidden = true;
      listStatus.textContent = '';
    }
    try {
      const requestedToken = state.token;
      const { memos, nextPageToken } = await listPublicMemos(null, requestedToken, signal);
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
      state.token = nextPageToken && nextPageToken !== requestedToken ? nextPageToken : '';
      retryAfter = 0;
      listReady();
    } catch {
      if (signal.aborted) return;
      listStatus.hidden = false;
      listStatus.textContent = '暂时无法读取动态列表，继续下滑重试。';
      retryAfter = Date.now() + 3000;
    } finally {
      if (listSkeleton) listSkeleton.hidden = true;
      loading = false;
      if (!signal.aborted && selected === null) requestAnimationFrame(maybeLoadMore);
    }
  }

  function maybeLoadMore() {
    if (signal.aborted || selected !== null || loading || (state.loaded && !state.token)) return;
    if (Date.now() < retryAfter) return;
    if (feed.getBoundingClientRect().bottom <= innerHeight + 600) void loadList();
  }

  if (!state.author) void getMemoAuthor(signal).then(author => {
    if (signal.aborted) return;
    state.author = author;
    page.querySelectorAll('.memo-byline').forEach(node => applyAuthor(node, author));
  }).catch(() => { /* The memo's creator name is still shown when the public profile is unavailable. */ });
  for (const row of list.querySelectorAll<HTMLElement>('[data-detail-only]')) {
    if (row.dataset.id !== selected) row.remove();
  }
  list.addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    const entry = target.closest<HTMLElement>('.memo-entry:not([data-active])');
    const link = entry?.querySelector<HTMLAnchorElement>('[data-memo-discussion]');
    if (link) link.click();
  }, { signal });
  window.addEventListener('scroll', maybeLoadMore, { passive: true, signal });
  window.addEventListener('resize', maybeLoadMore, { passive: true, signal });
  retry.addEventListener('click', loadDetail, { signal });
  markSelection();
  if (selected !== null) void loadDetail();
  else mountAnalytics(signal);
  if (state.loaded) listReady();
  else if (selected === null) void loadList();
  requestAnimationFrame(maybeLoadMore);
}
