import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parse } from 'smol-toml';

const output = new URL('../../../public/', import.meta.url);
const read = path => readFile(new URL(path, output), 'utf8');
for (const generated of ['content-assets.mjs', 'content-modules.mjs', 'data-store.json']) {
  assert.ok(!existsSync(new URL(generated, output)), `Astro's content cache was copied into public/: ${generated}`);
}
const home = await read('index.html');
assert.match(home, /<h1 id="home-heading">Kukie 的个人笔记<\/h1>/);
assert.match(home, /class="profile-avatar"[^>]+href="\/about\/"/);
assert.match(home, /<img\b[^>]*src="https:\/\/q2\.qlogo\.cn\/headimg_dl\?[^\"]+"[^>]*data-avatar-fallback="\/hero\/avatar\.jpg"/);
assert.match(home, /class="navigation-mobile-links"/);
assert.match(home, /href="\/memos\/"/);
assert.doesNotMatch(home, /折腾不止|记录不息|\/hero\/hero-1\.jpg|id="site-opening"/);
assert.doesNotMatch(home, /name="generator" content="Hugo|preview-badge|Astro 设计预览/);
assert.match(home, /name="robots" content="index, follow"/);
assert.match(home, /rel="canonical" href="https:\/\/www\.kukie\.cn\/"/);
assert.doesNotMatch(home, /data-umami|api-umami|um\.kukie\.cn|stat-cluster|stat-item|stat-num/);
assert.match(await read('status/index.html'), /data-status-page/);
const memosPage = await read('memos/index.html');
assert.doesNotMatch(memosPage, /data-umami|api-umami|um\.kukie\.cn|stat-cluster|stat-item|stat-num/);
const memoEntry = memosPage.match(/<template\b[^>]*data-memo-entry[^>]*>([\s\S]*?)<\/template>/)?.[1];
assert.ok(memoEntry, 'The feed contains its own post template');
assert.match(memoEntry, /class="prose memo-content"/);
assert.match(memoEntry, /class="memo-attachments"/);
assert.match(memosPage, /<a\b[^>]*data-memo-discussion[^>]*aria-label="查看动态详情"/);
assert.doesNotMatch(memosPage, /data-memos-load|加载更多/, 'The memo feed must load automatically instead of showing a load-more button');
const memoAvatar = memosPage.match(/<img\b[^>]*class="memo-avatar"[^>]*>/)?.[0];
assert.ok(memoAvatar);
assert.doesNotMatch(memoAvatar, /\b(?:src|data-fallback)=/);
for (const path of ['archives', 'categories', 'links', 'memos', 'status', 'about', 'search']) {
  assert.match(await read(`${path}/index.html`), /<h1\b[^>]*class="sr-only"/, `Navigation page heading: ${path}`);
}
const feedback = await read('feedback/index.html');
assert.match(feedback, /<h1\b[^>]*class="content-title"[^>]*>问题反馈<\/h1>/);
const feedbackForm = feedback.match(/<form\b[^>]*data-feedback-form[^>]*>[\s\S]*?<\/form>/)?.[0];
assert.ok(feedbackForm, 'Published feedback page contains its form');
assert.match(feedbackForm, /<form\b[^>]*\bnovalidate\b/);
assert.match(feedbackForm, /\bdata-feedback-verification\b/);
assert.equal([...feedbackForm.matchAll(/<input\b[^>]*type="radio"[^>]*name="type"/g)].length, 4);
assert.doesNotMatch(feedbackForm, /<select\b/);
const submitButton = feedbackForm.match(/<button\b[^>]*>/)?.[0];
assert.ok(submitButton, 'Feedback form contains a submit button');
assert.deepEqual([...submitButton.matchAll(/\btype="([^"]+)"/g)].map(match => match[1]), ['submit']);
const appPage = await read('app/index.html');
assert.match(appPage, /<h1\b[^>]*>Kukie 笔记<\/h1>/);
assert.match(appPage, /查看 GitHub 发布页|下载 Android 安装包/);
assert.match(await read('404.html'), /name="robots" content="noindex, nofollow"/);
assert.match(await read('robots.txt'), /Allow: \/[\s\S]*Sitemap: https:\/\/www\.kukie\.cn\/sitemap.xml/);

const sitemap = await read('sitemap.xml');
const locations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]));
const config = parse(await readFile(new URL('../../../hugo.toml', import.meta.url), 'utf8'));
const privacyEnabled = config.params?.privacy?.enable === true;
const footer = home.match(/<footer\b[^>]*class="site-footer\b[\s\S]*?<\/footer>/)?.[0];
assert.ok(footer);
assert.match(footer, /href="\/app\/"/);
assert.ok(locations.some(url => url.pathname === '/app/'));
assert.equal(footer.includes('data-open-consent'), privacyEnabled);
assert.equal(footer.includes('href="/privacy/"'), privacyEnabled);
assert.equal(home.includes('data-consent-banner'), privacyEnabled);
assert.equal(home.includes('data-consent-dialog'), privacyEnabled);
assert.equal(memosPage.includes('data-comment-consent'), privacyEnabled);
for (const page of ['privacy', 'cookies']) {
  assert.equal(existsSync(new URL(`${page}/index.html`, output)), privacyEnabled);
  assert.equal(locations.some(url => url.pathname === `/${page}/`), privacyEnabled);
}
if (privacyEnabled) {
  const statement = (await read('privacy/index.html')).match(/<main\b[\s\S]*?<\/main>/)?.[0];
  assert.ok(statement);
  assert.match(statement, /href="\/cookies\/"/);
  assert.doesNotMatch(statement, /data-open-consent|data-consent-summary|data-umami|api-umami|um\.kukie\.cn|访问统计|浏览量|访客数/);
  const cookiesPage = await read('cookies/index.html');
  assert.match(cookiesPage, /data-consent-summary/);
  assert.doesNotMatch(cookiesPage, /data-consent-analytics|data-umami|api-umami|um\.kukie\.cn|Umami|访问统计|浏览量|访客数/);
}
assert.ok(locations.some(url => url.pathname === '/memos/'));
assert.ok(locations.length > 5, 'Sitemap contains actual article routes');
for (const location of locations) {
  assert.equal(location.origin, 'https://www.kukie.cn');
  assert.ok(existsSync(new URL(`${decodeURIComponent(location.pathname).slice(1)}index.html`, output)), location.href);
}
const feed = await read('index.xml');
const articles = locations.filter(url => url.pathname.startsWith('/posts/') && url.pathname !== '/posts/');
assert.equal([...feed.matchAll(/<item>/g)].length, articles.length);
const catalog = JSON.parse(await read('api/posts.json'));
assert.equal(catalog.version, 1);
assert.deepEqual(catalog.comments, { endpoint: config.params?.twikoo?.envId?.trim() ?? '', requireConsent: privacyEnabled });
assert.deepEqual(catalog.posts.map(post => post.path).sort(), articles.map(url => decodeURIComponent(url.pathname)).sort());
for (const post of catalog.posts) {
  assert.ok(!('body' in post));
  assert.equal(post.detail, `/api${post.path.slice(0, -1)}.json`, `Android article path for ${post.path}`);
  const detail = JSON.parse(await read(post.detail.slice(1)));
  assert.equal(detail.path, post.path);
  assert.equal(createHash('sha256').update(detail.body).digest('hex'), post.revision);
}
assert.ok(existsSync(new URL('kukie-sw.js', output)), 'Production output includes the service worker');
const routes = JSON.parse(await read('_routes.json'));
assert.ok(routes.include.includes('/api/link-preview'), 'Pages routes must expose the link preview function');

const redirects = new Map((await read('_redirects')).trim().split('\n').map(line => {
  const [from, to, status] = line.split(/\s+/);
  assert.equal(status, '301');
  assert.ok(from.startsWith('/') && to.startsWith('/') && !to.startsWith('//'));
  return [from, to];
}));
const legacy = JSON.parse(await readFile(new URL('./fixtures/legacy-paths.json', import.meta.url), 'utf8'));
for (const path of legacy) {
  const file = `${decodeURIComponent(path).slice(1)}index.html`;
  assert.ok(existsSync(new URL(file, output)) || redirects.has(path), `Missing previous public route: ${path}`);
}
for (const destination of redirects.values()) {
  const url = new URL(destination, 'https://www.kukie.cn');
  assert.ok(existsSync(new URL(`${decodeURIComponent(url.pathname).slice(1)}index.html`, output)), destination);
}
console.log(JSON.stringify({ result: 'PASS', output: 'public/', sitemapPages: locations.length, legacyPaths: legacy.length, redirects: redirects.size }));
