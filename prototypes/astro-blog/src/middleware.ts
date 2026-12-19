import { defineMiddleware } from 'astro:middleware';
import { rewriteExternalHtml } from './lib/external-links';

const externalScriptTag = /<script\b(?![^>]*\b(?:async|defer)\b)(?=[^>]*\bsrc=)/gi;
const imgTag = /<img\b[^>]*>/gi;

function ensureImgAlt(tag: string, pageTitle = '') {
  if (/\balt="[^"]+"/i.test(tag) || /\balt='[^']+'/i.test(tag)) return tag;
  const label = pageTitle ? `${pageTitle}示意图` : '文章配图';
  if (/\balt=(?:""|'')/i.test(tag)) return tag.replace(/\balt=(?:""|'')/i, `alt="${label}"`);
  if (/\balt(?=\s|>|\/)/i.test(tag)) return tag.replace(/\balt(?=\s|>|\/)/i, `alt="${label}"`);
  return tag.replace(/^<img\b/i, `<img alt="${label}"`);
}

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) return response;

  const html = await response.text();
  const pageTitle = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1]?.replace(/\s*·\s*Kukie 的个人笔记$/, '') ?? '';
  const updated = rewriteExternalHtml(html
    .replace(externalScriptTag, '<script defer')
    .replace(imgTag, tag => ensureImgAlt(tag, pageTitle)));
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(updated, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
});
