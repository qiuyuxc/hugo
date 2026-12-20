import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDeadLinkCard, sendFeishuRelay } from './lib/feishu-relay.mjs';
import { checkAvatar, checkSite } from './lib/friend-net-check.mjs';

async function mapConcurrent(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

export async function inspectAllFriends(friends, { concurrency = 4, fetchImpl, lookupImpl, skipDnsCheck } = {}) {
  const checks = await mapConcurrent(friends, concurrency, async entry => {
    const [site, avatar] = await Promise.all([
      checkSite(entry.url, { retries: 1, fetchImpl, lookupImpl, skipDnsCheck }),
      checkAvatar(entry.avatar, { retries: 1, fetchImpl, lookupImpl, skipDnsCheck }),
    ]);
    const problems = [];
    if (!site.ok) problems.push(`站点异常（${site.error}）`);
    if (!avatar.ok) problems.push(`头像异常（${avatar.error}）`);
    return { entry, site, avatar, problems };
  });

  const issues = checks
    .filter(item => item.problems.length > 0)
    .map(item => ({ name: item.entry.name, url: item.entry.url, problems: item.problems }));

  return { checks, issues };
}

function renderSummaryMarkdown(checks, checkedAt) {
  const lines = [
    `## 友链定时巡检报告（${checkedAt}）`,
    '',
    '| 站点 | 网址 | 站点状态 | 头像状态 |',
    '| --- | --- | --- | --- |',
  ];
  for (const item of checks) {
    const siteCol = item.site.ok ? `✅ HTTP ${item.site.status} (${item.site.elapsedMs}ms)` : `❌ ${item.site.error}`;
    const avatarCol = item.avatar.ok ? `✅ ${item.avatar.contentType}` : `❌ ${item.avatar.error}`;
    lines.push(`| ${item.entry.name.replace(/\|/g, '\\|')} | ${item.entry.url} | ${siteCol} | ${avatarCol} |`);
  }
  return lines.join('\n');
}

async function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const friends = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'friends.json'), 'utf8'));
  const forceNotify = process.argv.includes('--force-notify') || process.env.FORCE_NOTIFY === 'true';
  const checkedAt = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  }).format(new Date());

  const { checks, issues } = await inspectAllFriends(friends);
  const summary = renderSummaryMarkdown(checks, checkedAt);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  }

  const feishuUrl = process.env.FEISHU_RELAY_URL?.trim();
  const feishuSecret = process.env.FEISHU_RELAY_SECRET?.trim() || '';

  if (issues.length === 0 && !forceNotify) {
    console.log(`全部 ${checks.length} 个友链正常，无需发送告警。`);
    return;
  }

  if (!feishuUrl) {
    console.warn(`发现 ${issues.length} 个异常（或已启用强制测试通知），但未配置 FEISHU_RELAY_URL，跳过飞书中转推送。`);
    return;
  }

  const repoName = process.env.GITHUB_REPOSITORY || 'qiuyuxc/hugo';
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : '';

  const card = buildDeadLinkCard({
    repoName,
    total: checks.length,
    issues,
    runUrl,
    checkedAt,
  });

  await sendFeishuRelay({ url: feishuUrl, secret: feishuSecret, payload: card });
  console.log(`已通过飞书中转发送巡检通知（异常数：${issues.length}）。`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
