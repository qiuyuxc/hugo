import { feedbackAction } from '../config/feedback.mjs';

interface Turnstile {
  render(container: HTMLElement, options: {
    sitekey: string;
    action: string;
    appearance: 'interaction-only';
    size: 'compact';
    retry: 'never';
    'response-field': false;
    callback: (token: string) => void;
    'error-callback': () => boolean;
    'timeout-callback': () => void;
  }): string | undefined;
  remove(widget: string): void;
}

const turnstileWindow = window as Window & { turnstile?: Turnstile };
let loadingScript: Promise<Turnstile> | undefined;

function loadTurnstile() {
  if (turnstileWindow.turnstile) return Promise.resolve(turnstileWindow.turnstile);
  loadingScript ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('安全验证暂不可用，请检查网络后重试。'));
    };
    const timer = window.setTimeout(fail, 8000);
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.addEventListener('error', fail, { once: true });
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (turnstileWindow.turnstile) resolve(turnstileWindow.turnstile);
      else fail();
    }, { once: true });
    document.head.append(script);
  }).catch(error => {
    loadingScript = undefined;
    throw error;
  });
  return loadingScript;
}

export async function verifyFeedbackVisitor(container: HTMLElement, endpoint: string, signal: AbortSignal) {
  const config = await fetch(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
  if (config.status === 429) throw new Error('提交过于频繁，请稍后再试。');
  const data = await config.json().catch(() => ({}));
  if (!config.ok || typeof data.sitekey !== 'string' || !data.sitekey) {
    throw new Error(typeof data.error === 'string' ? data.error : '反馈验证暂不可用，请稍后重试。');
  }
  const turnstile = await loadTurnstile();
  signal.throwIfAborted();
  const challengeSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  let widget: string | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      cancel = () => reject(new Error('安全验证已超时，请重试。'));
      challengeSignal.addEventListener('abort', cancel, { once: true });
      widget = turnstile.render(container, {
        sitekey: data.sitekey,
        action: feedbackAction,
        appearance: 'interaction-only',
        size: 'compact',
        retry: 'never',
        'response-field': false,
        callback: resolve,
        'timeout-callback': cancel,
        'error-callback': () => {
          reject(new Error('安全验证失败，请重试。'));
          return true;
        },
      });
      if (!widget) reject(new Error('无法加载安全验证，请重试。'));
    });
  } finally {
    if (cancel) challengeSignal.removeEventListener('abort', cancel);
    if (widget) turnstile.remove(widget);
  }
}
