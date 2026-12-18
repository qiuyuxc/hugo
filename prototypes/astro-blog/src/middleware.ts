import { defineMiddleware } from 'astro:middleware';

const externalScriptTag = /<script\b(?![^>]*\b(?:async|defer)\b)(?=[^>]*\bsrc=)/gi;
const imgTag = /<img\b[^>]*>/gi;

function ensureImgAlt(tag: string) {
  if (/\balt="[^"]+"/i.test(tag) || /\balt='[^']+'/i.test(tag)) return tag;
  if (/\balt=(?:""|'')/i.test(tag)) return tag.replace(/\balt=(?:""|'')/i, 'alt="文章配图"');
  if (/\balt(?=\s|>|\/)/i.test(tag)) return tag.replace(/\balt(?=\s|>|\/)/i, 'alt="文章配图"');
  return tag.replace(/^<img\b/i, '<img alt="文章配图"');
}

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) return response;

  const html = await response.text();
  const updated = html
    .replace(externalScriptTag, '<script defer')
    .replace(imgTag, ensureImgAlt);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(updated, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});
