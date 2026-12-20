import dns from 'node:dns/promises';
import { isPrivateHost, isPrivateIpString } from '../../functions/_lib/friend-schema.js';

const USER_AGENT = 'KukieFriendLinkBot/1.0 (+https://www.kukie.cn/)';
const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 256 * 1024;

async function assertPublicDestination(rawUrl, lookupImpl = dns.lookup) {
  const url = typeof rawUrl === 'string' ? new URL(rawUrl) : rawUrl;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('不支持的 URL 协议');
  }
  if (isPrivateHost(url)) {
    throw new Error('拒绝访问内网或本地地址');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!isPrivateIpString(hostname) && !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && !hostname.includes(':')) {
    const records = await lookupImpl(hostname, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('域名解析失败');
    }
    for (const record of records) {
      if (isPrivateIpString(record.address)) {
        throw new Error('域名解析到了内网地址，已拦截');
      }
    }
  }
  return url;
}

export async function safeFetch(
  rawUrl,
  {
    method = 'GET',
    headers = {},
    timeoutMs = 10_000,
    fetchImpl = globalThis.fetch,
    lookupImpl = dns.lookup,
    skipDnsCheck = false,
  } = {},
) {
  let currentUrl = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!skipDnsCheck) await assertPublicDestination(currentUrl, lookupImpl);
    const response = await fetchImpl(currentUrl.href, {
      method,
      headers: { 'User-Agent': USER_AGENT, ...headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) return { response, finalUrl: currentUrl.href };
      currentUrl = new URL(location, currentUrl);
      continue;
    }

    return { response, finalUrl: currentUrl.href };
  }
  throw new Error('重定向次数过多');
}

async function readTextLimited(response, maxBytes = MAX_HTML_BYTES) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder('utf-8');
  let total = 0;
  let output = '';
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
    return output;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readHeadBytes(response, maxBytes = 64) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const merged = new Uint8Array(Math.min(total, maxBytes));
    let offset = 0;
    for (const chunk of chunks) {
      const take = Math.min(chunk.byteLength, merged.byteLength - offset);
      merged.set(chunk.subarray(0, take), offset);
      offset += take;
      if (offset >= merged.byteLength) break;
    }
    return merged;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function looksLikeImageMagic(bytes) {
  if (!bytes || bytes.length < 4) return false;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return true;
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return true;
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return true;
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return true;
  const text = new TextDecoder('utf-8').decode(bytes).trimStart();
  if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) return true;
  return false;
}

export async function checkSite(url, { retries = 1, timeoutMs = 10_000, fetchImpl, lookupImpl, skipDnsCheck } = {}) {
  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    const start = Date.now();
    try {
      const { response, finalUrl } = await safeFetch(url, {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
        timeoutMs,
        fetchImpl,
        lookupImpl,
        skipDnsCheck,
      });
      const elapsedMs = Date.now() - start;
      if (response.ok) {
        const html = await readTextLimited(response);
        return { ok: true, status: response.status, finalUrl, elapsedMs, html, error: '' };
      }
      await response.body?.cancel().catch(() => {});
      lastError = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, finalUrl, elapsedMs, html: '', error: lastError };
      }
    } catch (error) {
      lastError = error.name === 'TimeoutError' ? '连接超时' : error.message;
    }
  }
  return { ok: false, status: 0, finalUrl: url, elapsedMs: 0, html: '', error: lastError || '无法访问' };
}

export async function checkAvatar(url, { retries = 1, timeoutMs = 10_000, fetchImpl, lookupImpl, skipDnsCheck } = {}) {
  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      let result = await safeFetch(url, {
        method: 'HEAD',
        headers: { Accept: 'image/*,*/*;q=0.5' },
        timeoutMs,
        fetchImpl,
        lookupImpl,
        skipDnsCheck,
      });
      let { response } = result;
      let contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();

      if (response.ok && contentType.startsWith('image/')) {
        await response.body?.cancel().catch(() => {});
        return { ok: true, status: response.status, contentType, error: '' };
      }
      await response.body?.cancel().catch(() => {});

      result = await safeFetch(url, {
        method: 'GET',
        headers: { Accept: 'image/*,*/*;q=0.5' },
        timeoutMs,
        fetchImpl,
        lookupImpl,
        skipDnsCheck,
      });
      response = result.response;
      contentType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();

      if (response.ok) {
        const headBytes = await readHeadBytes(response);
        if (contentType.startsWith('image/') || looksLikeImageMagic(headBytes)) {
          return { ok: true, status: response.status, contentType: contentType || 'image (magic)', error: '' };
        }
        return { ok: false, status: response.status, contentType, error: `返回类型非图片（${contentType || 'unknown'}）` };
      }
      await response.body?.cancel().catch(() => {});
      lastError = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, contentType, error: lastError };
      }
    } catch (error) {
      lastError = error.name === 'TimeoutError' ? '头像加载超时' : error.message;
    }
  }
  return { ok: false, status: 0, contentType: '', error: lastError || '头像无法访问' };
}

export function htmlContainsTargetDomain(html, targetDomains) {
  if (!html) return false;
  const lower = html.toLowerCase();
  return targetDomains.some(domain => {
    const clean = domain.trim().toLowerCase();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?:https?:\\/\\/|//|["'\\s>/])${escaped}(?:[/"'\\s<:?#]|$)`, 'i');
    return pattern.test(lower);
  });
}

export async function checkBacklink({
  siteUrl,
  backlinkPage = '',
  homepageHtml = '',
  targetDomains = ['www.kukie.cn', 'kukie.cn'],
  fetchImpl,
  lookupImpl,
  skipDnsCheck,
}) {
  if (backlinkPage) {
    const res = await checkSite(backlinkPage, { retries: 0, timeoutMs: 8_000, fetchImpl, lookupImpl, skipDnsCheck });
    if (res.ok && htmlContainsTargetDomain(res.html, targetDomains)) {
      return { found: true, checkedUrl: res.finalUrl, note: '已在指定友链页检测到本站链接' };
    }
    if (!res.ok) {
      return { found: false, checkedUrl: backlinkPage, note: `指定友链页暂时无法读取（${res.error}），建议人工确认` };
    }
  }

  if (homepageHtml && htmlContainsTargetDomain(homepageHtml, targetDomains)) {
    return { found: true, checkedUrl: siteUrl, note: '已在站点首页检测到本站链接' };
  }

  return {
    found: false,
    checkedUrl: backlinkPage || siteUrl,
    note: `未在${backlinkPage ? '指定友链页或首页' : '首页'}静态 HTML 中检测到 ${targetDomains[0]}（可能是前端动态渲染或友链在其他子页面，请人工确认）`,
  };
}
