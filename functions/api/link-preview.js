import { json } from '../_lib/json.js';

const maxBodyBytes = 512 * 1024;
const timeoutMs = 6000;
const cacheSeconds = 60 * 60 * 6;
const cacheVersion = '3';
// Previewing must only reach public pages: private networks and loopback are never fetched.
const blockedHosts = /^(?:localhost|.*\.localhost|.*\.local|metadata\.google\.internal|0\.0\.0\.0)$/i;

function privateAddress(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (blockedHosts.test(host)) return true;
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 0 || first === 10 || first === 127 || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
    || (first === 100 && second >= 64 && second <= 127) || first >= 224;
}

function meta(html, keys) {
  for (const key of keys) {
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i'),
    ];
    for (const pattern of patterns) {
      const value = html.match(pattern)?.[1];
      if (value) return value.replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

function linkHref(html, rel) {
  const patterns = [
    new RegExp(`<link[^>]+rel=["'][^"']*\\b${rel}\\b[^"']*["'][^>]*href=["']([^"']+)["']`, 'i'),
    new RegExp(`<link[^>]+href=["']([^"']+)["'][^>]*rel=["'][^"']*\\b${rel}\\b[^"']*["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const value = html.match(pattern)?.[1];
    if (value) return value.replace(/\s+/g, ' ').trim();
  }
  return '';
}

function decodeEntities(value) {
  return value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function absoluteUrl(value, base) {
  if (!value) return '';
  try {
    const url = new URL(decodeEntities(value), base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

function imageUrl(value, base) {
  const resolved = absoluteUrl(value, base);
  if (!resolved) return '';
  try {
    const image = new URL(resolved);
    const page = new URL(base);
    if (image.href === page.href) return '';
    if (image.origin === page.origin && image.pathname === '/' && !image.search && !image.hash) return '';
    return image.href;
  } catch {
    return '';
  }
}

function previewFromHtml(html, url) {
  const head = html.slice(0, maxBodyBytes);
  const title = decodeEntities(meta(head, ['og:title', 'twitter:title']) || head.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim();
  const description = decodeEntities(meta(head, ['og:description', 'twitter:description', 'description'])).trim();
  const image = imageUrl(meta(head, ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src']), url);
  const icon = imageUrl(linkHref(head, 'apple-touch-icon') || linkHref(head, 'icon'), url);
  const siteName = decodeEntities(meta(head, ['og:site_name']) || '').trim();
  return { title: title.slice(0, 200), description: description.slice(0, 320), image, icon, siteName: siteName.slice(0, 80) };
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method !== 'GET') return json({ error: '仅支持 GET 请求。' }, 405, { Allow: 'GET' });
  const target = URL.parse(new URL(request.url).searchParams.get('url') ?? '');
  if (!target || (target.protocol !== 'https:' && target.protocol !== 'http:') || target.username || target.password) {
    return json({ error: '链接地址无效。' }, 400);
  }
  if (privateAddress(target)) return json({ error: '该链接不支持预览。' }, 400);

  const cache = globalThis.caches?.default;
  const key = new URL('/api/link-preview', request.url);
  key.searchParams.set('url', target.href);
  key.searchParams.set('v', cacheVersion);
  const cached = await cache?.match(key.href).catch(() => undefined);
  if (cached) return cached;

  try {
    const upstream = await fetch(target, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'KukieLinkPreview/1.0 (+https://www.kukie.cn/)',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return json({ error: '无法读取该链接。' }, 502);
    }
    const reader = upstream.body?.getReader();
    if (!reader) return json({ error: '该链接没有返回内容。' }, 502);
    const decoder = new TextDecoder('utf-8');
    let size = 0;
    let html = '';
    try {
      while (size < maxBodyBytes) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (/<\/head>/i.test(html)) break;
      }
      html += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const finalUrl = upstream.url || target.href;
    const preview = previewFromHtml(html, finalUrl);
    if (!preview.title && !preview.description) return json({ error: '该链接没有可预览的信息。' }, 422, { 'Cache-Control': 'no-store' });
    return json({ ...preview, url: finalUrl }, 200, {
      'Cache-Control': `public, max-age=${cacheSeconds}`,
    });
  } catch (error) {
    return json({ error: error.name === 'TimeoutError' ? '读取链接超时。' : '暂时无法预览该链接。' }, 504, { 'Cache-Control': 'no-store' });
  }
}
