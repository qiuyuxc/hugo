import {
  clearCommentStorage,
  consentChangeEvent,
  consentStorageKey,
  parseConsent,
  readConsent,
  readOptionalConsent,
  saveConsent,
  type OptionalConsent,
} from '../config/consent';

function summaryText(consent: ReturnType<typeof readConsent>) {
  if (!consent) return '尚未保存许可选择。';
  return `必要存储已开启 · 评论${consent.comments ? '已允许' : '未允许'} · 离线阅读${consent.offline ? '已允许' : '未允许'}。`;
}

function isCookiePage() {
  return location.pathname.replace(/\/index\.html$/, '/').replace(/\/+$/, '') === '/cookies';
}

export function mountCookieConsent(signal: AbortSignal) {
  const banner = document.querySelector<HTMLElement>('[data-consent-banner]');
  const dialog = document.querySelector<HTMLDialogElement>('[data-consent-dialog]');
  const form = dialog?.querySelector<HTMLFormElement>('[data-consent-form]');
  const commentsInput = dialog?.querySelector<HTMLInputElement>('[data-consent-comments]');
  const offlineInput = dialog?.querySelector<HTMLInputElement>('[data-consent-offline]');
  const moreLink = dialog?.querySelector<HTMLAnchorElement>('[data-consent-more]');

  function syncSummary() {
    const consent = readConsent();
    document.querySelectorAll<HTMLElement>('[data-consent-summary]').forEach(element => {
      element.textContent = summaryText(consent);
      element.dataset.consentState = !consent ? 'unset' : consent.comments || consent.offline ? 'optional' : 'necessary';
    });
  }

  function syncBanner() {
    if (!banner) return;
    banner.hidden = isCookiePage() || Boolean(readConsent()) || Boolean(dialog?.open);
  }

  function syncDialog() {
    const choice = readOptionalConsent();
    if (commentsInput) commentsInput.checked = choice.comments;
    if (offlineInput) offlineInput.checked = choice.offline;
    if (moreLink) moreLink.hidden = isCookiePage();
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
      commit({ comments: false, offline: false });
      return;
    }
    if (target.closest('[data-consent-all]')) {
      event.preventDefault();
      commit({ comments: true, offline: true });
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
    const consent = parseConsent(event.newValue);
    if (!consent?.comments) clearCommentStorage();
    syncBanner();
    syncSummary();
    document.dispatchEvent(new CustomEvent(consentChangeEvent, { detail: consent }));
  }, { signal });

  syncBanner();
  syncSummary();
}
