import { parseReadingSize, readingSettings } from '../config/reading';

function loadReadingSize() {
  try {
    return parseReadingSize(localStorage.getItem(readingSettings.storageKey));
  } catch {
    return parseReadingSize(document.documentElement.style.getPropertyValue('--reading-size').replace(/px$/, ''));
  }
}

export function copyReadingPreference(nextDocument: Document) {
  const size = document.documentElement.style.getPropertyValue('--reading-size') || readingSettings.defaultSize + 'px';
  nextDocument.documentElement.style.setProperty('--reading-size', size);
}

export function mountReadingPreferences(signal: AbortSignal) {
  const smaller = document.querySelector<HTMLButtonElement>('#font-smaller');
  const larger = document.querySelector<HTMLButtonElement>('#font-larger');
  document.querySelector<HTMLElement>('#article-body')?.style.removeProperty('--reading-size');
  let size = loadReadingSize();

  function apply() {
    document.documentElement.style.setProperty('--reading-size', size + 'px');
    if (smaller) smaller.disabled = size <= readingSettings.minSize;
    if (larger) larger.disabled = size >= readingSettings.maxSize;
  }

  function resize(delta: number) {
    size = Math.min(readingSettings.maxSize, Math.max(readingSettings.minSize, size + delta));
    apply();
    try { localStorage.setItem(readingSettings.storageKey, String(size)); } catch {}
  }

  apply();
  smaller?.addEventListener('click', () => resize(-1), { signal });
  larger?.addEventListener('click', () => resize(1), { signal });
  window.addEventListener('storage', event => {
    if (event.key !== readingSettings.storageKey && event.key !== null) return;
    size = loadReadingSize();
    apply();
  }, { signal });
}
