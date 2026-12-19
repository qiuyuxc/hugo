import { defaultReadingSize, parseReadingSize, readingSettings } from '../config/reading';
import { copyText } from './clipboard';

function loadReadingSize() {
  try {
    return parseReadingSize(localStorage.getItem(readingSettings.storageKey), defaultReadingSize());
  } catch {
    return parseReadingSize(
      document.documentElement.style.getPropertyValue('--reading-size').replace(/px$/, ''),
      defaultReadingSize(),
    );
  }
}

export function copyReadingPreference(nextDocument: Document) {
  const size = document.documentElement.style.getPropertyValue('--reading-size') || defaultReadingSize() + 'px';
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
    document.dispatchEvent(new CustomEvent('kukie:reading-size-change', { detail: size }));
  }

  apply();
  smaller?.addEventListener('click', () => resize(-1), { signal });
  larger?.addEventListener('click', () => resize(1), { signal });
  document.addEventListener('kukie:reading-size-change', event => {
    size = parseReadingSize(String((event as CustomEvent<number>).detail), defaultReadingSize());
    apply();
  }, { signal });
  window.addEventListener('storage', event => {
    if (event.key !== readingSettings.storageKey && event.key !== null) return;
    size = loadReadingSize();
    apply();
  }, { signal });
  const mobile = matchMedia('(max-width: 600px)');
  mobile.addEventListener('change', () => {
    try {
      if (localStorage.getItem(readingSettings.storageKey) !== null) return;
    } catch {}
    size = defaultReadingSize();
    apply();
  }, { signal });
}

export function mountCodeCopy(signal: AbortSignal) {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy-code]')) {
    const code = button.parentElement?.querySelector(':scope > pre > code');
    const status = button.parentElement?.querySelector('[data-copy-code-status]');
    if (!code || !status) continue;

    const label = button.textContent;
    let timer = 0;
    button.hidden = false;

    const reset = () => {
      window.clearTimeout(timer);
      button.textContent = label;
      status.textContent = '';
    };

    button.addEventListener('click', async () => {
      const selectCode = () => {
        const selection = window.getSelection();
        if (signal.aborted || !selection) return false;
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      };

      const copied = await copyText(code.textContent ?? '', selectCode);
      if (signal.aborted) return;
      reset();
      if (!copied) selectCode();
      button.textContent = copied ? '已复制' : '复制失败';
      status.textContent = copied ? '代码已复制。' : '复制失败，请手动复制代码。';
      timer = window.setTimeout(reset, 2000);
    }, { signal });
    signal.addEventListener('abort', reset, { once: true });
  }
}
