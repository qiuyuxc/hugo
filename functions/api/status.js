import { defaultStatusPage } from '../../prototypes/astro-blog/src/config/status.mjs';
import { json, readJson } from '../_lib/json.js';

const kumaStates = ['down', 'up', 'pending', 'maintenance'];

function monitorState(heartbeat) {
  return Number.isInteger(heartbeat?.status) ? kumaStates[heartbeat.status] ?? 'unknown' : 'unknown';
}

function makeGroups(groups, { heartbeatList, uptimeList }) {
  return groups.map(group => ({
    name: group.name,
    monitors: group.monitorList.map(monitor => {
      const history = (heartbeatList[monitor.id] ?? []).slice(-32);
      const latest = history.at(-1);
      const uptime = uptimeList[`${monitor.id}_24`];
      const checkedAt = typeof latest?.time === 'string' ? latest.time.replace(' ', 'T') : '';
      const time = Date.parse(checkedAt.endsWith('Z') || /[+-]\d\d:\d\d$/.test(checkedAt) ? checkedAt : `${checkedAt}Z`);
      return {
        name: monitor.name,
        state: monitorState(latest),
        history: history.map(monitorState),
        uptime: Number.isFinite(uptime) && uptime >= 0 && uptime <= 1 ? uptime : null,
        checkedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
      };
    }),
  })).filter(group => group.monitors.length);
}

async function fetchKuma(origin, path, signal) {
  const response = await fetch(new URL(`/api/status-page/${path}`, origin), {
    headers: { Accept: 'application/json' }, redirect: 'error', signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Uptime Kuma returned ${response.status}`);
  }
  return readJson(response, 2 * 1024 * 1024);
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return json({ error: '仅支持 GET 请求。' }, 405, { Allow: 'GET' });
  const source = URL.parse(env.UPTIME_KUMA_STATUS_PAGE_URL?.trim() || defaultStatusPage);
  const slug = source?.pathname.match(/^\/status\/([\w-]+)\/?$/)?.[1];
  if (!slug || source.protocol !== 'https:' || source.username || source.password || source.search || source.hash) {
    return json({ error: '站点状态数据源配置有误。' }, 503);
  }

  const cache = globalThis.caches?.default;
  const key = new URL('/api/status', request.url);
  key.searchParams.set('source', source.href);
  const cached = await cache?.match(key.href).catch(() => undefined);
  if (cached) return cached;

  try {
    const signal = AbortSignal.timeout(6000);
    const [page, heartbeat] = await Promise.all([
      fetchKuma(source.origin, slug, signal),
      fetchKuma(source.origin, `heartbeat/${slug}`, signal),
    ]);
    const groups = makeGroups(page.publicGroupList, heartbeat);
    const response = json({ groups, updatedAt: new Date().toISOString(), source: source.href }, 200, {
      'Cache-Control': 'public, max-age=30',
    });
    if (cache) context.waitUntil(cache.put(key.href, response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    console.warn('Uptime Kuma unavailable', { error: error.message });
    return json({ error: '暂时无法读取监控数据。' }, 502);
  }
}
