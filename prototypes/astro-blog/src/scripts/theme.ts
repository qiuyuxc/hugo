import { parseThemeMode, themeColors, themeModes, themeStorageKey, type ThemeMode } from '../config/site';

let busy = false;
let transition: ViewTransition | undefined;
let media: MediaQueryList | undefined;
let mediaListener: (() => void) | undefined;

export function storedThemeMode(): ThemeMode {
  try {
    return parseThemeMode(localStorage.getItem(themeStorageKey));
  } catch {
    return 'system';
  }
}

function applyMode(mode: ThemeMode) {
  const root = document.documentElement;
  const theme = mode === 'system'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode;
  root.dataset.themeMode = mode;
  root.dataset.theme = theme;
  syncTheme();
}

function syncTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.querySelector('.theme-toggle')?.setAttribute('aria-label', dark ? '切换浅色模式' : '切换深色模式');
  document.querySelectorAll<HTMLInputElement>('[data-theme-mode]').forEach(input => {
    input.checked = input.value === document.documentElement.dataset.themeMode;
  });
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? themeColors.dark : themeColors.light);
  document.dispatchEvent(new CustomEvent('kukie:theme-change', { detail: dark ? 'dark' : 'light' }));
}

export function cancelThemeTransition() {
  transition?.skipTransition();
  document.documentElement.classList.remove('theme-transition');
}

export async function setThemeMode(mode: ThemeMode) {
  if (busy || document.documentElement.hasAttribute('data-astro-transition') || document.documentElement.hasAttribute('data-page-transition')) return;
  if (!themeModes.includes(mode)) return;
  const next = mode === 'system'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode;
  if (document.documentElement.dataset.theme === next && document.documentElement.dataset.themeMode === mode) return;
  const apply = () => {
    applyMode(mode);
    try { localStorage.setItem(themeStorageKey, mode); } catch {}
  };
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }
  busy = true;
  document.documentElement.classList.add('theme-transition');
  transition = document.startViewTransition(apply);
  try {
    await transition.ready;
    const animation = document.documentElement.animate({
      clipPath: [
        'polygon(-35% 0, -5% 0, -35% 100%, -65% 100%)',
        'polygon(-35% 0, 135% 0, 105% 100%, -65% 100%)'
      ]
    }, { duration: 650, easing: 'cubic-bezier(.4,0,.15,1)', fill: 'both', pseudoElement: '::view-transition-new(root)' });
    await animation.finished;
  } catch {
    transition.skipTransition();
  } finally {
    await transition.finished.catch(() => {});
    transition = undefined;
    document.documentElement.classList.remove('theme-transition');
    busy = false;
  }
}

export function toggleTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  // The header button is a quick switch; the panel exposes the follow-system option.
  return setThemeMode(dark ? 'light' : 'dark');
}

export function mountTheme(signal: AbortSignal) {
  syncTheme();
  document.querySelectorAll<HTMLInputElement>('[data-theme-mode]').forEach(input => {
    input.addEventListener('change', () => {
      if (input.checked) void setThemeMode(parseThemeMode(input.value));
    }, { signal });
  });
  document.querySelector('.theme-toggle')?.addEventListener('click', () => { void toggleTheme(); }, { signal });
  // Follow the device while the visitor has not pinned a theme.
  if (!media) {
    media = matchMedia('(prefers-color-scheme: dark)');
    mediaListener = () => {
      if (document.documentElement.dataset.themeMode === 'system') applyMode('system');
    };
    media.addEventListener('change', mediaListener);
  }
  signal.addEventListener('abort', () => {
    if (mediaListener) media?.removeEventListener('change', mediaListener);
    media = undefined;
    mediaListener = undefined;
  }, { once: true });
}
