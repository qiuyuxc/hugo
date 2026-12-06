export const feedbackTypes = {
  article: '文章勘误',
  bug: '网站故障',
  suggestion: '建议',
  other: '其他',
};

export const feedbackLimits = { page: 500, message: 2000, contact: 120 };

export const feedbackOrigin = 'https://www.kukie.cn';
export const feedbackAction = 'blog_feedback';

export function feedbackPageUrl(value, requestOrigin = feedbackOrigin) {
  if (!/^(?:\/(?!\/)|https?:\/\/)/i.test(value)) return null;
  let url;
  try { url = new URL(value, feedbackOrigin); }
  catch { return null; }
  if (url.username || url.password || ![feedbackOrigin, requestOrigin].includes(url.origin)) return null;
  const canonical = new URL(feedbackOrigin);
  canonical.pathname = url.pathname;
  canonical.search = url.search;
  canonical.hash = url.hash;
  return canonical;
}
