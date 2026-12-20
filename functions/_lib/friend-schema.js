const singleLine = /^[^\u0000-\u001f\u007f]*$/;
const multiLine = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
const blockedHosts = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal|0\.0\.0\.0)$/i;

export const friendLimits = Object.freeze({
  name: 60,
  url: 300,
  avatar: 500,
  description: 160,
  backlinkPage: 300,
  note: 300,
});

export function isPrivateIpString(rawIp) {
  const host = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (host.startsWith('::ffff:')) {
    const tail = host.slice(7);
    if (tail.includes('.')) return isPrivateIpString(tail);
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isInteger(hi) && Number.isInteger(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
        return isPrivateIpString(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
      }
    }
    return true;
  }

  if (
    host === '::1' ||
    host === '::' ||
    host.startsWith('fe80:') ||
    host.startsWith('fe8') ||
    host.startsWith('fe9') ||
    host.startsWith('fea') ||
    host.startsWith('feb') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('ff')
  ) {
    return true;
  }

  const parts = host.split('.');
  if (parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part))) {
    const nums = parts.map(Number);
    if (nums.some(n => n < 0 || n > 255)) return true;
    const [a, b] = nums;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }

  return false;
}

export function isPrivateHost(url) {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || blockedHosts.test(host)) return true;
  if (!host.includes(':') && !host.includes('.')) return true;
  if (/^\d+$/.test(host)) return true;
  return isPrivateIpString(host);
}

export function parsePublicHttpUrl(value, maxLength, { allowHttp = false } = {}) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || !singleLine.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const allowedProtocol = parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:');
  if (!allowedProtocol || parsed.username || parsed.password) return null;
  if (isPrivateHost(parsed)) return null;
  return parsed;
}

export function canonicalUrlKey(rawUrl) {
  const parsed = typeof rawUrl === 'string' ? new URL(rawUrl) : rawUrl;
  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const search = parsed.search || '';
  return `${hostname}${pathname}${search}`;
}

export function validateFriendSubmission(input, { allowHttp = false, requireBacklinkPage = false } = {}) {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: '请求格式不正确。' };
  }

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  const rawBacklinkPage = typeof input.backlinkPage === 'string' ? input.backlinkPage.trim() : '';

  if (!name || name.length > friendLimits.name || !singleLine.test(name)) {
    return { ok: false, field: 'name', error: `请填写站点名称（最多 ${friendLimits.name} 字）。` };
  }

  const siteUrl = parsePublicHttpUrl(input.url, friendLimits.url, { allowHttp });
  if (!siteUrl) {
    return {
      ok: false,
      field: 'url',
      error: allowHttp ? '请填写有效的公网站点地址。' : '请填写有效的 HTTPS 公网站点地址。',
    };
  }

  const avatarUrl = parsePublicHttpUrl(input.avatar, friendLimits.avatar, { allowHttp });
  if (!avatarUrl) {
    return {
      ok: false,
      field: 'avatar',
      error: allowHttp ? '请填写有效的公网头像图片地址。' : '请填写有效的 HTTPS 头像图片地址。',
    };
  }

  if (!description || description.length > friendLimits.description || !singleLine.test(description)) {
    return { ok: false, field: 'description', error: `请填写站点简介（最多 ${friendLimits.description} 字）。` };
  }

  let backlinkUrl = null;
  if (rawBacklinkPage) {
    backlinkUrl = parsePublicHttpUrl(rawBacklinkPage, friendLimits.backlinkPage, { allowHttp });
    if (!backlinkUrl) {
      return { ok: false, field: 'backlinkPage', error: '友链页地址无效，请填写完整的公网网址。' };
    }
  } else if (requireBacklinkPage) {
    return { ok: false, field: 'backlinkPage', error: '请填写展示本站友链的页面地址。' };
  }

  if (note.length > friendLimits.note || !multiLine.test(note)) {
    return { ok: false, field: 'note', error: `补充说明最多 ${friendLimits.note} 字。` };
  }

  return {
    ok: true,
    entry: {
      name,
      url: siteUrl.href,
      avatar: avatarUrl.href,
      description,
    },
    meta: {
      backlinkPage: backlinkUrl?.href ?? '',
      note,
      canonicalKey: canonicalUrlKey(siteUrl),
    },
  };
}

export function validateFriendsList(list, { allowHttp = true } = {}) {
  const errors = [];
  if (!Array.isArray(list)) {
    return { ok: false, errors: ['data/friends.json 顶层必须是 JSON 数组。'] };
  }

  const seen = new Map();
  list.forEach((item, index) => {
    const label = `第 ${index + 1} 条`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${label}必须是对象。`);
      return;
    }
    const keys = Object.keys(item);
    const allowedKeys = new Set(['name', 'url', 'avatar', 'description']);
    const unexpected = keys.filter(k => !allowedKeys.has(k));
    if (unexpected.length > 0) {
      errors.push(`${label}包含未允许的字段：${unexpected.join(', ')}。`);
    }
    const checked = validateFriendSubmission(item, { allowHttp });
    if (!checked.ok) {
      errors.push(`${label}校验失败：${checked.error}`);
      return;
    }
    const key = checked.meta.canonicalKey;
    if (seen.has(key)) {
      errors.push(`${label}（${item.url}）与第 ${seen.get(key) + 1} 条网址重复。`);
    } else {
      seen.set(key, index);
    }
  });

  return { ok: errors.length === 0, errors };
}

export function makeBranchSlug(siteUrl, randomHex) {
  const parsed = typeof siteUrl === 'string' ? new URL(siteUrl) : siteUrl;
  const hostSlug = parsed.hostname
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'site';
  const suffix = randomHex || crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  return `friend-apply/${hostSlug}-${suffix}`;
}
