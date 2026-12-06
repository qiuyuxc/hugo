import { feedbackAction, feedbackLimits, feedbackOrigin, feedbackPageUrl, feedbackTypes } from '../../prototypes/astro-blog/src/config/feedback.mjs';
import { json, readJson } from '../_lib/json.js';

const requestLimit = 16 * 1024;
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const singleLine = /^[^\u0000-\u001f\u007f]*$/;
const freeText = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;

function makeMessage(input, origin) {
  if (typeof input?.type !== 'string' || !Object.hasOwn(feedbackTypes, input.type)) return null;
  const { message, page = '', contact = '' } = input;
  if (typeof message !== 'string' || !message.trim() || message.length > feedbackLimits.message || !freeText.test(message)) return null;
  if (typeof page !== 'string' || page.length > feedbackLimits.page || !singleLine.test(page)) return null;
  if (typeof contact !== 'string' || contact.length > feedbackLimits.contact || !singleLine.test(contact)) return null;
  const url = page.trim() ? feedbackPageUrl(page.trim(), origin) : null;
  if (page.trim() && !url) return null;

  const content = [[{ tag: 'text', text: message.trim() }]];
  if (url) content.unshift([{ tag: 'text', text: '页面 ' }, { tag: 'a', text: url.href, href: url.href }]);
  if (contact.trim()) content.push([{ tag: 'text', text: `联系方式 ${contact.trim()}` }]);
  return {
    msg_type: 'post',
    content: { post: { zh_cn: { title: `博客问题反馈 · ${feedbackTypes[input.type]}`, content } } },
  };
}

async function signMessage(message, secret) {
  if (!secret) return message;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${timestamp}\n${secret}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new Uint8Array());
  return { ...message, timestamp, sign: btoa(String.fromCharCode(...new Uint8Array(signature))) };
}

async function verifyTurnstile(token, secret, hostname, visitorIp) {
  const body = new URLSearchParams({ secret, response: token });
  if (visitorIp) body.set('remoteip', visitorIp);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Siteverify HTTP ${response.status}`);
  }
  const result = await readJson(response, 8192);
  return result?.success === true && result.action === feedbackAction && result.hostname === hostname;
}

export async function onRequest({ request, env }) {
  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: '请求方法不支持。' }, 405, { Allow: 'GET, POST' });

  const requestUrl = new URL(request.url);
  // ESA uses the production Pages domain as its upstream Host.
  const { origin, hostname } = requestUrl.origin === pagesOrigin ? new URL(feedbackOrigin) : requestUrl;
  const hostnames = (env.TURNSTILE_HOSTNAMES ?? new URL(feedbackOrigin).hostname).split(',').map(item => item.trim().toLowerCase());
  if (!hostnames.includes(hostname)) return json({ error: '请从博客的正式反馈页面提交。' }, 403);
  if (request.method === 'POST' && request.headers.get('Origin') !== origin) return json({ error: '请从博客的反馈页面提交。' }, 403);

  const relay = URL.parse(env.FEEDBACK_RELAY_URL?.trim() ?? '');
  const sitekey = env.TURNSTILE_SITE_KEY?.trim();
  const turnstileSecret = env.TURNSTILE_SECRET?.trim();
  if (!sitekey || !turnstileSecret || !relay || relay.protocol !== 'https:' || relay.username || relay.password || relay.search || relay.hash ||
      !/^\/hook\/[\w-]{32}$/.test(relay.pathname)) {
    return json({ error: '反馈服务暂未配置，请晚些再试。' }, 503);
  }
  if (request.method === 'GET') return json({ sitekey });
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return json({ error: '请使用博客的反馈表单提交。' }, 415);
  }

  let input;
  try {
    input = await readJson(request, requestLimit);
  } catch (error) {
    return error instanceof RangeError ? json({ error: '反馈内容过长。' }, 413) : json({ error: '反馈格式不正确。' }, 400);
  }
  if (input?.website) return json({ ok: true });
  const message = makeMessage(input, origin);
  if (!message) return json({ error: '请检查反馈类型、描述长度和博客内的页面地址。' }, 400);

  const token = input['cf-turnstile-response'];
  const invalidChallenge = '安全验证未通过，请重试。';
  if (typeof token !== 'string' || !token.trim() || token.length > 2048) return json({ error: invalidChallenge }, 403);
  try {
    if (!await verifyTurnstile(token, turnstileSecret, hostname, request.headers.get('CF-Connecting-IP'))) {
      return json({ error: invalidChallenge }, 403);
    }
  } catch (error) {
    console.warn('Feedback verification unavailable', { error: error.name });
    return json({ error: '安全验证暂不可用，请稍后再试。' }, 503);
  }

  try {
    const payload = await signMessage(message, env.FEEDBACK_RELAY_SECRET?.trim());
    const upstream = await fetch(relay, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    });
    if (upstream.status === 429) {
      await upstream.body?.cancel();
      return json({ error: '提交过于频繁，请稍后再试。' }, 429);
    }
    const result = await readJson(upstream, 8192);
    if (upstream.ok && result.code === 0) return json({ ok: true });
    console.warn('Feedback relay rejected a submission', { status: upstream.status, code: Number.isInteger(result.upstreamCode) ? result.upstreamCode : undefined });
  } catch (error) {
    console.warn('Feedback relay unavailable', { error: error.name });
  }
  return json({ error: '暂时无法送达，表单内容会保留，请稍后重试。' }, 502);
}
