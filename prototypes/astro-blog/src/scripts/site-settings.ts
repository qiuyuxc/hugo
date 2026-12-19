import { defaultReadingSize, parseReadingSize, readingSettings } from '../config/reading';

function syncReadingSize() {
  const size = document.documentElement.style.getPropertyValue('--reading-size') || `${defaultReadingSize()}px`;
  const output = document.querySelector<HTMLOutputElement>('#settings-font-size');
  if (output) output.textContent = size;
  const smaller = document.querySelector<HTMLButtonElement>('#settings-font-smaller');
  const larger = document.querySelector<HTMLButtonElement>('#settings-font-larger');
  const value = parseReadingSize(size.replace(/px$/, ''), defaultReadingSize());
  if (smaller) smaller.disabled = value <= readingSettings.minSize;
  if (larger) larger.disabled = value >= readingSettings.maxSize;
}

export function mountSiteSettings(signal: AbortSignal) {
  const menu = document.querySelector<HTMLElement>('[data-settings-menu]');
  if (!menu) return;
  const panel = menu.querySelector<HTMLElement>('.settings-panel');
  const trigger = menu.querySelector<HTMLButtonElement>('[data-open-settings]');
  if (!panel || !trigger) return;
  const themeToggle = document.querySelector<HTMLElement>('.theme-toggle');
  const navigationMore = document.querySelector<HTMLDetailsElement>('#navigation-more');

  const open = () => {
    if (navigationMore?.open) navigationMore.open = false;
    syncReadingSize();
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  };
  const close = (restoreFocus = false) => {
    if (panel.hidden) return;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  };

  trigger.addEventListener('click', event => {
    event.preventDefault();
    if (panel.hidden) open();
    else close();
  }, { signal });
  menu.querySelectorAll('[data-close-settings]').forEach(button => {
    button.addEventListener('click', () => close(true), { signal });
  });
  document.addEventListener('pointerdown', event => {
    if (panel.hidden) return;
    const target = event.target as Node;
    if (menu.contains(target) || themeToggle?.contains(target)) return;
    close();
  }, { signal });
  navigationMore?.addEventListener('toggle', () => {
    if (navigationMore.open && !panel.hidden) close();
  }, { signal });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    close(true);
  }, { signal });

  const resize = (delta: number) => {
    const current = Number.parseInt(document.documentElement.style.getPropertyValue('--reading-size'), 10)
      || defaultReadingSize();
    const next = Math.min(readingSettings.maxSize, Math.max(readingSettings.minSize, current + delta));
    document.documentElement.style.setProperty('--reading-size', `${next}px`);
    try { localStorage.setItem(readingSettings.storageKey, String(next)); } catch {}
    document.dispatchEvent(new CustomEvent('kukie:reading-size-change', { detail: next }));
    syncReadingSize();
  };
  menu.querySelector('#settings-font-smaller')?.addEventListener('click', () => resize(-1), { signal });
  menu.querySelector('#settings-font-larger')?.addEventListener('click', () => resize(1), { signal });
  document.addEventListener('kukie:reading-size-change', syncReadingSize, { signal });
  window.addEventListener('storage', event => {
    if (event.key === readingSettings.storageKey || event.key === null) syncReadingSize();
  }, { signal });
  syncReadingSize();
}
