import { siteUrl } from '../config/site';

const siteOrigin = new URL(siteUrl).origin;
const trustedHost = /(?:^|\.)kukie\.cn$/i;
const ignoredSchemes = /^(?:mailto|tel|javascript|data|blob):/i;
const externalAnchor = /<a\b([^>]*\bhref=)(["'])((?:https?:)?\/\/[^"']+)\2([^>]*)>/gi;

export function jumpUrlFor(target: string) {
  return `/go/?${new URLSearchParams({ url: target })}`;
}

export function externalTarget(value: string, base = siteUrl) {
  if (!value) return;
  try {
    const target = new URL(value, base);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return;
    if (target.origin === siteOrigin || trustedHost.test(target.hostname)) return;
    if (base) {
      try {
        if (target.origin === new URL(base).origin) return;
      } catch {}
    }
    return target.href;
  } catch {
    return;
  }
}

function rewriteAnchor(anchor: HTMLAnchorElement) {
  if (anchor.hasAttribute('data-no-jump') || anchor.closest('[data-jump-page]')) return;
  const raw = anchor.getAttribute('href')?.trim();
  if (!raw || raw.startsWith('#') || raw.startsWith('?') || (raw.startsWith('/') && !raw.startsWith('//'))) return;
  if (ignoredSchemes.test(raw)) return;
  const target = externalTarget(raw, location.href);
  if (!target) return;
  anchor.dataset.targetUrl = target;
  anchor.setAttribute('href', jumpUrlFor(target));
}

export function rewriteExternalLinks(root: ParentNode | HTMLAnchorElement = document) {
  if (root instanceof HTMLAnchorElement) {
    rewriteAnchor(root);
    return;
  }
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(rewriteAnchor);
}

export function mountExternalLinks(signal: AbortSignal) {
  rewriteExternalLinks(document);
  if (!('MutationObserver' in window)) return;
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target instanceof HTMLAnchorElement) rewriteAnchor(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node instanceof Element) rewriteExternalLinks(node);
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['href'],
  });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

function decodeAttribute(value: string) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

export function rewriteExternalHtml(html: string) {
  return html.replace(externalAnchor, (tag, before, quote, href, after) => {
    if (/\bdata-no-jump\b/i.test(tag)) return tag;
    const target = externalTarget(decodeAttribute(href), siteUrl);
    if (!target) return tag;
    return `<a${before}${quote}${jumpUrlFor(target)}${quote}${after}>`;
  });
}
