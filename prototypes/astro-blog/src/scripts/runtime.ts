import { navigate } from 'astro:transitions/client';
import { mountPageFeatures } from './page-features';
import { mountPostCarousel } from './carousel';
import { mountNavigation } from './navigation';
import { mountHeader, syncHeaderState } from './header';
import { mountPostReveal } from './post-reveal';
import { mountReadingPreferences, copyReadingPreference, mountCodeCopy } from './reading';
import { mountTheme, cancelThemeTransition } from './theme';
import { mountComments } from './comments';
import { mountAnnouncement } from './announcement';
import { mountSiteSettings } from './site-settings';
import { mountCookieConsent } from './consent';
import { privacyEnabled } from '../config/consent';
import { mountAnalytics } from './analytics';
import { mountFriends } from './friends';
import { initializePwa, mountPwa } from './pwa';
import { mountFooter } from './footer';
import { initializeScroll } from './scroll';
import { initializePageTransitions } from './page-transitions';
import { mountSceneMotion } from './scene-motion';
import { mountExternalLinks } from '../lib/external-links';
import { hydrateUmamiStats } from '../lib/umami';

let pageController: AbortController | undefined;

document.addEventListener('astro:before-preparation', cancelThemeTransition);
document.addEventListener('astro:after-swap', syncHeaderState);
document.addEventListener('astro:before-swap', event => {
  pageController?.abort();
  event.newDocument.documentElement.dataset.themeMode = document.documentElement.dataset.themeMode || 'system';
  event.newDocument.documentElement.dataset.theme = document.documentElement.dataset.theme || 'light';
  copyReadingPreference(event.newDocument);
  const toc = event.newDocument.querySelector<HTMLDetailsElement>('.article-toc');
  // Restore history into the final mobile layout, before the router scrolls.
  if (toc) toc.open = !matchMedia('(max-width: 1024px)').matches;
});
document.addEventListener('astro:page-load', () => {
  pageController?.abort();
  pageController = new AbortController();
  const { signal } = pageController;
  mountExternalLinks(signal);
  if (privacyEnabled) mountCookieConsent(signal);
  mountTheme(signal);
  mountHeader(signal);
  mountReadingPreferences(signal);
  mountCodeCopy(signal);
  mountPageFeatures(signal);
  mountPostCarousel(signal);
  mountNavigation(signal);
  mountSceneMotion(signal);
  mountPostReveal(signal);
  mountComments(signal);
  mountAnnouncement(signal);
  mountSiteSettings(signal);
  mountFriends(signal);
  mountPwa(signal);
  mountFooter(signal);
  if (!document.querySelector('[data-memos-page]')) mountAnalytics(signal);
  hydrateUmamiStats(signal);
});
document.addEventListener('keydown', event => {
  const target = event.target as HTMLElement;
  if (document.querySelector('dialog[open]') || target.closest('input, textarea, select, [contenteditable="true"]') || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === '/') {
    event.preventDefault();
    const input = document.querySelector<HTMLInputElement>('#search-input');
    if (input) input.focus();
    else void navigate('/search/');
  }
});
initializeScroll();
initializePageTransitions();
initializePwa();
