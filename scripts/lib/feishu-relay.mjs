import crypto from 'node:crypto';

const MAX_FEISHU_BYTES = 20 * 1024;

export function signFeishuRelay(secret, timestampSeconds = Math.floor(Date.now() / 1000)) {
  const timestamp = String(timestampSeconds);
  const key = `${timestamp}\n${secret}`;
  const sign = crypto.createHmac('sha256', key).update('').digest('base64');
  return { timestamp, sign };
}

export function buildCardPayload({ title, template = 'blue', markdownLines, actionUrl, actionText }) {
  let content = markdownLines.join('\n');
  const makeCard = body => {
    const elements = [{ tag: 'markdown', content: body }];
    if (actionUrl && actionText) {
      elements.push({
        tag: 'action',
        actions: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: actionText },
            type: 'primary',
            url: actionUrl,
          },
        ],
      });
    }
    return {
      msg_type: 'interactive',
      card: {
        config: { wide_screen_mode: true },
        header: {
          title: { tag: 'plain_text', content: title },
          template,
        },
        elements,
      },
    };
  };

  let payload = makeCard(content);
  const budget = MAX_FEISHU_BYTES - 512;
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > budget) {
    while (content.length > 200 && Buffer.byteLength(JSON.stringify(makeCard(`${content}\n\n…（内容过长已截断）`)), 'utf8') > budget) {
      content = content.slice(0, Math.floor(content.length * 0.75));
    }
    payload = makeCard(`${content}\n\n…（内容过长已截断）`);
  }
  return payload;
}

export function buildDeadLinkCard({ repoName, total, issues, runUrl, checkedAt }) {
  const hasErrors = issues.length > 0;
  const title = hasErrors
    ? `友链巡检告警：发现 ${issues.length} 个异常站点`
    : `友链巡检测试通知：全部 ${total} 个站点正常`;
  const template = hasErrors ? 'red' : 'green';
  const lines = [
    `**仓库**：\`${repoName}\``,
    `**巡检时间**：${checkedAt}`,
    `**巡检总数**：${total} 个友链`,
  ];

  if (hasErrors) {
    lines.push('', '**异常详情**：');
    for (const item of issues) {
      lines.push(`- **${item.name}**（${item.url}）：${item.problems.join('；')}`);
    }
  } else {
    lines.push('', '所有友链站点与头像均可正常访问（本次为手动触发的飞书中转连通测试）。');
  }

  return buildCardPayload({
    title,
    template,
    markdownLines: lines,
    actionUrl: runUrl || undefined,
    actionText: runUrl ? '查看巡检日志' : undefined,
  });
}

export function buildPrCheckCard({ repoName, prNumber, prTitle, prUrl, passed, results }) {
  const title = passed
    ? `新友链申请体检通过：PR #${prNumber}`
    : `新友链申请体检未通过：PR #${prNumber}`;
  const template = passed ? 'green' : 'orange';
  const lines = [
    `**仓库**：\`${repoName}\``,
    `**标题**：${prTitle}`,
    `**必检结果**：${passed ? '✅ 全部通过，可一键 Merge 上线' : '❌ 存在必检失败项，请查看报告'}`,
  ];

  for (const item of results) {
    const siteTag = item.site.ok ? `站点 ✅ (${item.site.status})` : `站点 ❌ (${item.site.error})`;
    const avatarTag = item.avatar.ok ? '头像 ✅' : `头像 ❌ (${item.avatar.error})`;
    const backlinkTag = item.backlink.found ? '反链 ✅' : '反链 ⚠️ 未检测到（仅提示）';
    lines.push(`- **${item.entry.name}**（${item.entry.url}）：${siteTag} · ${avatarTag} · ${backlinkTag}`);
  }

  return buildCardPayload({
    title,
    template,
    markdownLines: lines,
    actionUrl: prUrl || undefined,
    actionText: prUrl ? '打开 PR 审批 / Merge' : undefined,
  });
}

export async function sendFeishuRelay({
  url,
  secret = '',
  payload,
  fetchImpl = globalThis.fetch,
  nowSeconds,
}) {
  if (!url) return { ok: false, skipped: true, reason: 'FEISHU_RELAY_URL not configured' };

  const bodyObj = { ...payload };
  if (secret) {
    const { timestamp, sign } = signFeishuRelay(secret, nowSeconds);
    bodyObj.timestamp = timestamp;
    bodyObj.sign = sign;
  }

  const serialized = JSON.stringify(bodyObj);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_FEISHU_BYTES) {
    throw new Error('Feishu Relay payload exceeds 20 KiB limit');
  }

  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: serialized,
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok || (data && typeof data.code === 'number' && data.code !== 0)) {
    const detail = data ? JSON.stringify(data) : `HTTP ${response.status}`;
    throw new Error(`Feishu Relay rejected notification: ${detail}`);
  }
  return { ok: true, status: response.status, data };
}
