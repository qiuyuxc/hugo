let twikooStyle: HTMLStyleElement | null = null;

export function mountComments(signal: AbortSignal, section = document.querySelector<HTMLElement>('[data-comments]:not([data-comment-path])')) {
  if (signal.aborted || !section) return;
  const mount = section.querySelector<HTMLElement>('[data-comment-mount]')!;
  const status = section.querySelector<HTMLElement>('[data-comment-status]')!;
  const skeleton = section.querySelector<HTMLElement>('[data-comment-skeleton]');
  const retry = section.querySelector<HTMLButtonElement>('[data-retry-comments]')!;
  const envId = section.dataset.commentEnv ?? '';
  if (!envId) {
    status.textContent = '评论服务尚未配置。';
    return;
  }
  const path = section.dataset.commentPath || location.pathname;
  const href = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;

  async function load() {
    status.hidden = true;
    status.textContent = '正在加载评论…';
    if (skeleton) skeleton.hidden = false;
    retry.hidden = true;
    try {
      const { init } = await import('./twikoo-client');
      twikooStyle ??= document.querySelector('style[data-twikoo]');
      if (signal.aborted || !mount.isConnected) return;
      // Astro replaces the head on navigation. Twikoo injects its stylesheet once.
      if (twikooStyle && !twikooStyle.isConnected) document.head.append(twikooStyle);
      await init({ el: mount, envId, path, href, lang: document.documentElement.lang });
      if (!signal.aborted) {
        status.hidden = true;
        if (skeleton) skeleton.hidden = true;
      }
    } catch {
      if (signal.aborted) return;
      if (skeleton) skeleton.hidden = true;
      status.hidden = false;
      status.textContent = navigator.onLine ? '评论暂时无法加载，请重试。' : '当前离线，联网后可以重新加载评论。';
      retry.hidden = false;
    }
  }

  retry.addEventListener('click', () => { void load(); }, { signal });
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    if (!signal.aborted) void load();
  }, { rootMargin: '300px' });
  observer.observe(section);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}
