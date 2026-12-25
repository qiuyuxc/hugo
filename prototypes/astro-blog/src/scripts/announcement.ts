import { rewriteExternalLinks } from '../lib/external-links';
import { consentChangeEvent } from '../config/consent';

interface Notice { badge: string; text: string; link: string; }
interface NoticeState { dismissalKey: string; shownThisVisit: boolean; }

const siteNotice: NoticeState = { dismissalKey: 'kukie-announcement-dismissed', shownThisVisit: false };
const appNotice: NoticeState = { dismissalKey: 'kukie-app-notice-dismissed', shownThisVisit: false };

function readNotice(value: unknown, defaultTitle: string, allowLink: boolean): Notice | undefined {
  if (!value || typeof value !== 'object') return;
  const notice = value as Record<string, unknown>;
  if (notice.enabled === false || typeof notice.text !== 'string' || !notice.text.trim()) return;
  let link = '';
  if (allowLink && typeof notice.link === 'string' && notice.link.trim()) {
    try {
      const url = new URL(notice.link.trim(), location.origin);
      if (['http:', 'https:'].includes(url.protocol)) link = url.href;
    } catch {}
  }
  return {
    badge: typeof notice.badge === 'string' && notice.badge.trim() || defaultTitle,
    text: notice.text.trim().replace(/\r\n?/g, '\n'),
    link,
  };
}

export async function mountAnnouncement(signal: AbortSignal) {
  // Give the existing site notice first use of the modal, even on slow connections.
  const site = document.querySelector<HTMLDialogElement>('#announcement-dialog');
  const app = document.querySelector<HTMLDialogElement>('#app-notice-dialog');
  if (site) await mountNotice(site, siteNotice, signal);
  if (app && !signal.aborted && !appNotice.shownThisVisit) await mountNotice(app, appNotice, signal);
}

function mountNotice(dialog: HTMLDialogElement, state: NoticeState, signal: AbortSignal) {
  const isApp = state === appNotice;
  const { dismissalKey } = state;
  const title = dialog.querySelector('h2')!;
  const defaultTitle = title.textContent!;
  const content = dialog.querySelector<HTMLElement>('[data-announcement-content]')!;
  const link = dialog.querySelector<HTMLAnchorElement>('[data-announcement-link]');
  const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const body = dialog.querySelector<HTMLElement>('[data-announcement-body]')!;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = isApp ? matchMedia('(min-width: 801px)') : null;
  let revealTimer = 0;
  let closeTimer = 0;
  let requesting = false;
  let manualRequested = false;
  let returnFocus: HTMLElement | null = null;
  let pendingNotice: { notice?: Notice; message: string } | undefined;
  let displayedNotice: Notice | undefined;
  function suppressed(notice: Notice) {
    try {
      const saved = localStorage.getItem(dismissalKey);
      if (!saved) return false;
      // Older App reminders also stored a details URL, which is no longer displayed.
      const [badge, text, url] = JSON.parse(saved);
      return badge === notice.badge && text === notice.text && (isApp || url === notice.link);
    } catch { return false; }
  }
  function savePreference() {
    if (!displayedNotice) return;
    try {
      if (checkbox.checked) {
        const { badge, text, link } = displayedNotice;
        localStorage.setItem(dismissalKey, JSON.stringify(isApp ? [badge, text] : [badge, text, link]));
      } else if (suppressed(displayedNotice)) localStorage.removeItem(dismissalKey);
    } catch {}
  }
  function openDialog() {
    if (desktop?.matches) {
      // A passive notification must not move focus away from the page.
      dialog.open = true;
      return;
    }
    returnFocus = document.activeElement as HTMLElement;
    dialog.showModal();
    document.documentElement.classList.add('announcement-open');
  }
  function closeDialog() {
    if (dialog.matches(':modal')) document.documentElement.classList.remove('announcement-open');
    dialog.close();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }
  function reveal() {
    clearTimeout(revealTimer);
    if (signal.aborted || !dialog.open || dialog.dataset.state !== 'intro') return;
    dialog.dataset.state = 'ready';
    body.inert = false;
    body.removeAttribute('aria-hidden');
    body.setAttribute('aria-busy', 'false');
  }
  function show(notice?: Notice, message = '暂时没有可显示的公告，稍后再来看看。') {
    if (signal.aborted || !dialog.isConnected || dialog.open) return;
    if (document.hidden || document.querySelector('dialog:modal') ||
        (isApp && document.querySelector('[data-consent-banner]:not([hidden])'))) {
      pendingNotice = { notice, message };
      return;
    }
    pendingNotice = undefined;
    displayedNotice = notice;
    content.textContent = notice?.text || message;
    title.textContent = notice?.badge || defaultTitle;
    if (link) link.hidden = !notice?.link;
    if (link && notice?.link) {
      link.href = notice.link;
      rewriteExternalLinks(link);
    }
    checkbox.checked = Boolean(notice && suppressed(notice));
    checkbox.disabled = !notice;
    state.shownThisVisit = true;
    dialog.dataset.state = 'intro';
    body.inert = true;
    body.setAttribute('aria-hidden', 'true');
    body.setAttribute('aria-busy', 'true');
    openDialog();
    if (isApp || reducedMotion.matches) reveal();
    else revealTimer = window.setTimeout(reveal, 720);
  }
  function finishClose() {
    clearTimeout(closeTimer);
    closeDialog();
    delete dialog.dataset.state;
  }
  function dismiss() {
    if (!dialog.open || dialog.dataset.state === 'closing') return;
    clearTimeout(revealTimer);
    savePreference();
    if (reducedMotion.matches) finishClose();
    else {
      dialog.dataset.state = 'closing';
      // The timeout also releases the modal if an animation is interrupted.
      closeTimer = window.setTimeout(finishClose, 240);
    }
  }
  async function load(manual = false) {
    if (requesting) { manualRequested ||= manual; return; }
    if (!manual && state.shownThisVisit) return;
    if (!dialog.dataset.endpoint) { if (manual) show(); return; }
    requesting = true;
    manualRequested = manual;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, Number(dialog.dataset.timeout) || 5000);
    try {
      const response = await fetch(dialog.dataset.endpoint, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
      if (!response.ok) throw new Error('Notice unavailable');
      const notice = readNotice(await response.json(), defaultTitle, Boolean(link));
      if (signal.aborted) return;
      if (manualRequested || (notice && !suppressed(notice))) show(notice);
      else state.shownThisVisit = true;
    } catch {
      if (manualRequested && !signal.aborted) show(undefined, '暂时无法获取公告，请检查网络后重试。');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      requesting = false;
      manualRequested = false;
    }
  }
  if (desktop) {
    checkbox.addEventListener('change', savePreference, { signal });
    desktop.addEventListener('change', () => {
      if (!dialog.open || dialog.dataset.state === 'closing') return;
      closeDialog();
      if (!document.querySelector('dialog:modal')) openDialog();
    }, { signal });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented && desktop.matches && !document.querySelector('dialog:modal')) dismiss();
    }, { signal });
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  }, { signal });
  for (const button of dialog.querySelectorAll('[data-dismiss-announcement]')) button.addEventListener('click', dismiss, { signal });
  dialog.addEventListener('animationend', event => {
    if (event.target === dialog && !event.pseudoElement && dialog.dataset.state === 'closing') finishClose();
  }, { signal });
  reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    if (dialog.dataset.state === 'closing') finishClose();
    else reveal();
  }, { signal });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
  }, { signal });
  if (!isApp) document.querySelector('[data-open-announcement]')?.addEventListener('click', () => {
    const menu = document.querySelector<HTMLDetailsElement>('#navigation-more');
    if (menu) menu.open = false;
    void load(true);
  }, { signal });
  document.addEventListener('kukie:consent-dialog-open', () => {
    if (dialog.open) dismiss();
  }, { signal });
  document.addEventListener('close', event => {
    if (event.target instanceof HTMLDialogElement && event.target !== dialog) flushWaitingNotice();
  }, { capture: true, signal });
  function flushWaitingNotice() {
    if (pendingNotice) show(pendingNotice.notice, pendingNotice.message);
  }
  document.addEventListener('visibilitychange', flushWaitingNotice, { signal });
  if (isApp) document.addEventListener(consentChangeEvent, flushWaitingNotice, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(revealTimer);
    clearTimeout(closeTimer);
    dialog.close();
    document.documentElement.classList.remove('announcement-open');
  }, { once: true });
  return load();
}
