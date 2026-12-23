export function parseRuntimeStart(since: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since}T00:00:00+08:00` : since);
}

export function mountFooter(signal: AbortSignal) {
  const uptimeEl = document.querySelector<HTMLElement>('[data-site-uptime]');
  if (!uptimeEl) return;

  const since = uptimeEl.dataset.siteUptime?.trim();
  if (!since) return;
  const startMs = parseRuntimeStart(since);
  if (!Number.isFinite(startMs)) return;

  const pad = (value: number) => String(value).padStart(2, '0');
  const render = () => {
    const totalSeconds = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    uptimeEl.textContent = `${days} 天 ${pad(hours)} 时 ${pad(minutes)} 分 ${pad(seconds)} 秒`;
  };

  render();
  const timer = window.setInterval(() => {
    if (!document.hidden) render();
  }, 1000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) render();
  }, { signal });
  signal.addEventListener('abort', () => window.clearInterval(timer), { once: true });
}
