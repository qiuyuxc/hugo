import backup from '../../assets/qq-avatar.jpg?inline';
import { authorAvatar } from '../../config/author';

// QQ's image host does not allow canvas export. Publish the avatar on our own origin.
export async function GET() {
  try {
    const url = new URL(authorAvatar);
    if (url.hostname === 'q2.qlogo.cn') url.searchParams.set('spec', '160');
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (response.ok && response.headers.get('content-type')?.startsWith('image/jpeg')) {
      return new Response(await response.arrayBuffer(), { headers: { 'Content-Type': 'image/jpeg' } });
    }
  } catch {
    // Offline builds can still use the last saved QQ portrait.
  }
  return fetch(backup);
}
