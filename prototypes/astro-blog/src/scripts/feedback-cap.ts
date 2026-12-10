import type { CapWidget } from 'cap-widget';
import sha256Wasm from '@cap.js/wasm/browser/cap_wasm_bg.wasm?url';
import hashwxWasm from '@cap.js/wasm/browser/hashwx.wasm?url';
import pakoURL from 'pako/dist/pako_inflate.min.js?url';

let widgetLoad: { url: string; ready: Promise<void> } | undefined;

function loadPanelScript(url: URL) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    function failed() {
      window.clearTimeout(timeout);
      script.remove();
      reject(new Error('Cap widget script failed to load'));
    }
    const timeout = window.setTimeout(failed, 10_000);
    script.src = url.href;
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.addEventListener('load', () => {
      window.clearTimeout(timeout);
      resolve();
    }, { once: true });
    script.addEventListener('error', failed, { once: true });
    document.head.append(script);
  });
}

async function installWidget(widgetURL: string) {
  window.CAP_ISOLATE = true;
  window.CAP_PAKO_URL = pakoURL;
  if (widgetURL) {
    const scriptURL = new URL(widgetURL);
    if (scriptURL.pathname.endsWith('/assets/widget.js')) {
      window.CAP_CUSTOM_WASM_URL = new URL('cap_wasm_bg.wasm', scriptURL).href;
      window.CAP_CUSTOM_HASHWX_URL = new URL('hashwx.wasm', scriptURL).href;
    }
    await loadPanelScript(scriptURL);
  } else {
    window.CAP_CUSTOM_WASM_URL = sha256Wasm;
    window.CAP_CUSTOM_HASHWX_URL = hashwxWasm;
    await import('cap-widget');
  }
  if (!customElements.get('cap-widget')) throw new Error('Cap widget did not register');
}

function loadWidget(widgetURL: string) {
  if (widgetLoad && widgetLoad.url !== widgetURL) {
    throw new Error('人机验证组件已切换，请刷新页面后重试。');
  }
  widgetLoad ??= {
    url: widgetURL,
    ready: installWidget(widgetURL).catch(() => {
      widgetLoad = undefined;
      throw new Error('人机验证组件加载失败，请稍后再试。');
    }),
  };
  return widgetLoad.ready;
}

export function mountFeedbackCap(container: HTMLElement, configURL: string, signal: AbortSignal, required = false) {
  let widget: CapWidget | undefined;
  let loading: Promise<void> | undefined;

  async function render() {
    let endpoint: string;
    let widgetURL: string;
    try {
      const response = await fetch(configURL, {
        cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      const config = await response.json();
      if (!response.ok || typeof config?.endpoint !== 'string') throw new Error('Invalid Cap configuration');
      endpoint = config.endpoint;
      widgetURL = typeof config.widgetURL === 'string' ? config.widgetURL : '';
    } catch {
      signal.throwIfAborted();
      throw new Error('暂时无法读取人机验证配置，请稍后再试。');
    }
    if (!endpoint) {
      if (required) throw new Error('人机验证暂时不可用，请稍后再试。');
      return;
    }

    signal.throwIfAborted();
    await loadWidget(widgetURL);
    signal.throwIfAborted();
    widget = document.createElement('cap-widget');
    widget.setAttribute('data-cap-api-endpoint', endpoint);
    widget.setAttribute('data-cap-lang', 'zh-cn');
    container.replaceChildren(widget);
  }

  function load() {
    loading ??= render().catch(error => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  void load().catch(() => {});
  return {
    async token() {
      await load();
      if (widget && !widget.token) {
        container.scrollIntoView({ block: 'nearest' });
        throw new Error('请先完成人机验证。');
      }
      return widget?.token ?? '';
    },
    reset() {
      widget?.reset();
    },
    refresh() {
      container.replaceChildren();
      widget = undefined;
      loading = undefined;
      void load().catch(() => {});
    },
  };
}
