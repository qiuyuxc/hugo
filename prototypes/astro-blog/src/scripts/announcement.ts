import { rewriteExternalLinks } from '../lib/external-links';

const dismissalKey = 'kukie-announcement-dismissed';
let shownThisVisit = false;
let cachedNotice: Notice | undefined;

interface Notice { badge: string; text: string; link: string; }

function readNotice(value: unknown): Notice | undefined {
  if (!value || typeof value !== 'object') return;
  const notice = value as Record<string, unknown>;
  if (notice.enabled === false || typeof notice.text !== 'string' || !notice.text.trim()) return;
  let link = '';
  if (typeof notice.link === 'string' && notice.link.trim()) {
    try {
      const url = new URL(notice.link.trim(), location.origin);
      if (['http:', 'https:'].includes(url.protocol)) link = url.href;
    } catch {}
  }
  return {
    badge: typeof notice.badge === 'string' && notice.badge.trim() || '站点公告',
    text: notice.text.trim().replace(/\r\n?/g, '\n'),
    link,
  };
}

function noticeIdentity(notice: Notice) {
  // Only visible content defines a notice; remote timestamps and response headers may change independently.
  return JSON.stringify([notice.badge, notice.text, notice.link]);
}

function suppressed(notice: Notice) {
  try { return localStorage.getItem(dismissalKey) === noticeIdentity(notice); } catch { return false; }
}

export function mountAnnouncement(signal: AbortSignal) {
  const dialog = document.querySelector<HTMLDialogElement>('#announcement-dialog');
  if (!dialog) return;
  const content = dialog.querySelector<HTMLElement>('[data-announcement-content]')!;
  const link = dialog.querySelector<HTMLAnchorElement>('[data-announcement-link]')!;
  const checkbox = dialog.querySelector<HTMLInputElement>('#announcement-remember')!;
  const body = dialog.querySelector<HTMLElement>('[data-announcement-body]')!;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let revealTimer = 0;
  let closeTimer = 0;
  let requesting = false;
  let manualRequested = false;
  let returnFocus: HTMLElement | null = null;
  let pendingNotice: { notice?: Notice; message: string } | undefined;
  let displayedNotice: Notice | undefined;
  function reveal() {
    clearTimeout(revealTimer);
    if (signal.aborted || !dialog?.open || dialog.dataset.state !== 'intro') return;
    dialog.dataset.state = 'ready';
    body.inert = false;
    body.removeAttribute('aria-hidden');
    body.setAttribute('aria-busy', 'false');
  }
  function show(notice?: Notice, message = '暂时没有可显示的公告，稍后再来看看。') {
    if (signal.aborted || !dialog?.isConnected || dialog.open) return;
    if (document.hidden) {
      pendingNotice = { notice, message };
      return;
    }
    if (document.querySelector('dialog[open]:not(#announcement-dialog)')) {
      pendingNotice = { notice, message };
      return;
    }
    displayedNotice = notice;
    content.textContent = notice?.text || message;
    dialog.querySelector('#announcement-title')!.textContent = notice?.badge || '站点公告';
    link.hidden = true;
    if (notice?.link) {
      link.href = notice.link;
      link.hidden = false;
      rewriteExternalLinks(link);
    }
    checkbox.checked = Boolean(notice && suppressed(notice));
    checkbox.disabled = !notice;
    shownThisVisit = true;
    returnFocus = document.activeElement as HTMLElement;
    dialog.dataset.state = 'intro';
    body.inert = true;
    body.setAttribute('aria-hidden', 'true');
    body.setAttribute('aria-busy', 'true');
    dialog.showModal();
    document.documentElement.classList.add('announcement-open');
    if (reducedMotion.matches) reveal();
    else revealTimer = window.setTimeout(reveal, 720);
  }
  function finishClose() {
    clearTimeout(closeTimer);
    dialog!.close();
    delete dialog!.dataset.state;
    document.documentElement.classList.remove('announcement-open');
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }
  function dismiss() {
    if (!dialog!.open || dialog!.dataset.state === 'closing') return;
    clearTimeout(revealTimer);
    try {
      if (displayedNotice) {
        if (checkbox.checked) localStorage.setItem(dismissalKey, noticeIdentity(displayedNotice));
        else if (suppressed(displayedNotice)) localStorage.removeItem(dismissalKey);
      }
    } catch {}
    if (reducedMotion.matches) finishClose();
    else {
      dialog!.dataset.state = 'closing';
      // The timeout also releases the modal if an animation is interrupted.
      closeTimer = window.setTimeout(finishClose, 240);
    }
  }
  function showIfAllowed(notice: Notice, manual: boolean) {
    if (!manual && suppressed(notice)) shownThisVisit = true;
    else show(notice);
  }
  async function load(manual = false) {
    if (requesting) { manualRequested ||= manual; return; }
    if (!manual && shownThisVisit) return;
    if (cachedNotice && !manual) { showIfAllowed(cachedNotice, false); return; }
    if (!dialog!.dataset.endpoint) { if (manual) show(); return; }
    requesting = true;
    manualRequested = manual;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, Number(dialog!.dataset.timeout) || 5000);
    try {
      const response = await fetch(dialog!.dataset.endpoint, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
      if (!response.ok) throw new Error('Notice unavailable');
      const notice = readNotice(await response.json());
      if (signal.aborted) return;
      cachedNotice = notice;
      if (notice) {
        showIfAllowed(notice, manualRequested);
      } else if (manualRequested) show();
      else shownThisVisit = true;
    } catch {
      if (manualRequested && !signal.aborted) show(undefined, '暂时无法获取公告，请检查网络后重试。');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      requesting = false;
      manualRequested = false;
    }
  }
  for (const button of dialog.querySelectorAll('[data-dismiss-announcement]')) button.addEventListener('click', dismiss, { signal });
  dialog.addEventListener('animationend', event => {
    if (event.target === dialog && event.animationName === 'notice-close' && dialog.dataset.state === 'closing') finishClose();
  }, { signal });
  reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    if (dialog.dataset.state === 'closing') finishClose();
    else reveal();
  }, { signal });
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); }, { signal });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
  }, { signal });
  document.querySelector('[data-open-announcement]')?.addEventListener('click', () => {
    const menu = document.querySelector<HTMLDetailsElement>('#navigation-more');
    if (menu) menu.open = false;
    void load(true);
  }, { signal });
  document.addEventListener('kukie:consent-dialog-open', () => {
    if (dialog.open) dismiss();
  }, { signal });
  document.addEventListener('close', event => {
    if (event.target instanceof HTMLDialogElement && event.target.id !== 'announcement-dialog') flushWaitingNotice();
  }, { capture: true, signal });
  function flushWaitingNotice() {
    if (!pendingNotice || signal.aborted || document.hidden || document.querySelector('dialog[open]:not(#announcement-dialog)')) return;
    const { notice, message } = pendingNotice;
    pendingNotice = undefined;
    show(notice, message);
  }
  document.addEventListener('visibilitychange', flushWaitingNotice, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(revealTimer);
    clearTimeout(closeTimer);
    dialog.close();
    document.documentElement.classList.remove('announcement-open');
  }, { once: true });
  void load();
}
