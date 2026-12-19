import { getPosts, postUrl } from '../lib/posts';
import { escapeXml, indexPages, siteUrl } from '../config/site';

export async function GET() {
  const posts = await getPosts();
  const priority: Record<string, number> = { '/': 1, '/posts/': .9, '/memos/': .8, '/archives/': .6, '/categories/': .6 };
  const pages = [...indexPages.map(path => ({ path, date: undefined as Date | undefined })),
    ...posts.map(post => ({ path: postUrl(post), date: post.data.date }))];
  const entries = pages.map(({ path, date }) => {
    const weight = priority[path] ?? .7;
    return `<url><loc>${escapeXml(new URL(path, siteUrl).href)}</loc>${date ? `<lastmod>${date.toISOString()}</lastmod>` : ''}<changefreq>${date ? 'monthly' : 'weekly'}</changefreq><priority>${weight.toFixed(1)}</priority></url>`;
  }).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' }
  });
}
