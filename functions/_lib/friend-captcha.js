const singleLine = /^[^\u0000-\u001f\u007f]*$/;
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const apiKeyPattern = /^[A-Za-z0-9._-]{32,128}$/;

export function validCapToken(token) {
  return typeof token === 'string' && token.length > 0 && token.length <= 2048 && singleLine.test(token);
}

export function getCaptchaMode(env) {
  const mode = (env.CAP_VERIFY_MODE ?? 'feedback-desk').trim().toLowerCase();
  if (mode === 'skip' && env.ALLOW_SKIP_CAPTCHA === 'true') return 'skip';
  if (mode === 'siteverify') return 'siteverify';
  if (mode === 'feedback-desk') return 'feedback-desk';
  return 'invalid';
}

function feedbackDeskService(env, local) {
  const rawUrl = env.FEEDBACK_TICKETS_URL?.trim() ?? '';
  const key = env.FEEDBACK_TICKETS_API_KEY?.trim() ?? '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  if (!apiKeyPattern.test(key)) return null;
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:' && localHosts.has(url.hostname))) return null;
  return { url, key };
}

export async function fetchCaptchaConfig(env, { local = false } = {}) {
  const mode = getCaptchaMode(env);
  if (mode === 'skip') {
    return { ok: true, status: 200, config: { endpoint: '', widgetURL: '', mode: 'skip' } };
  }
  if (mode === 'invalid') {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证模式配置无效。' };
  }

  const service = feedbackDeskService(env, local);
  if (!service) {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证服务暂未配置，请稍后再试。' };
  }

  try {
    const upstream = await fetch(new URL('/api/v1/captcha', service.url), {
      method: 'GET',
      headers: new Headers({ Authorization: `Bearer ${service.key}` }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || !data || typeof data.endpoint !== 'string') {
      return { ok: false, status: 502, code: 'captcha_unavailable', error: '暂时无法读取人机验证配置，请稍后重试。' };
    }
    return {
      ok: true,
      status: 200,
      config: {
        endpoint: data.endpoint,
        widgetURL: typeof data.widgetURL === 'string' ? data.widgetURL : '',
        mode,
      },
    };
  } catch {
    return { ok: false, status: 502, code: 'captcha_unavailable', error: '人机验证服务暂时无法连接，请稍后重试。' };
  }
}

export async function verifyCaptchaToken(env, capToken, { local = false } = {}) {
  const mode = getCaptchaMode(env);
  if (mode === 'skip') {
    return { ok: true };
  }
  if (mode === 'invalid') {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证模式配置无效。' };
  }

  if (capToken === undefined || capToken === '') {
    return { ok: false, status: 403, code: 'captcha_required', error: '请先完成人机验证。' };
  }
  if (!validCapToken(capToken)) {
    return { ok: false, status: 403, code: 'captcha_invalid', error: '人机验证凭证格式无效，请重新验证。' };
  }

  const service = feedbackDeskService(env, local);
  if (!service) {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证服务暂未配置，请稍后再试。' };
  }

  if (mode === 'feedback-desk') {
    const verifyPath = env.FEEDBACK_CAPTCHA_VERIFY_PATH?.trim() || '/api/v1/captcha/verify';
    if (!verifyPath.startsWith('/')) {
      return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证路径配置无效。' };
    }
    try {
      const upstream = await fetch(new URL(verifyPath, service.url), {
        method: 'POST',
        headers: new Headers({
          Authorization: `Bearer ${service.key}`,
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ capToken }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const data = await upstream.json().catch(() => ({}));
      if (upstream.ok && (data.ok === true || data.success === true)) {
        return { ok: true };
      }
      if (upstream.status === 400 || upstream.status === 403) {
        return {
          ok: false,
          status: 403,
          code: typeof data.code === 'string' ? data.code : 'captcha_invalid',
          error: typeof data.error === 'string' ? data.error : '人机验证未通过，请重新验证。',
        };
      }
      if (upstream.status === 404) {
        return {
          ok: false,
          status: 503,
          code: 'captcha_unavailable',
          error: 'Feedback Desk 尚未启用独立验签接口（/api/v1/captcha/verify）。',
        };
      }
      return { ok: false, status: 502, code: 'captcha_unavailable', error: '人机验证服务异常，请稍后重试。' };
    } catch {
      return { ok: false, status: 502, code: 'captcha_unavailable', error: '人机验证服务暂时无法连接，请稍后重试。' };
    }
  }

  const configResult = await fetchCaptchaConfig(env, { local });
  if (!configResult.ok) return configResult;
  const endpoint = configResult.config.endpoint;
  if (!endpoint) {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: '人机验证尚未配置公开端点。' };
  }

  let verifyUrl;
  try {
    const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
    verifyUrl = new URL('siteverify', base);
    if (verifyUrl.protocol !== 'https:' && !(local && verifyUrl.protocol === 'http:' && localHosts.has(verifyUrl.hostname))) {
      return { ok: false, status: 503, code: 'captcha_unavailable', error: 'Cap 公开端点协议无效。' };
    }
  } catch {
    return { ok: false, status: 503, code: 'captcha_unavailable', error: 'Cap 公开端点地址无效。' };
  }

  const payload = { response: capToken };
  const secret = env.CAP_SECRET?.trim();
  if (secret) payload.secret = secret;

  try {
    const upstream = await fetch(verifyUrl, {
      method: 'POST',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const data = await upstream.json().catch(() => ({}));
    if (upstream.ok && data.success === true) {
      return { ok: true };
    }
    if (upstream.ok || upstream.status === 400 || upstream.status === 403) {
      return { ok: false, status: 403, code: 'captcha_invalid', error: '人机验证未通过，请重新验证。' };
    }
    return { ok: false, status: 502, code: 'captcha_unavailable', error: 'Cap 验签服务暂时不可用，请稍后重试。' };
  } catch {
    return { ok: false, status: 502, code: 'captcha_unavailable', error: '无法连接 Cap 验签服务，请稍后重试。' };
  }
}
