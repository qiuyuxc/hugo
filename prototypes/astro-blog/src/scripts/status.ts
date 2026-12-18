const states = {
  up: '运行正常',
  down: '服务异常',
  pending: '等待确认',
  maintenance: '维护中',
  unknown: '暂无数据',
};

type State = keyof typeof states;
type Monitor = { name: string; state: State; history: State[]; uptime: number | null; checkedAt: string | null };
type Group = { name: string; monitors: Monitor[] };

const uptimePercent = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' });
const fullTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function summaryFor(monitors: Monitor[]) {
  if (monitors.some(monitor => monitor.state === 'down')) return { state: 'down', text: '部分服务出现异常' };
  if (monitors.some(monitor => monitor.state === 'pending' || monitor.state === 'unknown')) return { state: 'pending', text: '部分服务状态待确认' };
  if (monitors.some(monitor => monitor.state === 'maintenance')) return { state: 'maintenance', text: '部分服务正在维护' };
  if (monitors.length) return { state: 'up', text: '所有服务运行正常' };
  return { state: 'unknown', text: '暂无公开监控项' };
}

function renderMonitor(template: HTMLTemplateElement, monitor: Monitor) {
  const item = template.content.cloneNode(true) as DocumentFragment;
  const status = item.querySelector<HTMLElement>('.status-monitor-state')!;
  const history = item.querySelector<HTMLElement>('.status-history')!;
  const time = item.querySelector<HTMLTimeElement>('time')!;
  const checkedAt = monitor.checkedAt ? new Date(monitor.checkedAt) : null;
  item.querySelector('h3')!.textContent = monitor.name;
  item.querySelector('[data-uptime]')!.textContent = monitor.uptime === null
    ? '24 小时可用率暂无数据' : `24 小时可用率 ${uptimePercent.format(monitor.uptime)}`;
  status.dataset.state = monitor.state;
  status.querySelector('span')!.textContent = states[monitor.state];
  time.hidden = !checkedAt;
  if (checkedAt) {
    time.dateTime = checkedAt.toISOString();
    time.textContent = `最近检测 ${clock.format(checkedAt)}`;
    time.title = fullTime.format(checkedAt);
  }
  history.hidden = monitor.history.length === 0;
  const counts = Object.keys(states).map(state => {
    const count = monitor.history.filter(beat => beat === state).length;
    return count ? `${states[state as State]} ${count} 次` : '';
  }).filter(Boolean);
  history.setAttribute('aria-label', `最近 ${monitor.history.length} 次检测，${counts.join('，')}`);
  for (const state of monitor.history) {
    const bar = document.createElement('span');
    bar.dataset.state = state;
    bar.title = states[state];
    history.append(bar);
  }
  return item;
}

export function mountStatus() {
  const page = document.querySelector<HTMLElement>('[data-status-page]');
  if (!page) return;
  const summary = page.querySelector<HTMLElement>('[data-status-summary]')!;
  const overview = summary.closest<HTMLElement>('.status-overview')!;
  const detail = page.querySelector<HTMLElement>('[data-status-detail]')!;
  const groups = page.querySelector<HTMLElement>('[data-status-groups]')!;
  const source = page.querySelector<HTMLAnchorElement>('[data-status-source]')!;
  const refresh = page.querySelector<HTMLButtonElement>('[data-status-refresh]')!;
  const groupTemplate = page.querySelector<HTMLTemplateElement>('[data-status-group]')!;
  const monitorTemplate = page.querySelector<HTMLTemplateElement>('[data-status-monitor]')!;
  const controller = new AbortController();
  const { signal } = controller;
  let lastUpdate: string | undefined;

  async function load() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    if (!lastUpdate) summary.textContent = '正在读取监控数据…';
    try {
      const response = await fetch('/api/status', { signal });
      if (!response.ok) throw new Error('Status unavailable');
      const data: { groups: Group[]; updatedAt: string; source: string } = await response.json();
      if (signal.aborted) return;
      const rendered = data.groups.map(group => {
        const item = groupTemplate.content.cloneNode(true) as DocumentFragment;
        item.querySelector('h2')!.textContent = group.name;
        item.querySelector('ul')!.append(...group.monitors.map(monitor => renderMonitor(monitorTemplate, monitor)));
        return item;
      });
      const monitors = data.groups.flatMap(group => group.monitors);
      const result = summaryFor(monitors);
      lastUpdate = fullTime.format(new Date(data.updatedAt));
      source.href = data.source;
      overview.dataset.state = result.state;
      if (summary.textContent !== result.text) summary.textContent = result.text;
      detail.textContent = `${monitors.length} 个监控项 · 获取于 ${lastUpdate}`;
      detail.hidden = false;
      groups.replaceChildren(...rendered);
    } catch {
      if (signal.aborted) return;
      if (!lastUpdate) groups.replaceChildren();
      overview.dataset.state = 'unknown';
      summary.textContent = lastUpdate ? '更新失败，显示上次获取的状态' : '暂时无法读取监控数据';
      detail.textContent = lastUpdate ? `上次获取于 ${lastUpdate}` : '可以重新刷新，或打开原状态页查看。';
      detail.hidden = false;
    } finally {
      refresh.disabled = false;
    }
  }

  refresh.hidden = false;
  refresh.addEventListener('click', () => void load(), { signal });
  void load();
  const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
  document.addEventListener('astro:before-swap', () => {
    controller.abort();
    clearInterval(timer);
  }, { once: true });
}
