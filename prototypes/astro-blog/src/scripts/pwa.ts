import { consentChangeEvent, readOptionalConsent } from '../config/consent';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installPrompt: InstallPrompt | undefined;
let statusMessage = '';
let appliedOffline: boolean | undefined;
let offlineSyncQueue = Promise.resolve();
const readerCachePrefix = 'kukie-reader-';
const serviceWorkerPath = '/kukie-sw.js';

function renderStatus() {
  document.querySelectorAll<HTMLElement>('[data-install-status]').forEach(element => { element.textContent = statusMessage; });
  const installed = matchMedia('(display-mode: standalone)').matches;
  document.querySelectorAll<HTMLElement>('[data-install-app]').forEach(element => { element.hidden = installed; });
}

function offlineSupported() {
  return !import.meta.env.DEV && 'serviceWorker' in navigator && window.isSecureContext;
}

async function removeReaderCaches() {
  if (!('caches' in window)) return;
  try {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(readerCachePrefix)).map(name => caches.delete(name)));
  } catch {}
}

async function stopOfflineWorker(worker: ServiceWorker) {
  await new Promise<void>(resolve => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(resolve, 500);
    channel.port1.onmessage = () => {
      window.clearTimeout(timer);
      resolve();
    };
    worker.postMessage({ type: 'DISABLE' }, [channel.port2]);
  });
}

async function disableOffline() {
  if (!offlineSupported()) return;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    const worker = existing?.active || existing?.waiting || existing?.installing;
    if (existing && worker && new URL(worker.scriptURL).pathname === serviceWorkerPath) {
      await stopOfflineWorker(worker);
      await existing.unregister();
    }
  } catch {}
  await removeReaderCaches();
}

async function enableOffline() {
  if (!offlineSupported()) return;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    const worker = existing?.active || existing?.waiting || existing?.installing;
    if (worker && new URL(worker.scriptURL).pathname !== serviceWorkerPath) {
      statusMessage = '此地址已有其他离线应用，未覆盖其缓存。';
      renderStatus();
      return;
    }
    const registration = await navigator.serviceWorker.register(serviceWorkerPath, { scope: '/', updateViaCache: 'none' });
    const pending = registration.waiting || registration.installing;
    pending?.postMessage({ type: 'SKIP_WAITING' });
    statusMessage = '';
    renderStatus();
  } catch {
    statusMessage = '离线应用暂未启用，不影响在线阅读。';
    renderStatus();
  }
}

async function syncOfflineConsent() {
  if (!offlineSupported()) return;
  const allowed = readOptionalConsent().offline;
  if (appliedOffline === allowed) return;
  appliedOffline = allowed;
  if (allowed) await enableOffline();
  else await disableOffline();
}

function queueOfflineSync() {
  offlineSyncQueue = offlineSyncQueue.then(syncOfflineConsent, syncOfflineConsent);
}

export function initializePwa() {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event as InstallPrompt;
    renderStatus();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = undefined;
    statusMessage = '已添加到桌面。';
    renderStatus();
  });
  document.addEventListener(consentChangeEvent, () => {
    if (readOptionalConsent().offline === appliedOffline) return;
    statusMessage = '';
    renderStatus();
    queueOfflineSync();
  });
  queueOfflineSync();
}

export function mountPwa(signal: AbortSignal) {
  renderStatus();
  document.querySelector('[data-install-app]')?.addEventListener('click', async () => {
    if (!readOptionalConsent().offline) {
      statusMessage = '安装应用需要先允许“离线阅读与应用”许可。';
      renderStatus();
      return;
    }
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = undefined;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        statusMessage = choice.outcome === 'accepted' ? '安装已确认，请留意系统提示。' : '已取消，随时可以从浏览器菜单安装。';
      } catch { statusMessage = '请使用浏览器菜单中的“安装应用”或“添加到主屏幕”。'; }
    } else if (!window.isSecureContext) {
      statusMessage = '安装需要 HTTPS 或 localhost；局域网 HTTP 可预览，但不能安装 PWA。';
    } else {
      statusMessage = '使用浏览器菜单中的“安装应用”或“添加到主屏幕”；iPhone 请在 Safari 分享菜单中添加。';
    }
    if (!signal.aborted) renderStatus();
  }, { signal });
}
