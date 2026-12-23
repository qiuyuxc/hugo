import {
  clearCommentStorage,
  clearTemporaryConsent,
  consentChangeEvent,
  consentStorageKey,
  optionalConsentOff,
  optionalConsentOn,
  readConsent,
  readOptionalConsent,
  saveConsent,
  type OptionalConsent,
} from '../config/consent';

function summaryText(consent: ReturnType<typeof readConsent>) {
  if (!consent) return '尚未保存选择，当前仅使用必要存储。';
  const enabled = [];
  if (consent.analytics) enabled.push('访问统计');
  if (consent.comments) enabled.push('评论');
  if (consent.offline) enabled.push('离线阅读');
  return enabled.length ? `当前已开启${enabled.join('、')}。` : '当前仅使用必要存储。';
}

export function mountCookieConsent(signal: AbortSignal) {
  const banner = document.querySelector<HTMLElement>('[data-consent-banner]');
  const dialog = document.querySelector<HTMLDialogElement>('[data-consent-dialog]');
  const form = dialog?.querySelector<HTMLFormElement>('[data-consent-form]');
  const analyticsInput = dialog?.querySelector<HTMLInputElement>('[data-consent-analytics]');
  const commentsInput = dialog?.querySelector<HTMLInputElement>('[data-consent-comments]');
  const offlineInput = dialog?.querySelector<HTMLInputElement>('[data-consent-offline]');
  const moreLink = dialog?.querySelector<HTMLAnchorElement>('[data-consent-more]');
  const summary = document.querySelector<HTMLElement>('[data-consent-summary]');
  const isPolicyPage = Boolean(document.querySelector('.privacy-page, .cookie-page'));

  function syncSummary() {
    if (!summary) return;
    const consent = readConsent();
    summary.textContent = summaryText(consent);
    summary.dataset.consentState = !consent ? 'unset' : consent.analytics || consent.comments || consent.offline ? 'optional' : 'necessary';
  }

  function syncBanner() {
    if (!banner) return;
    banner.hidden = isPolicyPage || Boolean(readConsent() || dialog?.open);
  }

  function syncDialog() {
    const choice = readOptionalConsent();
    if (analyticsInput) analyticsInput.checked = choice.analytics;
    if (commentsInput) commentsInput.checked = choice.comments;
    if (offlineInput) offlineInput.checked = choice.offline;
    if (moreLink) moreLink.hidden = Boolean(document.querySelector('.cookie-page'));
  }

  function closeDialog() {
    if (dialog?.open) dialog.close();
  }

  function commit(choice: OptionalConsent) {
    saveConsent(choice);
    closeDialog();
    if (banner) banner.hidden = true;
    syncSummary();
  }

  function openDialog() {
    if (!dialog) return;
    syncDialog();
    if (banner) banner.hidden = true;
    if (!dialog.open) {
      document.dispatchEvent(new Event('kukie:consent-dialog-open'));
      dialog.showModal();
      dialog.querySelector('.consent-dialog-content')?.scrollTo(0, 0);
      document.documentElement.classList.add('consent-dialog-open');
    }
  }

  if (dialog) {
    dialog.addEventListener('close', () => {
      document.documentElement.classList.remove('consent-dialog-open');
      syncBanner();
      syncSummary();
    }, { signal });
    dialog.addEventListener('click', event => {
      if (event.target === dialog) closeDialog();
    }, { signal });
    dialog.querySelector('[data-close-consent]')?.addEventListener('click', closeDialog, { signal });
    form?.addEventListener('submit', event => {
      event.preventDefault();
      commit({
        analytics: Boolean(analyticsInput?.checked),
        comments: Boolean(commentsInput?.checked),
        offline: Boolean(offlineInput?.checked),
      });
    }, { signal });
  }

  document.addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-open-consent]')) {
      const navigationMore = document.querySelector<HTMLDetailsElement>('#navigation-more');
      if (navigationMore?.open) navigationMore.open = false;
      openDialog();
      return;
    }
    if (target.closest('[data-consent-necessary]')) {
      event.preventDefault();
      commit(optionalConsentOff);
      return;
    }
    if (target.closest('[data-consent-all]')) {
      event.preventDefault();
      commit(optionalConsentOn);
    }
  }, { signal });

  document.addEventListener(consentChangeEvent, () => {
    syncBanner();
    syncSummary();
  }, { signal });

  signal.addEventListener('abort', () => {
    document.documentElement.classList.remove('consent-dialog-open');
  }, { once: true });

  window.addEventListener('storage', event => {
    if (event.key !== consentStorageKey && event.key !== null) return;
    clearTemporaryConsent();
    const consent = readConsent();
    if (!consent?.comments) clearCommentStorage();
    if (dialog?.open) syncDialog();
    document.dispatchEvent(new CustomEvent(consentChangeEvent, { detail: consent }));
  }, { signal });

  syncBanner();
  syncSummary();
}
