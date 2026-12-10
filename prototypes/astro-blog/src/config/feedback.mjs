export const feedbackTypes = {
  article: '文章勘误',
  bug: '网站故障',
  suggestion: '建议',
  other: '其他',
};

export const feedbackLimits = { page: 500, message: 2000, contact: 120 };
export const feedbackStatuses = {
  received: '已收到',
  in_progress: '处理中',
  resolved: '已解决',
  closed: '已关闭',
};

export const receiptNumberPattern = /^FB-[0-9A-F]{12}$/;
export const feedbackEmailPattern = /^[^\s@]+@[^\s@]+$/;

export const feedbackOrigin = 'https://www.kukie.cn';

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
