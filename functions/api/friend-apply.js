import { feedbackOrigin } from '../../prototypes/astro-blog/src/config/feedback.mjs';
import { fetchCaptchaConfig, verifyCaptchaToken } from '../_lib/friend-captcha.js';
import { createFriendLinkPullRequest, GitHubApplyError, parseGitHubConfig } from '../_lib/friend-github.js';
import { validateFriendSubmission } from '../_lib/friend-schema.js';
import { json, readJson } from '../_lib/json.js';

const requestLimit = 16 * 1024;
const pagesOrigin = 'https://hugo-a3u.pages.dev';
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export async function handleFriendApply({ request, env }, { local = false } = {}) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return json({ ok: false, error: '请求方法不支持。' }, 405, { Allow: 'GET, POST' });
  }

  const requestUrl = new URL(request.url);
  const isLocalRequest = local && requestUrl.protocol === 'http:' && localHosts.has(requestUrl.hostname);
  // ESA uses the production Pages domain as its upstream Host.
  const { origin, hostname } = requestUrl.origin === pagesOrigin ? new URL(feedbackOrigin) : requestUrl;
  const hostnames = (env.FRIEND_APPLY_HOSTNAMES ?? env.FEEDBACK_HOSTNAMES ?? new URL(feedbackOrigin).hostname)
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);

  if (!isLocalRequest && !hostnames.includes(hostname.toLowerCase())) {
    return json({ ok: false, error: '请从博客的正式友链页面操作。' }, 403);
  }

  if (request.method === 'GET') {
    const captchaConfig = await fetchCaptchaConfig(env, { local: isLocalRequest });
    if (!captchaConfig.ok) {
      return json({ ok: false, code: captchaConfig.code, error: captchaConfig.error }, captchaConfig.status);
    }
    return json({ ok: true, ...captchaConfig.config }, 200);
  }

  if (request.headers.get('Origin') !== origin) {
    return json({ ok: false, error: '请从博客的友链页面提交。' }, 403);
  }

  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return json({ ok: false, error: '请使用博客的友链表单提交。' }, 415);
  }

  let input;
  try {
    input = await readJson(request, requestLimit);
  } catch (error) {
    return error instanceof RangeError
      ? json({ ok: false, error: '提交内容过长。' }, 413)
      : json({ ok: false, error: '提交格式不正确。' }, 400);
  }

  if (typeof input?.website === 'string' && input.website.trim() !== '') {
    return json({ ok: true, ignored: true }, 200);
  }

  const allowHttp = env.ALLOW_HTTP_FRIEND_URLS !== 'false';
  const validation = validateFriendSubmission(input, { allowHttp, requireBacklinkPage: true });
  if (!validation.ok) {
    return json({ ok: false, code: 'invalid_input', field: validation.field, error: validation.error }, 400);
  }

  const captchaResult = await verifyCaptchaToken(env, input?.capToken, { local: isLocalRequest });
  if (!captchaResult.ok) {
    return json(
      { ok: false, code: captchaResult.code, error: captchaResult.error },
      captchaResult.status,
    );
  }

  const githubConfig = parseGitHubConfig(env);
  if (!githubConfig) {
    return json({ ok: false, code: 'github_not_configured', error: '友链自动申请服务暂未配置，请先通过 GitHub 或评论区申请。' }, 503);
  }

  try {
    const pr = await createFriendLinkPullRequest(githubConfig, validation.entry, validation.meta);
    return json({ ok: true, pr }, 201);
  } catch (error) {
    if (error instanceof GitHubApplyError) {
      return json({ ok: false, code: error.code, error: error.message, ...error.extra }, error.status);
    }
    console.warn('Unexpected error creating friend link PR', { error: error?.name });
    return json({ ok: false, code: 'internal_error', error: '提交友链申请时发生异常，请稍后重试。' }, 502);
  }
}

export const onRequest = context => handleFriendApply(context);
