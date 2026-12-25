import { siteUrl } from './site';
import { siteParams } from './hugo';

// Both values end up in public HTML. Preserve root-relative paths on preview hosts.
function publicUrl(value?: string): string {
  const raw = value?.trim();
  if (!raw) return '';
  try {
    const url = new URL(raw, siteUrl);
    if (url.username || url.password) return '';
    if (/^\/(?![\\/])/.test(raw) && url.origin === new URL(siteUrl).origin) return raw;
    if (/^https:\/\//i.test(raw)) return url.href;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.href;
  } catch {}
  return '';
}

export const appDownloadUrl = publicUrl(import.meta.env.PUBLIC_APP_DOWNLOAD_URL);
const notice = siteParams.appNotice as { enable?: boolean; timeoutMs?: number } | undefined;
export const appNotice = {
  enable: notice?.enable === true && !/^(0|false)$/i.test(import.meta.env.PUBLIC_APP_NOTICE_ENABLED?.trim() ?? ''),
  endpoint: publicUrl(import.meta.env.PUBLIC_APP_NOTICE_URL),
  timeoutMs: notice?.timeoutMs || 5000,
};
