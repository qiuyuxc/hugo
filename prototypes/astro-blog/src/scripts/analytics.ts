import { consentChangeEvent, readOptionalConsent } from '../config/consent';
import { umamiConfig } from '../config/umami';

interface UmamiTracker {
  track(payload: Record<string, string>): Promise<void>;
}

let trackerReady: Promise<UmamiTracker | undefined> | undefined;

function loadTracker() {
  if (trackerReady) return trackerReady;
  trackerReady = new Promise(resolve => {
    const script = document.createElement('script');
    script.src = umamiConfig.scriptUrl;
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.dataset.websiteId = umamiConfig.websiteId;
    // Astro owns navigation. Automatic history tracking would bypass revocation
    // and send search terms whenever the search page updates its URL.
    script.dataset.autoTrack = 'false';
    script.onload = () => resolve((window as Window & { umami?: UmamiTracker }).umami);
    script.onerror = () => {
      trackerReady = undefined;
      script.remove();
      resolve(undefined);
    };
    document.head.append(script);
  });
  return trackerReady;
}

export function mountAnalytics(signal: AbortSignal, path = location.pathname) {
  let reported = false;

  async function trackPage() {
    if (reported || !readOptionalConsent().analytics) return;
    const tracker = await loadTracker();
    if (!tracker || signal.aborted || reported || !readOptionalConsent().analytics) return;
    reported = true;
    await tracker.track({
      website: umamiConfig.websiteId,
      hostname: location.hostname,
      url: location.origin + path,
      title: document.title,
      language: navigator.language,
      screen: `${screen.width}x${screen.height}`,
    });
  }

  const sync = () => { void trackPage().catch(() => {}); };
  document.addEventListener(consentChangeEvent, sync, { signal });
  sync();
}
