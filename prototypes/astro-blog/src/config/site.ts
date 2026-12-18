export const siteUrl = 'https://www.kukie.cn/';
export const siteTitle = 'Kukie 的个人笔记';
export const siteKeywords = ['Kukie', '个人笔记', '博客', 'Cloudflare', 'CDN', '网络实践', '技术随笔'];
export const defaultOgImage = '/app-icon-512.png';
export const themeColors = { light: '#f2f5f8', dark: '#0e0e0e' };
export const isPublished = import.meta.env.PUBLIC_SITE_RELEASE === '1';
export const indexPages = ['/', '/posts/', '/archives/', '/categories/', '/memos/', '/links/', '/about/', '/status/', '/privacy/'];

export function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]!);
}
