import { getPosts, postUrl } from '../lib/posts';
import { escapeXml, siteDescription, siteTitle, siteUrl } from '../config/site';

export async function GET() {
  const posts = await getPosts();
  const items = posts.map(post => {
    const url = escapeXml(new URL(postUrl(post), siteUrl).href);
    const categories = post.data.categories.map(category => `<category>${escapeXml(category)}</category>`).join('');
    return `<item><title>${escapeXml(post.data.title)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${post.data.date.toUTCString()}</pubDate>${categories}<description>${escapeXml(post.data.description)}</description></item>`;
  }).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${escapeXml(siteTitle)}</title><link>${siteUrl}</link><atom:link rel="self" type="application/rss+xml" href="${escapeXml(new URL('index.xml', siteUrl).href)}"/><description>${escapeXml(siteDescription)}</description><language>zh-CN</language><lastBuildDate>${new Date(posts[0]?.data.date ?? Date.now()).toUTCString()}</lastBuildDate>${items}</channel></rss>`, {
    headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' }
  });
}
