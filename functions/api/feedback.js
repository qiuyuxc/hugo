import {
  feedbackEmailPattern, feedbackLimits, feedbackOrigin, feedbackPageUrl, feedbackTypes, receiptNumberPattern,
} from '../../prototypes/astro-blog/src/config/feedback.mjs';
import { json, readJson } from '../_lib/json.js';

const requestLimit = 16 * 1024;
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const singleLine = /^[^\u0000-\u001f\u007f]*$/;
const freeText = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const idempotencyPattern = /^[A-Za-z0-9._-]{16,128}$/;
const ticketApiKeyPattern = /^[A-Za-z0-9._-]{32,128}$/;
const forwardedStatuses = new Set([200, 201, 400, 403, 404, 409, 413, 429, 503]);

function validCapToken(token) {
  return typeof token === 'string' && token.length <= 2048 && singleLine.test(token);
}

function ticketPayload(input, origin) {
  if (typeof input?.type !== 'string' || !Object.hasOwn(feedbackTypes, input.type)) return null;
  const { message, page = '', contact = '', notifyByEmail = false } = input;
  if (typeof message !== 'string' || !message.trim() || message.length > feedbackLimits.message || !freeText.test(message)) return null;
  if (typeof page !== 'string' || page.length > feedbackLimits.page || !singleLine.test(page)) return null;
  if (typeof contact !== 'string' || contact.length > feedbackLimits.contact || !singleLine.test(contact)) return null;
  const url = page.trim() ? feedbackPageUrl(page.trim(), origin) : null;
  if (page.trim() && !url) return null;
  if (typeof notifyByEmail !== 'boolean' || (notifyByEmail && !feedbackEmailPattern.test(contact.trim()))) return null;
  return { type: input.type, message: message.trim(), page: url?.href ?? '', contact: contact.trim(), notifyByEmail };
}

function ticketService(env, local) {
  const url = URL.parse(env.FEEDBACK_TICKETS_URL?.trim() ?? '');
  const key = env.FEEDBACK_TICKETS_API_KEY?.trim() ?? '';
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !ticketApiKeyPattern.test(key)) return null;
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:' && localHosts.has(url.hostname))) return null;
  return { url, key };
}

async function forwardFeedback(service, path, payload, idempotencyKey) {
  try {
    const headers = new Headers({ Authorization: `Bearer ${service.key}` });
    if (payload) headers.set('Content-Type', 'application/json');
    if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey);
    const upstream = await fetch(new URL(path, service.url), {
      method: payload ? 'POST' : 'GET', headers, body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
    const contentType = upstream.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (contentType === 'application/json' && forwardedStatuses.has(upstream.status)) {
      const responseHeaders = new Headers({
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
      const retryAfter = upstream.headers.get('Retry-After');
      if (retryAfter && /^\d+$/.test(retryAfter)) responseHeaders.set('Retry-After', retryAfter);
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    }
    await upstream.body?.cancel();
    console.warn('Feedback ticket service rejected a request', { status: upstream.status });
  } catch (error) {
    console.warn('Feedback ticket service unavailable', { error: error.name });
  }
  return json({ error: '反馈服务暂时无法连接，请稍后重试。' }, 502);
}

export async function handleFeedback({ request, env }, { lookup = false, local = false } = {}) {
  if (request.method !== 'POST' && (lookup || request.method !== 'GET')) {
    return json({ error: '请求方法不支持。' }, 405, { Allow: lookup ? 'POST' : 'GET, POST' });
  }

  const requestUrl = new URL(request.url);
  local = local && requestUrl.protocol === 'http:' && localHosts.has(requestUrl.hostname);
  // ESA uses the production Pages domain as its upstream Host.
  const { origin, hostname } = requestUrl.origin === pagesOrigin ? new URL(feedbackOrigin) : requestUrl;
  const hostnames = (env.FEEDBACK_HOSTNAMES ?? new URL(feedbackOrigin).hostname).split(',').map(item => item.trim().toLowerCase());
  if (!local && !hostnames.includes(hostname)) return json({ error: '请从博客的正式反馈页面操作。' }, 403);
  if (request.method === 'POST' && request.headers.get('Origin') !== origin) return json({ error: '请从博客的反馈页面操作。' }, 403);

  const service = ticketService(env, local);
  if (!service) {
    return json({ error: '反馈服务暂未配置，请晚些再试。' }, 503);
  }
  if (request.method === 'GET') return forwardFeedback(service, '/api/v1/captcha');
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: '请使用博客的反馈表单提交。' }, 415);
  }

  let input;
  try {
    input = await readJson(request, requestLimit);
  } catch (error) {
    return error instanceof RangeError ? json({ error: '反馈内容过长。' }, 413) : json({ error: '反馈格式不正确。' }, 400);
  }
  const capToken = input?.capToken;
  if (lookup) {
    const number = typeof input?.number === 'string' ? input.number.trim().toUpperCase() : '';
    if (!receiptNumberPattern.test(number)) return json({ error: '找不到这个反馈编号。' }, 404);
    if (capToken === undefined || capToken === '') {
      return json({ code: 'captcha_required', error: '请先完成人机验证。' }, 403);
    }
    if (!validCapToken(capToken)) {
      return json({ code: 'captcha_invalid', error: '人机验证未通过，请重新验证。' }, 403);
    }
    return forwardFeedback(service, '/api/v1/tickets/lookup', { number, capToken });
  }

  if (input?.website) return json({ ok: true });
  const payload = ticketPayload(input, origin);
  if (!payload) return json({ error: '请检查反馈类型、描述、页面地址和联系方式。' }, 400);

  const idempotencyKey = request.headers.get('Idempotency-Key') ?? crypto.randomUUID();
  if (!idempotencyPattern.test(idempotencyKey)) return json({ error: '提交标识不正确，请刷新后重试。' }, 400);
  if (capToken !== undefined && !validCapToken(capToken)) {
    return json({ code: 'captcha_invalid', error: '人机验证未通过，请重新验证。' }, 403);
  }
  if (capToken) payload.capToken = capToken;
  return forwardFeedback(service, '/api/v1/tickets', payload, idempotencyKey);
}

export const onRequest = context => handleFeedback(context);
