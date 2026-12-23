export const umamiConfig = {
  origin: 'https://api-umami.kukie.cn',
  websiteId: 'afb9b549-2848-4f4e-95c4-02fa46741040',
  shareId: 'uUXqCF1gQMpwQXPE',
  scriptUrl: 'https://api-umami.kukie.cn/script.js',
  shareUrl: 'https://api-umami.kukie.cn/share/uUXqCF1gQMpwQXPE',
} as const;

export interface PageStats {
  pageviews: number;
  visitors: number;
}

interface ShareSession {
  websiteId: string;
  token: string;
  fetchedAt: number;
}

interface ExpandedMetricRow {
  name?: string;
  x?: string;
  pageviews?: number;
  visitors?: number;
  y?: number;
}

interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
}

const sessionTtlMs = 10 * 60 * 1000;
const metricsTtlMs = 60 * 1000;
const requestTimeoutMs = 10000;

let cachedSession: ShareSession | null = null;
let sessionPromise: Promise<ShareSession | null> | null = null;
let pathMetricsCache: CacheEntry<Map<string, PageStats>> | null = null;
let pathMetricsPromise: Promise<Map<string, PageStats> | null> | null = null;
let memoMetricsCache: CacheEntry<Map<string, PageStats>> | null = null;
let memoMetricsPromise: Promise<Map<string, PageStats> | null> | null = null;

/** Normalize a URL pathname to a canonical trailing-slash key for matching Umami rows. */
export function normalizeStatsPath(rawPath: string): string {
  const input = (rawPath || '').trim();
  if (!input) return '/';
  let pathname = input;
  try {
    if (/^https?:\/\//i.test(input)) pathname = new URL(input).pathname;
    else pathname = input.split(/[?#]/, 1)[0] || '/';
  } catch {
    pathname = input.split(/[?#]/, 1)[0] || '/';
  }
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname if percent-encoding is malformed.
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  pathname = pathname.replace(/\/{2,}/g, '/');
  if (pathname !== '/' && !pathname.endsWith('/')) pathname = `${pathname}/`;
  return pathname;
}

/** Extract a memo ID from an Umami query or fullPath metric value (e.g. `id=abc` or `/memos/?id=abc`). */
export function extractMemoIdFromMetric(raw: string): string | null {
  const value = (raw || '').trim();
  if (!value) return null;
  let search = value;
  const queryIndex = value.indexOf('?');
  if (queryIndex >= 0) search = value.slice(queryIndex + 1);
  else if (value.startsWith('/')) return null;
  const id = new URLSearchParams(search).get('id')?.trim();
  return id || null;
}

export function formatStatCount(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  return safe.toLocaleString('zh-CN');
}

export function mergeExpandedPathMetrics(rows: ExpandedMetricRow[]): Map<string, PageStats> {
  const map = new Map<string, PageStats>();
  for (const row of rows) {
    const rawName = typeof row.name === 'string' ? row.name : typeof row.x === 'string' ? row.x : '';
    if (!rawName) continue;
    const key = normalizeStatsPath(rawName);
    const pageviews = Number(row.pageviews ?? row.y ?? 0) || 0;
    const visitors = Number(row.visitors ?? 0) || 0;
    const existing = map.get(key);
    if (existing) {
      existing.pageviews += pageviews;
      existing.visitors += visitors;
    } else {
      map.set(key, { pageviews, visitors });
    }
  }
  return map;
}

export function mergeExpandedMemoMetrics(rows: ExpandedMetricRow[]): Map<string, PageStats> {
  const map = new Map<string, PageStats>();
  for (const row of rows) {
    const rawName = typeof row.name === 'string' ? row.name : typeof row.x === 'string' ? row.x : '';
    const memoId = extractMemoIdFromMetric(rawName);
    if (!memoId) continue;
    const pageviews = Number(row.pageviews ?? row.y ?? 0) || 0;
    const visitors = Number(row.visitors ?? 0) || 0;
    const existing = map.get(memoId);
    if (existing) {
      existing.pageviews += pageviews;
      existing.visitors += visitors;
    } else {
      map.set(memoId, { pageviews, visitors });
    }
  }
  return map;
}

function combineSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function fetchShareSession(forceRefresh = false, signal?: AbortSignal): Promise<ShareSession | null> {
  if (!forceRefresh && cachedSession && Date.now() - cachedSession.fetchedAt < sessionTtlMs) {
    return cachedSession;
  }
  if (!forceRefresh && sessionPromise) return sessionPromise;

  const request = (async () => {
    try {
      const response = await fetch(`${umamiConfig.origin}/api/share/${encodeURIComponent(umamiConfig.shareId)}`, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: combineSignal(signal),
      });
      if (!response.ok) return null;
      const data = await response.json() as { websiteId?: string; token?: string };
      if (!data?.token) return null;
      cachedSession = {
        websiteId: data.websiteId || umamiConfig.websiteId,
        token: data.token,
        fetchedAt: Date.now(),
      };
      return cachedSession;
    } catch {
      return null;
    }
  })().finally(() => {
    if (sessionPromise === request) sessionPromise = null;
  });

  sessionPromise = request;
  return request;
}

async function fetchShareApi<T>(pathAndQuery: string, signal?: AbortSignal): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const session = await fetchShareSession(attempt > 0, signal);
    if (!session) return null;
    try {
      const response = await fetch(`${umamiConfig.origin}/api/websites/${encodeURIComponent(session.websiteId)}/${pathAndQuery}`, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          'x-umami-share-token': session.token,
          'x-umami-share-context': '1',
        },
        signal: combineSignal(signal),
      });
      if (response.status === 401 && attempt === 0) {
        cachedSession = null;
        continue;
      }
      if (!response.ok) return null;
      return await response.json() as T;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getPathStatsMap(signal?: AbortSignal): Promise<Map<string, PageStats> | null> {
  if (pathMetricsCache && Date.now() - pathMetricsCache.fetchedAt < metricsTtlMs) {
    return pathMetricsCache.value;
  }
  if (pathMetricsPromise) return pathMetricsPromise;

  const request = (async () => {
    const params = new URLSearchParams({
      startAt: '0',
      endAt: String(Date.now()),
      type: 'path',
      limit: '500',
    });
    const rows = await fetchShareApi<ExpandedMetricRow[]>(`metrics/expanded?${params}`, signal);
    if (!Array.isArray(rows)) return null;
    const map = mergeExpandedPathMetrics(rows);
    pathMetricsCache = { value: map, fetchedAt: Date.now() };
    return map;
  })().finally(() => {
    if (pathMetricsPromise === request) pathMetricsPromise = null;
  });

  pathMetricsPromise = request;
  return request;
}

export async function getMemoStatsMap(signal?: AbortSignal): Promise<Map<string, PageStats> | null> {
  if (memoMetricsCache && Date.now() - memoMetricsCache.fetchedAt < metricsTtlMs) {
    return memoMetricsCache.value;
  }
  if (memoMetricsPromise) return memoMetricsPromise;

  const request = (async () => {
    const params = new URLSearchParams({
      startAt: '0',
      endAt: String(Date.now()),
      type: 'query',
      path: '/memos/',
      limit: '500',
    });
    const rows = await fetchShareApi<ExpandedMetricRow[]>(`metrics/expanded?${params}`, signal);
    if (!Array.isArray(rows)) return null;
    const map = mergeExpandedMemoMetrics(rows);
    memoMetricsCache = { value: map, fetchedAt: Date.now() };
    return map;
  })().finally(() => {
    if (memoMetricsPromise === request) memoMetricsPromise = null;
  });

  memoMetricsPromise = request;
  return request;
}

function setStatValue(el: HTMLElement, formatted: string, unit: string, title: string) {
  const numEl = el.querySelector<HTMLElement>('[data-umami-value]');
  if (numEl) {
    numEl.textContent = formatted;
  } else {
    el.textContent = unit ? `${formatted} ${unit}` : formatted;
  }
  el.title = title;
  el.hidden = false;
}

export function applyStatsToElement(container: Element, stats: PageStats) {
  const viewsEl = container.querySelector<HTMLElement>('[data-umami-views]');
  const visitorsEl = container.querySelector<HTMLElement>('[data-umami-visitors]');
  const viewsCount = formatStatCount(stats.pageviews);
  const visitorsCount = formatStatCount(stats.visitors);

  if (viewsEl) {
    setStatValue(viewsEl, viewsCount, '浏览', `页面浏览量 ${viewsCount} 次`);
  }
  if (visitorsEl) {
    setStatValue(visitorsEl, visitorsCount, '访客', `真实访客 ${visitorsCount} 人`);
  }

  if (container instanceof HTMLElement && container.hasAttribute('data-umami-group')) {
    container.hidden = false;
  }
  const group = container.querySelector<HTMLElement>('[data-umami-group]');
  if (group) group.hidden = false;
}

export function hydrateUmamiStats(signal: AbortSignal, root: ParentNode = document) {
  const pathTargets = [...root.querySelectorAll<HTMLElement>('[data-umami-path]')];
  if (pathTargets.length) {
    void getPathStatsMap(signal).then(map => {
      if (signal.aborted || !map) return;
      for (const el of pathTargets) {
        const key = normalizeStatsPath(el.dataset.umamiPath || '');
        const stats = map.get(key) ?? { pageviews: 0, visitors: 0 };
        applyStatsToElement(el, stats);
      }
    });
  }

  const memoTargets = [...root.querySelectorAll<HTMLElement>('[data-umami-memo]')];
  if (memoTargets.length) {
    void getMemoStatsMap(signal).then(map => {
      if (signal.aborted || !map) return;
      for (const el of memoTargets) {
        const memoId = (el.dataset.umamiMemo || '').trim();
        if (!memoId) continue;
        const stats = map.get(memoId) ?? { pageviews: 0, visitors: 0 };
        applyStatsToElement(el, stats);
      }
    });
  }
}

export function resetUmamiCacheForTests() {
  cachedSession = null;
  sessionPromise = null;
  pathMetricsCache = null;
  pathMetricsPromise = null;
  memoMetricsCache = null;
  memoMetricsPromise = null;
}
