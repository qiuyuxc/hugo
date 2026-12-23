import { consentChangeEvent, privacyEnabled, readOptionalConsent, saveConsent } from '../config/consent';

let twikooStyle: HTMLStyleElement | null = null;

export function mountComments(signal: AbortSignal, section = document.querySelector<HTMLElement>('[data-comments]:not([data-comment-path])')) {
  if (signal.aborted || !section) return;
  const commentsSection = section;
  const mount = commentsSection.querySelector<HTMLElement>('[data-comment-mount]')!;
  const status = commentsSection.querySelector<HTMLElement>('[data-comment-status]')!;
  const skeleton = commentsSection.querySelector<HTMLElement>('[data-comment-skeleton]');
  const retry = commentsSection.querySelector<HTMLButtonElement>('[data-retry-comments]')!;
  const gate = commentsSection.querySelector<HTMLElement>('[data-comment-consent]');
  const envId = commentsSection.dataset.commentEnv ?? '';
  if (!envId) {
    if (gate) gate.hidden = true;
    status.hidden = false;
    status.textContent = '评论服务尚未配置。';
    return;
  }
  const path = commentsSection.dataset.commentPath || location.pathname;
  const href = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  let observer: IntersectionObserver | undefined;
  let loading = false;
  let loadToken = 0;

  function stopObserver() {
    observer?.disconnect();
    observer = undefined;
  }

  function showConsentGate() {
    loadToken += 1;
    loading = false;
    stopObserver();
    mount.replaceChildren();
    if (skeleton) skeleton.hidden = true;
    retry.hidden = true;
    status.hidden = true;
    status.textContent = '';
    if (gate) gate.hidden = false;
  }

  async function load() {
    if (signal.aborted || loading) return;
    if (!readOptionalConsent().comments) {
      showConsentGate();
      return;
    }
    const token = ++loadToken;
    const container = document.createElement('div');
    loading = true;
    if (gate) gate.hidden = true;
    status.hidden = true;
    status.textContent = '正在加载评论…';
    if (skeleton) skeleton.hidden = false;
    retry.hidden = true;
    mount.append(container);
    try {
      const { init } = await import('./twikoo-client');
      twikooStyle ??= document.querySelector('style[data-twikoo]');
      if (signal.aborted || token !== loadToken || !mount.isConnected || !readOptionalConsent().comments) {
        container.remove();
        return;
      }
      // Astro replaces the head on navigation. Twikoo injects its stylesheet once.
      if (twikooStyle && !twikooStyle.isConnected) document.head.append(twikooStyle);
      await init({ el: container, envId, path, href, lang: document.documentElement.lang });
      if (!signal.aborted && token === loadToken && readOptionalConsent().comments && container.isConnected) {
        status.hidden = true;
        status.textContent = '';
        if (skeleton) skeleton.hidden = true;
      } else {
        container.remove();
      }
    } catch {
      container.remove();
      if (signal.aborted || token !== loadToken) return;
      if (!readOptionalConsent().comments) {
        showConsentGate();
        return;
      }
      if (skeleton) skeleton.hidden = true;
      status.hidden = false;
      status.textContent = navigator.onLine ? '评论暂时无法加载，请重试。' : '当前离线，联网后可以重新加载评论。';
      retry.hidden = false;
    } finally {
      if (token === loadToken) loading = false;
    }
  }

  function startObserver() {
    if (signal.aborted || observer || mount.childElementCount || !readOptionalConsent().comments) return;
    observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      stopObserver();
      if (!signal.aborted) void load();
    }, { rootMargin: '300px' });
    observer.observe(commentsSection);
  }

  if (privacyEnabled) {
    commentsSection.querySelector('[data-enable-comments]')?.addEventListener('click', () => {
      saveConsent({ comments: true });
    }, { signal });
  }
  retry.addEventListener('click', () => { void load(); }, { signal });
  document.addEventListener(consentChangeEvent, () => {
    if (signal.aborted || !commentsSection.isConnected) return;
    if (readOptionalConsent().comments) {
      if (gate) gate.hidden = true;
      startObserver();
    } else {
      showConsentGate();
    }
  }, { signal });

  if (readOptionalConsent().comments) {
    if (gate) gate.hidden = true;
    startObserver();
  } else {
    showConsentGate();
  }
  signal.addEventListener('abort', stopObserver, { once: true });
}
