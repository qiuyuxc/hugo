import { privacyEnabled } from './consent';

export const siteUrl = 'https://www.kukie.cn/';
export const siteTitle = 'Kukie 的个人笔记';
export const siteTagline = '写 Cloudflare、CDN、网络实践，也收集生活里的小小发现。';
export const siteDescription = 'Kukie 的个人笔记：记录 Cloudflare、CDN、网络实践与开源项目，也收藏生活里的小小发现。';
export const siteKeywords = ['Kukie', '个人笔记', '博客', 'Cloudflare', 'CDN', '网络实践', '技术随笔'];
export const defaultOgImage = '/app-icon-512.png';
export const ogImageWidth = 512;
export const ogImageHeight = 512;
/** Only the shared square icon has fixed dimensions; article covers keep their own aspect ratios. */
export function ogImageMeta(image: string) {
  const extension = /\.(\w+)(?:$|\?)/.exec(image.split('/').pop() || '')?.[1]?.toLowerCase();
  const type = extension === 'webp' ? 'image/webp' : extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : 'image/png';
  return image === defaultOgImage
    ? { type, width: ogImageWidth, height: ogImageHeight }
    : { type };
}
export const authorName = 'Kukie';
export const authorUrl = 'https://www.kukie.cn/about/';
export const twitterHandle = '@type279222';
export const themeColors = { light: '#f2f5f8', dark: '#0e0e0e' };
export const isPublished = import.meta.env.PUBLIC_SITE_RELEASE === '1';
export const indexPages = [
  '/', '/posts/', '/archives/', '/categories/', '/memos/', '/links/', '/about/', '/status/', '/app/',
  ...(privacyEnabled ? ['/privacy/', '/cookies/'] : []),
];

/** Theme preference values stored in `localStorage` under `themeStorageKey`. */
export const themeStorageKey = 'kukie-theme';
export const themeModes = ['system', 'light', 'dark'] as const;
export type ThemeMode = typeof themeModes[number];

/** Parse a stored theme value, treating the legacy `light`/`dark` keys as an explicit choice. */
export function parseThemeMode(value: string | null | undefined): ThemeMode {
  return themeModes.find(mode => mode === value) ?? 'system';
}

export function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]!);
}
